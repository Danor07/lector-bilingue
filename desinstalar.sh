#!/usr/bin/env bash
# Detiene y quita los servicios. No borra traducciones, modelo ni clave.
set -euo pipefail
systemctl --user disable --now lector-bilingue
[ -f "$HOME/.config/systemd/user/lector-ollama.service" ] && systemctl --user disable --now lector-ollama
rm -f "$HOME/.config/systemd/user/"lector-{bilingue,ollama}.service
systemctl --user daemon-reload
echo "Servicios quitados. Los datos siguen en ~/.local/share/lector-bilingue y la clave en ~/.config/lector-bilingue."
