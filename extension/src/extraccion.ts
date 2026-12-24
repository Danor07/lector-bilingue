// Convierte el texto estructurado de Zotero (SDT) en bloques de lectura.
// No depende de Zotero ni del DOM, así que se prueba también fuera de él.

const VERSION_EXTRACTOR = '1';

type Nodo = any;
type Bloque = {
  posicion: string;
  tipo: 'parrafo' | 'titulo' | 'item' | 'pie' | 'nota' | 'original' | 'aviso';
  texto: string;
  notacion?: boolean;
  continua?: boolean; // empieza a mitad de frase y Zotero no la enlazó
};
type PaginaExtraida = {
  pagina: number;
  etiqueta: string;
  bloques: Bloque[];
  sinTexto: boolean;
  viene: number | null; // página donde empezó el párrafo que abre esta
};

const ES = /\b(el|la|los|las|de|del|que|en|un|una|por|con|para|es|se|su|al|como|más|pero|no|son|este|esta)\b/gi;
const EN = /\b(the|of|and|to|in|is|that|for|it|as|with|was|on|are|by|this|be|from|which|or|an|not|have|has)\b/gi;

function parecenEspanol(texto: string): boolean {
  const es = (texto.match(ES) || []).length;
  const en = (texto.match(EN) || []).length;
  return es >= 4 && es > en * 2;
}

function hojas(n: Nodo): Nodo[] {
  if (typeof n?.text === 'string') return [n];
  return (n?.content || []).flatMap(hojas);
}

const SUPER: Record<string, string> = {
  0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹',
};

// Las llamadas a nota van como [5]: el modelo respeta los corchetes, mientras que
// "growth.5" se confunde con un decimal. Un exponente queda como superíndice.
function textoDe(n: Nodo): string {
  let t = '';
  for (const h of hojas(n)) {
    const s = h.text.trim();
    if (h.style?.sup && /^\d{1,3}$/.test(s)) {
      const llamada = !t.trim() || /([.,;:!?"'”’)\]]|[A-Za-zÀ-ÿ]{3,})\s*$/.test(t);
      t += llamada ? `[${s}] ` : [...s].map((d) => SUPER[d]).join('');
    }
    else {
      t += h.text;
    }
  }
  return t.replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
}

function terminaEnGuionBlando(n: Nodo): boolean {
  try {
    const tramos = JSON.parse(hojas(n).at(-1)?.anchor?.textMap || '[]');
    return !!(tramos.at(-1)?.[0] & 1);
  }
  catch {
    return false;
  }
}

function unir(a: string, b: string, blando: boolean): string {
  if (blando) return a.replace(/-$/, '') + b;
  if (/[A-Za-z]-$/.test(a) && /^[a-z]/.test(b)) return a.slice(0, -1) + b;
  return a + ' ' + b;
}

const paginaDe = (n: Nodo): number | null => n?.anchor?.pageRects?.[0]?.[0] ?? null;
const letras = (t: string) => (t.match(/\p{L}/gu) || []).length;

// Zotero a veces marca como fórmula un renglón de prosa con muchos paréntesis.
function esProsa(t: string): boolean {
  const palabras = t.match(/\p{L}{4,}/gu) || [];
  return palabras.length >= 4 && palabras.join('').length > t.length * 0.3 && !NOTACION.test(t);
}

const NOTACION = /[=≤≥≠≈∑∏∫∂√∞∈∉⊂∀∃∆∇αβγδεθλμπρστφχψωΓΔΘΛΣΦΨΩ\uE000-\uF8FF]/;

/** @param lector lector de paquetes SDT (getCatalog, getPageBlocks, getBlock) */
async function extraerPagina(lector: any, pagina: number): Promise<PaginaExtraida> {
  const catalogo = await lector.getCatalog();
  const datos = catalogo.pages?.[pagina];
  const salida: PaginaExtraida = {
    pagina, etiqueta: datos?.label || '', bloques: [], sinTexto: false, viene: null,
  };
  const base = datos?.contentRange?.[0]?.[0] ?? 0;
  const nodos = (await lector.getPageBlocks(pagina)) || [];
  let hayTexto = false;

  // Sigue nextPart y une las partes. Una parte posterior nunca se muestra aparte.
  async function completo(n: Nodo): Promise<string> {
    let texto = textoDe(n);
    const vistos = new Set<string>();
    while (Array.isArray(n.nextPart) && !vistos.has(n.nextPart.join())) {
      vistos.add(n.nextPart.join());
      const sig = await lector.getBlock(n.nextPart);
      if (!sig) break;
      texto = unir(texto, textoDe(sig), terminaEnGuionBlando(n));
      n = sig;
    }
    return texto;
  }

  async function paginaInicial(n: Nodo): Promise<number | null> {
    const vistos = new Set<string>();
    while (Array.isArray(n?.previousPart) && !vistos.has(n.previousPart.join())) {
      vistos.add(n.previousPart.join());
      n = await lector.getBlock(n.previousPart);
    }
    return paginaDe(n);
  }

  async function agregar(n: Nodo, posicion: string, tipo: Bloque['tipo']) {
    // Un bloque anidado puede pertenecer a otra página que comparte la misma lista.
    const suya = paginaDe(n);
    if (suya !== null && suya !== pagina) return;
    if (letras(textoDe(n)) || /\d/.test(textoDe(n))) hayTexto = true;
    if (Array.isArray(n.previousPart)) {
      const inicio = await paginaInicial(n);
      if (inicio !== null && inicio !== pagina) salida.viene = inicio;
      return;
    }
    const texto = await completo(n);
    if (!texto || /^[\d\s.\-–—|]+$/.test(texto)) return; // número de página suelto
    if (n.reference || letras(texto) < 3 || parecenEspanol(texto)) tipo = 'original';
    salida.bloques.push({
      posicion, tipo, texto,
      ...(tipo !== 'original' && NOTACION.test(texto) && { notacion: true }),
    });
  }

  function verOriginal(posicion: string, que: string) {
    salida.bloques.push({ posicion, tipo: 'aviso', texto: `${que}: ver original, pág. ${pagina + 1}` });
  }

  async function recorrer(n: Nodo, ruta: string) {
    if (n.flowClass === 'excluded') { // encabezado corrido o número de página
      if (letras(textoDe(n))) hayTexto = true;
      return;
    }
    switch (n.type) {
      case 'heading': return agregar(n, ruta, 'titulo');
      case 'caption': return agregar(n, ruta, 'pie');
      case 'note': return agregar(n, ruta, 'nota');
      case 'listitem': return agregar(n, ruta, 'item');
      case 'list':
        for (const [i, c] of n.content.entries()) await recorrer(c, `${ruta}.${i}`);
        return;
      case 'image': return verOriginal(ruta, 'Figura');
      case 'table': return verOriginal(ruta, 'Tabla');
      case 'preformatted': return verOriginal(ruta, 'Texto con formato fijo');
      case 'math':
        if (!esProsa(textoDe(n))) return verOriginal(ruta, 'Fórmula');
    }
    // Los contenedores (citas, por ejemplo) tienen bloques dentro, no texto.
    if (n.content?.length && n.content.every((c: Nodo) => c.text === undefined)) {
      for (const [i, c] of n.content.entries()) await recorrer(c, `${ruta}.${i}`);
      return;
    }
    return agregar(n, ruta, 'parrafo');
  }

  for (const [i, n] of nodos.entries()) await recorrer(n, String(base + i));
  const primero = salida.bloques.find((b) => b.tipo !== 'aviso');
  if (salida.viene === null && primero?.tipo === 'parrafo' && /^\p{Ll}/u.test(primero.texto)) {
    primero.continua = true;
  }
  salida.sinTexto = !hayTexto && !salida.bloques.some((b) => b.tipo !== 'aviso');
  return salida;
}
