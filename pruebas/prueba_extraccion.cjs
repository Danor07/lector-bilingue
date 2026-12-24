// Extracción sobre un paquete SDT real. Uso: node prueba_extraccion.cjs <modulo-sdt.js> <paquete> [páginas a mostrar]
const fs = require('fs'), vm = require('vm'), zlib = require('zlib'), path = require('path'), assert = require('assert');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension/build/extraccion.js'), 'utf8'), ctx);
(async () => {
  const SDT = require(path.resolve(process.argv[2]));
  const lector = await SDT.openStructuredDocumentTextPack(new Uint8Array(fs.readFileSync(process.argv[3])), { inflate: (x) => new Uint8Array(zlib.inflateRawSync(x)) });
  const total = (await lector.getCatalog()).pages.length, vistos = new Set(), tipos = {}, ver = (process.argv[4] || '').split(',').filter(Boolean).map(Number);
  let viene = 0, sin = [], pag = [];
  for (let p = 0; p < total; p++) {
    const r = await ctx.extraerPagina(lector, p);
    if (r.viene !== null) { viene++; assert(r.viene < p); }
    if (r.sinTexto) sin.push(p + 1);
    pag.push(r);
    for (const b of r.bloques) {
      assert(!vistos.has(b.posicion), `duplicado ${b.posicion} en ${p}`); vistos.add(b.posicion);
      tipos[b.tipo] = (tipos[b.tipo] || 0) + 1;
    }
    if (ver.includes(p)) { console.log(`\n== ${p + 1} (${r.etiqueta}) viene=${r.viene}`); for (const b of r.bloques) console.log(`[${b.tipo}${b.notacion ? '*' : ''}] ${b.texto.slice(0, 130)} … ${b.texto.slice(-50)}`); }
  }
  // Ninguna letra del cuerpo debe perderse: cada bloque sin previousPart aparece una vez.
  const m = await lector.materialize(); let esperados = 0;
  const cuenta = (n) => { if (n.flowClass === 'excluded') return; const h = (n.content || []).filter((c) => c.text === undefined); if (h.length) return h.forEach(cuenta); if (!n.previousPart && /\p{L}{3}/u.test((n.content || []).map((c) => c.text).join(''))) esperados++; };
  m.content.forEach(cuenta);
  console.log(`\n${total} páginas, bloques ${vistos.size} (con texto esperados ~${esperados}), párrafos continuados ${viene}, sin texto: ${sin}`, tipos);
})().catch((e) => { console.error(e); process.exit(1); });
