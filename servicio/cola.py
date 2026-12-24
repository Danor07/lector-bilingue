"""Caché en SQLite y cola de traducción.

La extensión envía siempre el estado que desea ver (página visible y, después,
la siguiente). Lo que no figure en el último pedido de una sesión deja de existir
para la cola, así que un salto de página descarta solo los trabajos viejos."""

import hashlib
import re
import sqlite3
import threading
import time

from motor import Cancelado, Desconectado, FalloTraduccion, SinClave, SinModelo, SinSaldo

ESTADOS = {Desconectado: "desconectado", SinModelo: "sin_modelo", SinClave: "sin_clave", SinSaldo: "sin_saldo"}
CADUCIDAD_SESION = 8  # segundos sin noticias del panel


def huella(texto):
    return hashlib.sha256(texto.encode()).hexdigest()[:24]


def cifras_faltantes(original, traduccion):
    """Números del original que no aparecen en la traducción (3.5 equivale a 3,5)."""
    limpia = lambda s: re.sub(r"(?<=\d)[.,\s\u00a0\u202f](?=\d)", "", s)
    destino = re.findall(r"\d+", limpia(traduccion))
    faltan = []
    for m in re.finditer(r"\d[\d.,]*\d|\d", original):
        resto = original[m.end() : m.end() + 2]
        if re.match(r"st|nd|rd|th", resto):  # 19th century -> siglo XIX
            continue
        n = re.sub(r"\D", "", m.group())
        if n in destino:
            continue
        if resto[:1] == "s" and n[-2:] in destino:  # 1970s -> años 70
            continue
        faltan.append(m.group())
    return faltan


class Cache:
    def __init__(self, ruta):
        self.db = sqlite3.connect(ruta, check_same_thread=False)
        self.candado = threading.Lock()
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute(
            """CREATE TABLE IF NOT EXISTS traducciones(
                doc TEXT, pagina INT, posicion TEXT, bloque TEXT, idiomas TEXT,
                extractor TEXT, motor TEXT, texto TEXT NOT NULL, ms INT, creado REAL,
                PRIMARY KEY(doc, pagina, posicion, bloque, idiomas, extractor, motor))"""
        )
        self.db.execute("CREATE TABLE IF NOT EXISTS ajustes(clave TEXT PRIMARY KEY, valor TEXT)")
        self.db.commit()

    def leer(self, clave):
        with self.candado:
            f = self.db.execute(
                "SELECT texto FROM traducciones WHERE doc=? AND pagina=? AND posicion=? "
                "AND bloque=? AND idiomas=? AND extractor=? AND motor=?", clave
            ).fetchone()
        return f[0] if f else None

    def guardar(self, clave, texto, ms):
        with self.candado, self.db:
            self.db.execute(
                "INSERT OR REPLACE INTO traducciones VALUES(?,?,?,?,?,?,?,?,?,?)",
                (*clave, texto, ms, time.time()),
            )

    def ajuste(self, clave, valor=None):
        with self.candado, self.db:
            if valor is not None:
                self.db.execute("INSERT OR REPLACE INTO ajustes VALUES(?,?)", (clave, valor))
            f = self.db.execute("SELECT valor FROM ajustes WHERE clave=?", (clave,)).fetchone()
        return f[0] if f else None


class Cola:
    def __init__(self, motor, cache):
        self.motor, self.cache = motor, cache
        self.cond = threading.Condition()
        self.sesiones = {}  # sesión -> (momento, [(clave, texto), ...])
        self.errores = {}  # clave -> motivo
        self.en_curso = {}  # clave -> texto parcial
        self.estado = "conectando"
        # Con el modelo apagado hay que seguir encontrando su caché.
        self.id_motor = cache.ajuste(f"motor:{motor.modelo}")
        self.vivo = True
        self.llamadas = 0
        threading.Thread(target=self._vigilar, daemon=True).start()
        for _ in range(motor.trabajadores):
            threading.Thread(target=self._trabajar, daemon=True).start()

    # --- lo que usa la API ---

    def sincronizar(self, sesion, doc, extractor, idiomas, paginas):
        """Fija lo que la sesión quiere y devuelve lo que ya hay."""
        motor = self.id_motor or "desconocido"
        deseados, salida = [], []
        with self.cond:
            for p in paginas:
                bloques = []
                for b in p["bloques"]:
                    clave = (doc, p["pagina"], b["posicion"], huella(b["texto"]), idiomas, extractor, motor)
                    texto = self.cache.leer(clave)
                    r = {"posicion": b["posicion"], "estado": "pendiente"}
                    if texto is not None:
                        r.update(estado="lista", texto=texto)
                        if faltan := cifras_faltantes(b["texto"], texto):
                            r["cifras"] = faltan
                    elif clave in self.errores:
                        r.update(estado="error", motivo=self.errores[clave])
                    else:
                        deseados.append((clave, b["texto"]))
                        if clave in self.en_curso:
                            r.update(estado="traduciendo", texto=self.en_curso[clave])
                    bloques.append(r)
                salida.append({"pagina": p["pagina"], "bloques": bloques})
            self.sesiones[sesion] = (time.monotonic(), deseados)
            self.cond.notify_all()
        return {"traductor": self.estado, "motor": self.motor.nombre, "doc": doc, "paginas": salida}

    def reintentar(self, doc, pagina, posicion):
        with self.cond:
            for c in [c for c in self.errores if c[:3] == (doc, pagina, posicion)]:
                del self.errores[c]

    def cerrar(self, sesion):
        with self.cond:
            self.sesiones.pop(sesion, None)

    # --- hilos ---

    def _vigentes(self):
        limite = time.monotonic() - CADUCIDAD_SESION
        for s in [s for s, (t, _) in self.sesiones.items() if t < limite]:
            del self.sesiones[s]
        # Primero la sesión que habló más recientemente; dentro de ella, el orden pedido.
        return [t for _, ts in sorted(self.sesiones.values(), key=lambda v: -v[0]) for t in ts]

    def _siguiente(self):
        for clave, texto in self._vigentes():
            if clave not in self.errores and clave not in self.en_curso and clave[-1] == self.id_motor and self.cache.leer(clave) is None:
                return clave, texto
        return None

    def _cancelado(self, clave):
        with self.cond:
            return not any(c == clave for c, _ in self._vigentes())

    def _comprobar(self):
        try:
            nuevo = self.motor.identidad()
            if nuevo != self.id_motor:
                self.cache.ajuste(f"motor:{self.motor.modelo}", nuevo)
                self.id_motor = nuevo
            self.estado = "listo"
        except tuple(ESTADOS) as e:
            self.estado = ESTADOS[type(e)]

    def _vigilar(self):
        while self.vivo:
            self._comprobar()
            with self.cond:
                self.cond.notify_all()
            time.sleep(3)

    def _trabajar(self):
        while self.vivo:
            with self.cond:
                trabajo = self._siguiente() if self.estado == "listo" else None
                if not trabajo:
                    self.cond.wait(1)
                    continue
                clave, texto = trabajo
                self.en_curso[clave] = ""
            inicio = time.monotonic()
            try:
                self.llamadas += 1
                resultado = self.motor.traducir(
                    texto,
                    lambda parcial: self.en_curso.__setitem__(clave, parcial),
                    lambda: self._cancelado(clave),
                )
                self.cache.guardar(clave, resultado, int((time.monotonic() - inicio) * 1000))
            except Cancelado:
                pass
            except tuple(ESTADOS) as e:
                self.estado = ESTADOS[type(e)]
            except FalloTraduccion as e:
                self.errores[clave] = str(e)
            except Exception as e:  # el trabajador no debe morir; sin contenido en el log
                self.errores[clave] = "error interno"
                print(f"error interno: {type(e).__name__}", flush=True)
            finally:
                with self.cond:
                    self.en_curso.pop(clave, None)
                    self.cond.notify_all()
