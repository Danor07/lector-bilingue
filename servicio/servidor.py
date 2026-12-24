"""API local. Escucha solo en 127.0.0.1 y no registra contenido."""

import os
from pathlib import Path

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from cola import Cache, Cola
from motor import Haiku, Ollama

PUERTO = int(os.environ.get("LECTOR_PUERTO", "8791"))
DATOS = Path(os.environ.get("LECTOR_DATOS", Path.home() / ".local/share/lector-bilingue/datos"))


class Bloque(BaseModel):
    posicion: str = Field(max_length=40)
    texto: str = Field(max_length=40_000)


class Pagina(BaseModel):
    pagina: int
    bloques: list[Bloque] = Field(max_length=500)


class Pedido(BaseModel):
    sesion: str
    doc: str
    extractor: str
    idiomas: str = "en-es"
    motor: str = "local"
    paginas: list[Pagina] = Field(max_length=2)  # visible y siguiente, en ese orden


class Reintento(BaseModel):
    doc: str
    pagina: int
    posicion: str


class Cierre(BaseModel):
    sesion: str


def crear(colas):
    def elegir(nombre):
        return colas.get(nombre) or colas["local"]

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def solo_la_extension(request: Request, siguiente):
        # Una web abierta en el navegador también alcanza 127.0.0.1. La cabecera
        # propia la obliga a un preflight CORS que aquí nunca se concede, y
        # comprobar Host evita el DNS rebinding.
        host = request.headers.get("host", "").rsplit(":", 1)[0]
        if host not in ("127.0.0.1", "localhost") or request.headers.get("x-lector-bilingue") != "1":
            return JSONResponse({"error": "prohibido"}, 403)
        return await siguiente(request)

    @app.get("/salud")
    def salud():
        return {n: {"estado": c.estado, "modelo": c.motor.modelo, "llamadas": c.llamadas} for n, c in colas.items()}

    @app.post("/sincronizar")
    def sincronizar(p: Pedido):
        elegida = elegir(p.motor)
        for c in colas.values():
            if c is not elegida:
                c.cerrar(p.sesion)
        r = elegida.sincronizar(p.sesion, p.doc, p.extractor, p.idiomas, [x.model_dump() for x in p.paginas])
        return {**r, "motores": list(colas)}

    @app.post("/reintentar")
    def reintentar(r: Reintento):
        for cola in colas.values():
            cola.reintentar(r.doc, r.pagina, r.posicion)
        return {"ok": True}

    @app.post("/cerrar")
    def cerrar(c: Cierre):
        for cola in colas.values():
            cola.cerrar(c.sesion)
        return {"ok": True}

    return app


def main():
    DATOS.mkdir(parents=True, exist_ok=True, mode=0o700)
    cache = Cache(DATOS / "traducciones.sqlite")
    local = Ollama(
        os.environ.get("LECTOR_MODELO", "translategemma:4b"),
        puerto=int(os.environ.get("LECTOR_OLLAMA_PUERTO", "11434")),
    )
    motores = [local]
    # La nube exige activarla a propósito: una clave que ande suelta en la máquina no alcanza.
    if os.environ.get("LECTOR_HAIKU") == "1":
        motores.append(Haiku())
    colas = {m.nombre: Cola(m, cache) for m in motores}
    uvicorn.run(crear(colas), host="127.0.0.1", port=PUERTO, access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
