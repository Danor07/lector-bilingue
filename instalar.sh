#!/usr/bin/env bash
# Instala el servicio y lo deja arrancando con la sesión. Se puede repetir sin perder traducciones.
set -euo pipefail
aqui=$(cd "$(dirname "$0")" && pwd)
base=$HOME/.local/share/lector-bilingue
unidades=$HOME/.config/systemd/user
mkdir -p "$base/servicio" "$base/modelos" "$unidades" && chmod 700 "$base"
# Usa el Ollama propio de esta carpeta si existe; si no, el que ya tenga el sistema.
propio=no
[ -x "$base/ollama/bin/ollama" ] && propio=si
if [ $propio = no ] && ! command -v ollama >/dev/null; then
  echo "Falta Ollama: https://ollama.com/download"; exit 1
fi
command -v uv >/dev/null || { echo "Falta uv: https://docs.astral.sh/uv/"; exit 1; }
cp "$aqui"/servicio/{motor,cola,servidor}.py "$aqui/servicio/pyproject.toml" "$base/servicio/"
cp "$aqui/configurar-haiku.sh" "$base/"
[ -d "$base/entorno" ] || uv venv -q "$base/entorno"
VIRTUAL_ENV=$base/entorno uv pip install -q -r "$base/servicio/pyproject.toml"

if [ $propio = si ]; then
cat > "$unidades/lector-ollama.service" <<U
[Unit]
Description=Lector bilingüe: modelo local (Ollama)

[Service]
Environment=OLLAMA_HOST=127.0.0.1:11434
Environment=OLLAMA_MODELS=%h/.local/share/lector-bilingue/modelos
Environment=OLLAMA_NUM_PARALLEL=1
Environment=OLLAMA_NO_CLOUD=1
ExecStart=%h/.local/share/lector-bilingue/ollama/bin/ollama serve
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
U
fi
cat > "$unidades/lector-bilingue.service" <<U
[Unit]
Description=Lector bilingüe: servicio de traducción para Zotero
After=lector-ollama.service

[Service]
WorkingDirectory=%h/.local/share/lector-bilingue/servicio
EnvironmentFile=-%h/.config/lector-bilingue/entorno
ExecStart=%h/.local/share/lector-bilingue/entorno/bin/python servidor.py
Restart=on-failure
RestartSec=5
UMask=0077

[Install]
WantedBy=default.target
U
systemctl --user daemon-reload
servicios=(lector-bilingue)
[ $propio = si ] && servicios=(lector-ollama lector-bilingue)
systemctl --user enable -q "${servicios[@]}"
systemctl --user restart "${servicios[@]}"
echo "Listo. Falta instalar lector-bilingue.xpi desde Zotero (Herramientas → Complementos)."
