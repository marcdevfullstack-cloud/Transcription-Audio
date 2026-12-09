#!/bin/bash
# Double-cliquez sur ce fichier pour lancer l'outil de transcription (Mac).
cd "$(dirname "$0")" || exit 1
VENV=".venv-mac"

if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 est introuvable. Installez-le depuis https://www.python.org/downloads/"
  read -r -p "Appuyez sur Entrée pour fermer."
  exit 1
fi

if [ ! -f "$VENV/.installe" ]; then
  echo "Première installation : quelques minutes, une seule fois..."
  rm -rf "$VENV"
  python3 -m venv "$VENV" \
    && "$VENV/bin/python" -m pip install --upgrade pip \
    && "$VENV/bin/python" -m pip install -r requirements.txt \
    && touch "$VENV/.installe"
  if [ ! -f "$VENV/.installe" ]; then
    echo ""
    echo "L'installation a échoué (voir les messages ci-dessus)."
    echo "Vérifiez la connexion Internet puis relancez."
    read -r -p "Appuyez sur Entrée pour fermer."
    exit 1
  fi
fi

"$VENV/bin/python" server.py
