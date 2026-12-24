// Punto de entrada de la extensión.

const paneles = new Map(); // tabID -> Panel
const botones = new Set<WeakRef<any>>();
let alMontarBarra: any = null;

function pintarBotones() {
  for (const ref of botones) {
    const b = ref.deref();
    try {
      if (!b?.isConnected) botones.delete(ref);
      else {
        const abierto = paneles.has(b.dataset.lbTab);
        b.classList.toggle('active', abierto);
        b.setAttribute('aria-pressed', String(abierto));
      }
    }
    catch { // documento de una pestaña ya cerrada
      botones.delete(ref);
    }
  }
}

function alternar(reader: any) {
  const id = reader.tabID;
  if (paneles.has(id)) paneles.get(id).cerrar();
  else {
    paneles.set(id, new Panel(reader, () => {
      paneles.delete(id);
      pintarBotones();
    }));
  }
  pintarBotones();
}

function install() {}
function uninstall() {}

async function startup({ id, rootURI }: any) {
  await Zotero.initializationPromise;
  for (const f of ['extraccion.js', 'panel.js']) {
    Services.scriptloader.loadSubScriptWithOptions(rootURI + f, { target: globalThis, ignoreCache: true });
  }
  alMontarBarra = ({ reader, doc, append }: any) => {
    if (reader.type !== 'pdf' || !reader.tabID) return; // solo PDF en pestaña
    const b = doc.createElement('button');
    b.className = 'toolbar-button lb-boton';
    b.dataset.lbTab = reader.tabID;
    b.style.cssText = 'font-size:13px;font-weight:600';
    b.textContent = 'ES';
    b.title = 'Leer en español';
    b.setAttribute('aria-label', 'Leer en español');
    b.tabIndex = -1;
    b.addEventListener('click', () => alternar(reader));
    append(b);
    botones.add(new WeakRef(b));
    pintarBotones();
  };
  Zotero.Reader.registerEventListener('renderToolbar', alMontarBarra, id);
}

function shutdown(_datos: any, motivo: any) {
  if (motivo === APP_SHUTDOWN) return;
  for (const p of [...paneles.values()]) p.cerrar();
  for (const ref of botones) {
    try { ref.deref()?.parentElement?.remove(); }
    catch { /* pestaña cerrada */ }
  }
  Zotero.Reader.unregisterEventListener('renderToolbar', alMontarBarra);
  for (const w of Zotero.getMainWindows()) w.document.getElementById('lb-estilos')?.remove();
}
