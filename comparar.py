"""Traduce los mismos párrafos de un PDF con el modelo local y con Haiku.
Uso: python comparar.py archivo.pdf PÁGINA > comparacion.md   (Haiku consume saldo de tu cuenta)"""
import re, subprocess, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent / "servicio"))
from motor import Haiku, Ollama

pdf, pagina = sys.argv[1], sys.argv[2]
crudo = subprocess.run(["pdftotext", "-f", pagina, "-l", pagina, pdf, "-"], capture_output=True, text=True, check=True).stdout
parrafos = [re.sub(r"\s+", " ", re.sub(r"(?<=[a-z])-\n(?=[a-z])", "", p)).strip() for p in crudo.split("\n\n")]
motores = [m for m in (Ollama(), Haiku()) if m.configurado]
for p in [p for p in parrafos if len(p) > 150][:6]:
    print(f"## Original\n\n{p}\n")
    for m in motores:
        inicio = time.monotonic()
        try:
            texto = m.traducir(p, lambda _: None, lambda: False)
        except Exception as e:
            texto = f"(falló: {type(e).__name__})"
        print(f"**{m.nombre}** · {time.monotonic() - inicio:.1f} s\n\n{texto}\n", flush=True)
