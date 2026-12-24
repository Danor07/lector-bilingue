"""Pruebas del servicio con motores simulados. Uso: .venv/bin/python pruebas/prueba_servicio.py"""
import sys, tempfile, threading, time, unittest
from pathlib import Path
from types import SimpleNamespace as NS

sys.path.insert(0, str(Path(__file__).parent.parent / "servicio"))
import anthropic, httpx2
from cola import Cache, Cola, cifras_faltantes
from motor import Cancelado, Desconectado, FalloTraduccion, Haiku, SinClave, partir


class Falso:
    nombre, modelo, trabajadores, configurado = "falso", "falso", 1, True

    def __init__(self, id="m1", paso=0.01):
        self.id, self.paso, self.vivo, self.pedidos, self.fallar = id, paso, True, [], set()

    def identidad(self):
        if not self.vivo:
            raise Desconectado("x")
        return self.id

    def traducir(self, texto, avanzar, cancelado):
        self.pedidos.append(texto)
        if texto in self.fallar:
            raise FalloTraduccion("no")
        for i in range(10):
            time.sleep(self.paso)
            if cancelado():
                raise Cancelado
            avanzar("x" * i)
        return "ES:" + texto


def pag(n, k=3):
    return {"pagina": n, "bloques": [{"posicion": str(i), "texto": f"p{n}b{i}"} for i in range(k)]}


def hasta(f, espera=6):
    fin = time.time() + espera
    while time.time() < fin:
        if r := f():
            return r
        time.sleep(0.02)
    raise AssertionError("no ocurrió a tiempo")


class Servicio(unittest.TestCase):
    def setUp(self):
        self.ruta = Path(tempfile.mkdtemp()) / "t.sqlite"

    def cola(self, m):
        c = Cola(m, Cache(self.ruta))
        self.addCleanup(setattr, c, "vivo", False)
        return c

    def ver(self, c, *pags, doc="d"):
        return c.sincronizar("s", doc, "e1", "en-es", list(pags))

    def lista(self, r, i=0):
        return all(b["estado"] == "lista" for b in r["paginas"][i]["bloques"])

    def test_orden_y_siguiente(self):
        m = Falso(); c = self.cola(m)
        hasta(lambda: self.lista(self.ver(c, pag(1), pag(2)), 1))
        self.assertEqual(m.pedidos, [f"p{n}b{i}" for n in (1, 2) for i in range(3)])

    def test_salto_descarta(self):
        m = Falso(paso=0.05); c = self.cola(m)
        hasta(lambda: self.ver(c, pag(20, 6), pag(21)) and m.pedidos)
        r = self.ver(c, pag(80), pag(81))
        self.assertEqual([p["pagina"] for p in r["paginas"]], [80, 81])
        r = hasta(lambda: (r := self.ver(c, pag(80), pag(81))) and self.lista(r) and r)
        self.assertEqual([b["texto"] for b in r["paginas"][0]["bloques"]], ["ES:p80b0", "ES:p80b1", "ES:p80b2"])
        self.assertEqual(sum(p.startswith("p20") for p in m.pedidos), 1)
        self.assertFalse(any(p.startswith("p21") for p in m.pedidos))

    def test_cache_con_motor_apagado_y_reinicio(self):
        m = Falso(); c = self.cola(m)
        hasta(lambda: self.lista(self.ver(c, pag(1)))); c.vivo = False
        m2 = Falso(); m2.vivo = False; c2 = self.cola(m2)
        r = self.ver(c2, pag(1))
        self.assertTrue(self.lista(r)); self.assertEqual(m2.pedidos, [])
        hasta(lambda: self.ver(c2, pag(1))["traductor"] == "desconectado")

    def test_modelos_separados(self):
        c = self.cola(Falso("m1")); hasta(lambda: self.lista(self.ver(c, pag(1)))); c.vivo = False
        c2 = self.cola(Falso("m2", 0.05)); hasta(lambda: c2.id_motor == "m2")
        self.assertFalse(self.lista(self.ver(c2, pag(1))))

    def test_error_y_reintento(self):
        m = Falso(); m.fallar = {"p1b1"}; c = self.cola(m)
        r = hasta(lambda: (r := self.ver(c, pag(1))) and r["paginas"][0]["bloques"][2]["estado"] == "lista" and r)
        self.assertEqual(r["paginas"][0]["bloques"][1]["estado"], "error")
        m.fallar = set(); c.reintentar("d", 1, "1")
        hasta(lambda: self.lista(self.ver(c, pag(1))))

    def test_cerrar_detiene(self):
        m = Falso(paso=0.05); c = self.cola(m)
        hasta(lambda: self.ver(c, pag(1, 6)) and m.pedidos)
        c.cerrar("s"); time.sleep(1); self.assertEqual(len(m.pedidos), 1)

    def test_varios_trabajadores_sin_duplicar(self):
        m = Falso(paso=0.03); m.trabajadores = 3; c = self.cola(m)
        hasta(lambda: self.lista(self.ver(c, pag(1, 9))))
        self.assertEqual(sorted(m.pedidos), sorted(set(m.pedidos)))

    def test_cifras(self):
        self.assertEqual(cifras_faltantes("rose 3.5% to 1,200 in the 1970s, 19th century", "subió 3,5 % a 1.200 en los años 70, siglo XIX"), [])
        self.assertEqual(cifras_faltantes("rose 3.5 points in 1987", "subió 35 puntos en 1978"), ["1987"])

    def test_partir_no_pierde_texto(self):
        t = "According to Dr. Smith (1987, pp. 3-4), prices fell. Output rose by 3.5 percent! Why? " * 30
        g = partir(t)
        self.assertEqual(" ".join(" ".join(g).split()), " ".join(t.split()))
        self.assertTrue(all(len(x) <= 1000 for x in g))
        self.assertFalse(any(x.endswith("Dr.") for x in g))

    def test_api_rechaza_webs(self):
        from fastapi.testclient import TestClient
        import servidor
        c = self.cola(Falso()); app = servidor.crear({"haiku": c, "local": c})
        web = TestClient(app, base_url="http://127.0.0.1")
        self.assertEqual(web.get("/salud").status_code, 403)
        h = {"X-Lector-Bilingue": "1"}
        self.assertEqual(web.get("/salud", headers=h).status_code, 200)
        self.assertEqual(web.get("/salud", headers={**h, "Host": "malo.com"}).status_code, 403)
        r = web.options("/sincronizar", headers={"Origin": "https://malo.com", "Access-Control-Request-Method": "POST"})
        self.assertNotIn("access-control-allow-origin", r.headers)


class PruebaHaiku(unittest.TestCase):
    """El SDK real contra respuestas HTTP simuladas."""

    def motor(self, estado, cuerpo, tipo="application/json"):
        vistos = []
        def responder(req):
            vistos.append(req)
            return httpx2.Response(estado, text=cuerpo, headers={"content-type": tipo})
        cli = anthropic.Anthropic(api_key="prueba", max_retries=0,
                                  http_client=anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(responder)))
        return Haiku(cliente=cli), vistos

    def flujo(self, fin):
        import json
        ev = [("message_start", {"message": {"id": "m", "type": "message", "role": "assistant", "model": "claude-haiku-5-5", "content": [], "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1}}}),
              ("content_block_start", {"index": 0, "content_block": {"type": "text", "text": ""}}),
              ("content_block_delta", {"index": 0, "delta": {"type": "text_delta", "text": "Hola "}}),
              ("content_block_delta", {"index": 0, "delta": {"type": "text_delta", "text": "mundo"}}),
              ("content_block_stop", {"index": 0}),
              ("message_delta", {"delta": {"stop_reason": fin, "stop_sequence": None}, "usage": {"output_tokens": 5}}),
              ("message_stop", {})]
        return "".join(f"event: {t}\ndata: {json.dumps({'type': t, **d})}\n\n" for t, d in ev)

    def test_traduce(self):
        import json
        m, vistos = self.motor(200, self.flujo("end_turn"), "text/event-stream")
        parciales = []
        self.assertEqual(m.traducir("Hello world", parciales.append, lambda: False), "Hola mundo")
        self.assertEqual(parciales, ["Hola ", "Hola mundo"])
        cuerpo = json.loads(vistos[0].content)
        self.assertEqual(cuerpo["model"], "claude-haiku-5-5"); self.assertNotIn("temperature", cuerpo)

    def test_incompleta_o_rechazada(self):
        for fin in ("max_tokens", "refusal"):
            m, _ = self.motor(200, self.flujo(fin), "text/event-stream")
            self.assertRaises(FalloTraduccion, m.traducir, "x", lambda _: 0, lambda: False)

    def test_clave_mala_no_insiste(self):
        m, _ = self.motor(401, '{"type":"error","error":{"type":"authentication_error","message":"no"}}')
        self.assertRaises(SinClave, m.traducir, "x", lambda _: 0, lambda: False)
        self.assertRaises(SinClave, m.identidad)


class SoloLocal(unittest.TestCase):
    def test_pedir_haiku_usa_el_local(self):
        from fastapi.testclient import TestClient
        import servidor
        c = Cola(Falso(), Cache(Path(tempfile.mkdtemp()) / "t.sqlite")); self.addCleanup(setattr, c, "vivo", False)
        web = TestClient(servidor.crear({"local": c}), base_url="http://127.0.0.1", headers={"X-Lector-Bilingue": "1"})
        for motor in ("haiku", "auto", "local"):
            r = web.post("/sincronizar", json={"sesion": "s", "doc": "d", "extractor": "e", "motor": motor, "paginas": [pag(1)]}).json()
            self.assertEqual((r["motor"], r["motores"]), ("falso", ["local"]))


if __name__ == "__main__":
    unittest.main()
