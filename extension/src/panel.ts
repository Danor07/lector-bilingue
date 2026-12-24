// Panel derecho de una pestaña del lector.

const HTML = 'http://www.w3.org/1999/xhtml';
const SERVICIO = 'http://127.0.0.1:8791';
const PREF = 'extensions.lector-bilingue.';

const CSS_PANEL = `
.lb-panel { display: flex; flex-direction: column; flex: none; min-width: 260px; min-height: 0;
  box-sizing: border-box; background: var(--material-background); color: var(--fill-primary);
  font-family: inherit; }
.lb-tirador { flex: none; width: 5px; cursor: ew-resize; background: var(--material-background);
  border-inline-start: 1px solid var(--fill-quinary); touch-action: none; }
.lb-tirador:hover, .lb-tirador:focus-visible { background: var(--fill-quarternary); outline: none; }
.lb-cabecera { display: flex; align-items: center; gap: 4px; padding: 6px 8px 6px 16px; min-height: 40px;
  box-sizing: border-box; border-bottom: 1px solid var(--fill-quinary); }
.lb-titulos { flex: 1; min-width: 0; }
.lb-titulo { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lb-estado { font-size: .9em; color: var(--fill-secondary); }
.lb-estado[data-problema] { color: var(--accent-red, #c0392b); }
.lb-cabecera button { appearance: none; border: 0; background: none; color: var(--fill-secondary);
  font: inherit; min-width: 28px; height: 28px; border-radius: 5px; padding: 0 6px; }
.lb-panel button:hover { background: var(--fill-quinary); }
.lb-panel button:focus-visible { outline: 2px solid var(--accent-blue, #4072e5); }
.lb-motor[hidden] { display: none; }
.lb-motor { font: inherit; font-size: .9em; color: var(--fill-secondary); background: transparent;
  border: 1px solid var(--fill-quinary); border-radius: 5px; height: 26px; }
.lb-texto { flex: 1; min-height: 0; overflow-y: auto; padding: 0 24px 60vh; line-height: 1.6;
  overflow-anchor: none;
  user-select: text; -moz-user-select: text; cursor: auto; }
.lb-pagina { min-height: 45vh; padding-top: 14px; }
.lb-pagina + .lb-pagina { border-top: 1px solid var(--fill-quinary); }
.lb-numero { font-size: .8em; color: var(--fill-secondary); user-select: none; -moz-user-select: none; }
.lb-pagina > * { max-width: 65ch; margin: 0 auto 1em; overflow-wrap: break-word; }
.lb-titulo-texto { font-weight: 650; font-size: 1.15em; line-height: 1.35; margin-top: 1.4em !important; }
.lb-item { padding-inline-start: 1.2em; box-sizing: border-box; }
.lb-pie, .lb-nota { font-size: .88em; color: var(--fill-secondary); }
.lb-original { font-size: .92em; color: var(--fill-secondary); }
.lb-aviso, .lb-marca { font-size: .85em; font-style: italic; color: var(--fill-secondary); }
.lb-marca { display: block; margin-top: .3em; }
.lb-pendiente { color: var(--fill-tertiary); }
.lb-fallo button { appearance: none; font: inherit; font-size: .85em; border: 1px solid var(--fill-quarternary);
  border-radius: 5px; background: none; color: inherit; padding: 2px 10px; margin-inline-start: 8px; }
`;

const CLASE: Record<string, string> = {
  parrafo: 'lb-parrafo', titulo: 'lb-titulo-texto', item: 'lb-item', pie: 'lb-pie',
  nota: 'lb-nota', original: 'lb-original', aviso: 'lb-aviso',
};

const PROBLEMAS: Record<string, string> = {
  sin_modelo: 'Falta instalar el modelo local',
  sin_clave: 'Haiku no tiene una clave válida',
  sin_saldo: 'La cuenta de Haiku no tiene crédito',
};

async function pedir(ruta: string, cuerpo: any): Promise<any> {
  const r = await fetch(SERVICIO + ruta, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Lector-Bilingue': '1' },
    body: JSON.stringify(cuerpo),
    credentials: 'omit',
  });
  if (!r.ok) throw new Error(`servicio: ${r.status}`);
  return r.json();
}

class Panel {
  sesion = Zotero.Utilities.randomString();
  pagina = -1; // la que se está leyendo en el panel
  secciones = new Map(); // página -> { p, raiz, extraida, nodos, respuestas, lista }; siempre contiguas
  visto: number | null = null; // última página informada por el PDF
  guiando = 0; // hasta este momento, los cambios del PDF los provocó el panel
  desplazado = false;
  lector: any = null; // paquete SDT
  meta: any = null;
  total = 0;
  cerrado = false;
  ocupado = false;
  proximo = 0; // no consultar al servicio antes de este momento
  medidas: any = {};
  reader: any;
  win: any;
  doc: any;
  alCerrar: () => void;
  temporizador: any;
  soltarSeleccion: any;
  motor: any; raiz: any; tirador: any; titulo: any; estado: any; texto: any;

  constructor(reader: any, alCerrar: () => void) {
    this.reader = reader;
    this.alCerrar = alCerrar;
    this.win = reader._window;
    this.doc = this.win.document;
    this.construir();
    this.preparar();
    this.temporizador = setInterval(() => this.latido(), 200);
    this.latido();
  }

  el(etiqueta: string, clase = '', texto = ''): any {
    const e = this.doc.createElementNS(HTML, etiqueta);
    if (clase) e.className = clase;
    if (texto) e.textContent = texto; // nunca innerHTML: el texto viene de un PDF y de un modelo
    return e;
  }

  construir() {
    if (!this.doc.getElementById('lb-estilos')) {
      const s = this.el('style', '', CSS_PANEL);
      s.id = 'lb-estilos';
      this.doc.documentElement.append(s);
    }
    const contenedor = this.reader._tabContainer;
    contenedor.style.flexDirection = 'row'; // el navegador no se mueve: moverlo recargaría el PDF
    this.tirador = this.el('div', 'lb-tirador');
    this.tirador.tabIndex = 0;
    this.tirador.setAttribute('role', 'separator');
    this.tirador.setAttribute('aria-label', 'Ancho del panel en español');
    this.raiz = this.el('section', 'lb-panel');
    this.raiz.setAttribute('aria-label', 'Traducción al español');

    const cabecera = this.el('div', 'lb-cabecera');
    const titulos = this.el('div', 'lb-titulos');
    this.titulo = this.el('div', 'lb-titulo', 'Español');
    this.estado = this.el('div', 'lb-estado');
    this.estado.setAttribute('role', 'status');
    titulos.append(this.titulo, this.estado);
    const boton = (t: string, nombre: string, f: () => void) => {
      const b = this.el('button', '', t);
      b.title = nombre;
      b.setAttribute('aria-label', nombre);
      b.addEventListener('click', f);
      return b;
    };
    this.motor = this.el('select', 'lb-motor');
    this.motor.title = 'Motor de traducción';
    this.motor.setAttribute('aria-label', 'Motor de traducción');
    for (const [valor, nombre] of [['local', 'Local'], ['haiku', 'Haiku (nube)']]) {
      const o = this.el('option', '', nombre);
      o.value = valor;
      this.motor.append(o);
    }
    this.motor.value = Zotero.Prefs.get(PREF + 'motor', true) === 'haiku' ? 'haiku' : 'local';
    this.motor.hidden = true; // solo aparece si el servicio ofrece más de un motor
    this.motor.addEventListener('change', () => {
      Zotero.Prefs.set(PREF + 'motor', this.motor.value, true);
      this.vaciar(); // vuelve a pintar con el otro motor
    });
    cabecera.append(
      titulos,
      this.motor,
      boton('A−', 'Reducir letra', () => this.letra(-1)),
      boton('A+', 'Agrandar letra', () => this.letra(1)),
      boton('✕', 'Cerrar panel', () => this.cerrar())
    );
    this.texto = this.el('div', 'lb-texto');
    this.texto.lang = 'es';
    this.texto.tabIndex = 0;
    this.texto.addEventListener('scroll', () => { this.desplazado = true; });
    this.raiz.append(cabecera, this.texto);
    contenedor.append(this.tirador, this.raiz);

    this.ancho(Zotero.Prefs.get(PREF + 'ancho', true) || Math.round(contenedor.clientWidth * 0.42) || 480);
    this.letra(0);
    this.arrastre();
    this.seleccion();
  }

  ancho(px: number, guardar = false) {
    const max = Math.max(260, (this.reader._tabContainer.clientWidth || 1200) - 320);
    const w = Math.round(Math.min(max, Math.max(260, px)));
    this.raiz.style.width = w + 'px';
    if (guardar) Zotero.Prefs.set(PREF + 'ancho', w, true);
  }

  letra(cambio: number) {
    const px = Math.min(28, Math.max(12, (Zotero.Prefs.get(PREF + 'letra', true) || 16) + cambio));
    if (cambio) Zotero.Prefs.set(PREF + 'letra', px, true);
    this.texto.style.fontSize = px + 'px';
  }

  arrastre() {
    const t = this.tirador;
    let inicio: any = null;
    t.addEventListener('pointerdown', (e: any) => {
      inicio = { x: e.clientX, w: this.raiz.getBoundingClientRect().width };
      t.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    t.addEventListener('pointermove', (e: any) => inicio && this.ancho(inicio.w + inicio.x - e.clientX));
    const fin = () => {
      if (inicio) this.ancho(this.raiz.getBoundingClientRect().width, true);
      inicio = null;
    };
    t.addEventListener('pointerup', fin);
    t.addEventListener('pointercancel', fin);
    t.addEventListener('keydown', (e: any) => {
      const d = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0;
      if (d) this.ancho(this.raiz.getBoundingClientRect().width + d, true);
    });
  }

  // Al seleccionar más allá del borde, Firefox pierde el inicio de la selección porque lo que
  // rodea al panel no es seleccionable. En esa franja, el panel se desplaza y selecciona solo.
  seleccion() {
    let desde: any = null, x = 0, y = 0, reloj: any = null; // desde: donde se apretó el botón
    const parar = () => { clearInterval(reloj); reloj = null; };
    const exceso = () => {
      const c = this.texto.getBoundingClientRect();
      return y > c.bottom - 12 ? y - c.bottom + 12 : y < c.top ? y - c.top : 0;
    };
    const paso = () => {
      const d = exceso();
      const c = this.texto.getBoundingClientRect();
      this.texto.scrollTop += Math.sign(d) * Math.min(30, 3 + Math.abs(d) / 3);
      const pos = this.doc.caretPositionFromPoint(
        Math.min(c.right - 30, Math.max(c.left + 26, x)), d > 0 ? c.bottom - 14 : c.top + 4);
      const sel = this.win.getSelection();
      if (pos && this.texto.contains(pos.offsetNode) && this.texto.contains(desde.offsetNode)) {
        sel.setBaseAndExtent(desde.offsetNode, desde.offset, pos.offsetNode, pos.offset);
      }
    };
    const mover = (e: any) => {
      if (!desde) return;
      if (!(e.buttons & 1)) return soltar();
      x = e.clientX;
      y = e.clientY;
      if (!exceso()) return parar();
      e.preventDefault();
      reloj ??= setInterval(paso, 40);
      paso();
    };
    const soltar = () => { desde = null; parar(); };
    this.texto.addEventListener('mousedown', (e: any) => {
      const enTexto = e.clientX < this.texto.getBoundingClientRect().left + this.texto.clientWidth; // no en la barra
      desde = e.button === 0 && enTexto ? this.doc.caretPositionFromPoint(e.clientX, e.clientY) : null;
    });
    this.win.addEventListener('mousemove', mover, true);
    this.win.addEventListener('mouseup', soltar, true);
    this.soltarSeleccion = () => {
      soltar();
      this.win.removeEventListener('mousemove', mover, true);
      this.win.removeEventListener('mouseup', soltar, true);
    };
  }

  decir(texto: string, problema = false) {
    if (this.estado.textContent !== texto) this.estado.textContent = texto;
    this.estado.toggleAttribute('data-problema', problema);
  }

  async preparar() {
    this.decir('Leyendo el PDF…');
    try {
      const lector = await Zotero.SDT.getReader(this.reader.itemID, {
        isPriority: true,
        onProgress: (p: number) => {
          if (!this.cerrado && !this.lector) this.decir(`Leyendo el PDF… ${Math.round(p)} %`);
        },
      });
      if (this.cerrado) return;
      if (!lector) {
        this.decir('No se pudo leer el texto de este PDF', true);
        return;
      }
      this.meta = await lector.getMetadata();
      this.total = (await lector.getCatalog()).pages?.length || 0;
      this.lector = lector;
      this.vaciar();
      this.latido();
    }
    catch (e) {
      Zotero.logError(e);
      this.decir('No se pudo leer el texto de este PDF', true);
    }
  }

  paginaVisible(): number | null {
    const s = this.reader._internalReader?._state;
    const stats = s?.primary === false ? s.secondaryViewStats : s?.primaryViewStats;
    return Number.isInteger(stats?.pageIndex) ? stats.pageIndex : null;
  }

  async latido() {
    if (this.cerrado) return;
    if (!this.raiz.isConnected) return this.cerrar();
    // Una pestaña en segundo plano calla y el servicio descarta sus trabajos.
    if (this.win.Zotero_Tabs.selectedID !== this.reader.tabID) return;
    try {
      const visto = this.paginaVisible();
      if (!this.lector) {
        if (visto !== null) this.titulo.textContent = `Español · página ${visto + 1}`;
        return;
      }
      this.acompasar(visto);
      await this.sincronizar();
    }
    catch (e) {
      Zotero.logError(e);
    }
  }

  // El PDF y el panel se siguen mutuamente; manda el último que movió la persona.
  acompasar(visto: number | null) {
    if (this.pagina === -1) {
      if (visto === null) return;
      this.visto = visto;
      this.irA(visto);
      return;
    }
    if (Date.now() < this.guiando) this.visto = visto;
    else if (visto !== null && visto !== this.visto) {
      this.visto = visto;
      if (visto !== this.pagina) this.irA(visto);
    }
    if (!this.desplazado) return;
    this.desplazado = false;
    const leida = this.paginaLeida();
    if (leida === this.pagina) return;
    this.fijar(leida);
    if (visto !== leida) {
      this.guiando = Date.now() + 700;
      this.reader.navigate({ pageIndex: leida });
    }
  }

  // La última página que empieza por encima del 40 % del panel.
  paginaLeida(): number {
    const caja = this.texto.getBoundingClientRect();
    const linea = caja.top + caja.height * 0.4;
    let leida = this.pagina;
    for (const [p, s] of [...this.secciones].sort((a: any, b: any) => a[0] - b[0])) {
      if (s.raiz.getBoundingClientRect().top <= linea) leida = p;
    }
    return leida;
  }

  vaciar() {
    this.pagina = -1;
    this.secciones.clear();
    this.texto.replaceChildren();
  }

  irA(p: number) {
    if (!this.secciones.has(p)) this.vaciar();
    this.fijar(p);
    this.texto.scrollTop += this.secciones.get(p).raiz.getBoundingClientRect().top
      - this.texto.getBoundingClientRect().top;
  }

  fijar(p: number) {
    this.pagina = p;
    this.proximo = 0;
    this.medidas = { inicio: Date.now(), primero: null, completa: null };
    this.cargarCerca(p).catch((e: any) => Zotero.logError(e));
    this.titular();
    if (!this.secciones.get(p).lista) this.decir('Preparando la página…');
  }

  titular() {
    const etiqueta = this.secciones.get(this.pagina)?.extraida?.etiqueta;
    const n = String(this.pagina + 1);
    this.titulo.textContent = `Español · página ${n}` + (etiqueta && etiqueta !== n ? ` (impresa ${etiqueta})` : '');
  }

  async cargarCerca(p: number) {
    for (const q of [p, p + 1, p - 1]) {
      if (this.cerrado || this.pagina !== p) return;
      if (q >= 0 && (q === p || q < this.total) && !this.secciones.has(q)) await this.cargar(q);
    }
  }

  async cargar(p: number) {
    const s: any = { p, raiz: this.el('div', 'lb-pagina'), extraida: null, nodos: new Map(), respuestas: new Map(), lista: false };
    s.numero = this.el('div', 'lb-numero', `Página ${p + 1}`);
    s.raiz.append(s.numero);
    this.secciones.set(p, s);
    const despues = this.secciones.get(p + 1)?.raiz || null;
    this.sinSaltar(() => this.texto.insertBefore(s.raiz, despues));
    let extraida: any = null;
    try {
      extraida = await extraerPagina(this.lector, p);
    }
    catch (e) {
      Zotero.logError(e);
    }
    if (this.cerrado || this.secciones.get(p) !== s) return;
    this.sinSaltar(() => {
      if (extraida) this.pintar(s, extraida);
      else s.raiz.append(this.el('p', 'lb-aviso', 'No se pudo leer el texto de esta página.'));
    });
    s.extraida = extraida;
    this.proximo = 0;
    if (p === this.pagina) {
      this.titular();
      if (!extraida) this.decir('No se pudo leer esta página', true);
    }
  }

  // Lo que cambia por encima de la lectura no debe mover el renglón que se está leyendo.
  sinSaltar(cambio: () => void) {
    const borde = this.texto.getBoundingClientRect().top + 1;
    const debajo = (e: any) => e.getBoundingClientRect().bottom > borde;
    const seccion: any = [...this.texto.children].find(debajo);
    const ancla: any = seccion && ([...seccion.children].find(debajo) || seccion);
    const antes = ancla?.getBoundingClientRect().top;
    cambio();
    const salto = ancla?.isConnected ? ancla.getBoundingClientRect().top - antes : 0;
    if (Math.abs(salto) >= 1) this.texto.scrollTop += salto;
  }

  pintar(s: any, pagina: any) {
    if (pagina.viene !== null) {
      s.numero.textContent += ` · su primer párrafo está completo en la página ${pagina.viene + 1}`;
    }
    if (pagina.sinTexto) {
      s.raiz.append(this.el('p', 'lb-aviso',
        'Esta página no tiene texto seleccionable. Si es un escaneo, necesita OCR.'));
      return;
    }
    for (const b of pagina.bloques) {
      const n = this.el(b.tipo === 'titulo' ? 'h2' : 'p', CLASE[b.tipo]);
      if (b.tipo === 'original' || b.tipo === 'aviso') n.textContent = b.texto;
      else {
        n.textContent = '…';
        n.classList.add('lb-pendiente');
        n.style.minHeight = Math.ceil(b.texto.length / 65) * 1.6 + 'em'; // reserva el lugar de la traducción
        s.nodos.set(b.posicion, { n, b });
      }
      s.raiz.append(n);
    }
  }

  async sincronizar() {
    const actual = this.secciones.get(this.pagina)?.extraida;
    if (this.ocupado || !actual || Date.now() < this.proximo) return;
    const motor = this.motor.value;
    const traducibles = (e: any) => ({
      pagina: e.pagina,
      bloques: e.bloques
        .filter((b: any) => b.tipo !== 'original' && b.tipo !== 'aviso')
        .map((b: any) => ({ posicion: b.posicion, texto: b.texto })),
    });
    const paginas = [actual, this.secciones.get(this.pagina + 1)?.extraida].filter(Boolean).map(traducibles);
    if (actual.sinTexto) this.decir('Sin texto seleccionable');
    this.ocupado = true;
    this.proximo = Infinity; // cargar o cambiar de página durante el pedido lo vuelve a 0
    let r;
    try {
      r = await pedir('/sincronizar', {
        sesion: this.sesion,
        doc: this.meta.source.hash,
        extractor: `sdt${this.meta.processor.version}.${VERSION_EXTRACTOR}`,
        motor,
        paginas,
      });
    }
    catch {
      if (this.cerrado) return;
      this.proximo = Date.now() + 2000;
      if (!actual.sinTexto) this.decir('Traductor desconectado', true);
      return;
    }
    finally {
      this.ocupado = false;
    }
    if (this.cerrado || this.motor.value !== motor || r.doc !== this.meta.source.hash) return;
    this.aplicar(r);
  }

  aplicar(r: any) {
    this.motor.hidden = r.motores.length < 2;
    this.sinSaltar(() => {
      for (const { pagina, bloques } of r.paginas) {
        const s = this.secciones.get(pagina);
        if (!s?.extraida) continue;
        for (const b of bloques) {
          const firma = JSON.stringify(b);
          if (s.respuestas.get(b.posicion) === firma) continue;
          s.respuestas.set(b.posicion, firma);
          this.pintarBloque(s, b);
        }
        s.lista = bloques.every((b: any) => b.estado === 'lista');
      }
    });
    // La persona pudo cambiar de página durante el pedido: el estado lo dirá el próximo.
    if (r.paginas[0].pagina !== this.pagina) {
      this.proximo = 0;
      return;
    }
    const bloques = r.paginas[0].bloques;
    const listas = bloques.filter((b: any) => b.estado === 'lista').length;
    const fallos = bloques.filter((b: any) => b.estado === 'error').length;
    const m = this.medidas;
    if (listas && !m.primero) m.primero = Date.now() - m.inicio;
    const falta = bloques.length - listas - fallos;
    if (!falta && !m.completa) {
      m.completa = Date.now() - m.inicio;
      Zotero.debug(`Lector bilingüe: página ${this.pagina + 1}, primer párrafo ${m.primero} ms, completa ${m.completa} ms`);
    }
    const pendienteSig = (r.paginas[1]?.bloques || []).some((b: any) => b.estado === 'pendiente' || b.estado === 'traduciendo');

    if (this.secciones.get(this.pagina).extraida.sinTexto) this.decir('Sin texto seleccionable');
    else if (falta && r.traductor === 'desconectado') this.decir('Traductor desconectado', true);
    else if (falta && PROBLEMAS[r.traductor]) this.decir(PROBLEMAS[r.traductor], true);
    else if (falta) this.decir(`Traduciendo ${Math.min(listas + fallos + 1, bloques.length)} de ${bloques.length} párrafos`);
    else if (fallos) this.decir(fallos === 1 ? '1 párrafo sin traducir' : `${fallos} párrafos sin traducir`, true);
    else this.decir(`Lista · ${r.motor === 'haiku' ? 'Haiku' : 'modelo local'}`);

    // Con todo listo no hay nada que preguntar hasta el próximo cambio de página.
    if (this.proximo && (falta || pendienteSig)) this.proximo = Date.now() + (r.traductor === 'listo' ? 250 : 2000);
  }

  pintarBloque(s: any, r: any) {
    const destino = s.nodos.get(r.posicion);
    if (!destino) return;
    const { n, b } = destino;
    n.classList.toggle('lb-pendiente', r.estado === 'pendiente' || r.estado === 'traduciendo');
    if (r.estado === 'lista' || r.estado === 'error') n.style.minHeight = '';
    n.classList.toggle('lb-fallo', r.estado === 'error');
    if (r.estado === 'error') {
      n.textContent = b.texto;
      n.lang = 'en';
      const boton = this.el('button', '', 'Reintentar');
      boton.addEventListener('click', async () => {
        boton.disabled = true;
        await pedir('/reintentar', { doc: this.meta.source.hash, pagina: s.p, posicion: r.posicion })
          .catch(() => {});
        this.proximo = 0;
      });
      n.append(boton);
      return;
    }
    n.lang = 'es';
    n.textContent = r.texto || '…';
    if (r.estado !== 'lista') return;
    const marcas = [];
    if (r.cifras) marcas.push(`Revisar en el original: ${r.cifras.join(', ')}`);
    if (b.continua) marcas.push('Continúa una frase de la página anterior');
    if (b.notacion) marcas.push('Contiene notación: contrastar con el original');
    for (const m of marcas) n.append(this.el('span', 'lb-marca', m));
  }

  cerrar() {
    if (this.cerrado) return;
    this.cerrado = true;
    clearInterval(this.temporizador);
    this.soltarSeleccion();
    pedir('/cerrar', { sesion: this.sesion }).catch(() => {});
    this.raiz.remove();
    this.tirador.remove();
    if (this.reader._tabContainer) this.reader._tabContainer.style.flexDirection = '';
    this.alCerrar();
  }
}
