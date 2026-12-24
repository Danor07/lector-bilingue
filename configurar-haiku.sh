#!/usr/bin/env bash
# Opcional: activa Haiku (nube). Guarda tu clave de la API de Anthropic, legible solo por tu usuario, y reinicia el servicio.
set -euo pipefail
read -rsp "Pegá la clave (no se muestra) y Enter: " clave; echo
[[ $clave == sk-ant-* ]] || { echo "Eso no parece una clave de Anthropic (empieza con sk-ant-)."; exit 1; }
carpeta=$HOME/.config/lector-bilingue
mkdir -p "$carpeta" && chmod 700 "$carpeta"
(umask 077; printf 'LECTOR_HAIKU=1\nANTHROPIC_API_KEY=%s\n' "$clave" > "$carpeta/entorno")
systemctl --user restart lector-bilingue
echo "Guardada. En el panel de Zotero elegí «Haiku (nube)»."
