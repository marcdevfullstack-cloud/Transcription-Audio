# Transcription Audio

Outil de transcription audio **gratuit, illimité et 100 % local**, pour Mac et Windows.

Glissez un fichier audio dans la page et récupérez le texte. Tout se passe sur votre ordinateur : aucun abonnement, aucun compte, et vos fichiers ne sont jamais envoyés sur Internet.

Il repose sur [Whisper](https://github.com/openai/whisper), le modèle de reconnaissance vocale open source d'OpenAI, via [faster-whisper](https://github.com/SYSTRAN/faster-whisper).

## Fonctionnalités

- Interface web simple : glisser-déposer, texte affiché au fur et à mesure, barre de progression et temps restant estimé
- Formats audio et vidéo courants : mp3, m4a, wav, ogg, flac, mp4, mov…
- Trois niveaux de qualité : **Rapide**, **Équilibrée** (recommandé) et **Précise**
- Français par défaut ; autres langues disponibles, ou détection automatique
- Export en `.txt` (texte) ou en `.srt` (sous-titres avec minutage), ou copie en un clic
- Lancement d'un double-clic, sans terminal, et arrêt automatique quelques minutes après la fermeture de la page

## Installation

Prérequis : **Python 3.9 ou plus récent** et une connexion Internet pour la première installation.

### Mac

1. Téléchargez le dépôt (**Code → Download ZIP**) et décompressez-le.
2. Double-cliquez sur **`Lancer-Mac.command`**. Les dépendances s'installent dans le Terminal (quelques minutes, une seule fois).
3. Ensuite, double-cliquez simplement sur l'app **Transcription Audio**. La page s'ouvre directement dans le navigateur.

> Si macOS bloque l'ouverture : clic droit sur le fichier → **Ouvrir** → **Ouvrir**.

### Windows

1. Installez Python depuis [python.org](https://www.python.org/downloads/) en cochant **« Add python.exe to PATH »**.
2. Téléchargez le dépôt (**Code → Download ZIP**) et décompressez-le.
3. Double-cliquez sur **`Lancer-Windows.bat`**. Il installe l'outil et crée un raccourci **Transcription Audio** sur le bureau.
4. Ensuite, utilisez ce raccourci : la page s'ouvre sans fenêtre de console.

> Si Windows affiche « Windows a protégé votre ordinateur » : **Informations complémentaires** → **Exécuter quand même**.

## Qualité et vitesse

Chaque modèle est téléchargé la première fois qu'on l'utilise, puis l'outil fonctionne hors ligne.

| Qualité | Modèle Whisper | Téléchargement | Usage |
|---|---|---|---|
| Rapide | `base` | ≈ 150 Mo | audio très clair |
| Équilibrée | `small` | ≈ 500 Mo | recommandé |
| Précise | `medium` | ≈ 1,5 Go | meilleur résultat, plusieurs fois plus lent |

La transcription tourne sur le processeur, sans carte graphique. Sur un Mac Intel avec 8 Go de RAM, en mode Équilibrée, un extrait de 10 secondes a été transcrit en 6 secondes environ. Ce temps varie selon la machine et l'audio. Avec moins de 8 Go de RAM, évitez le mode Précise.

## Fonctionnement

L'icône lance un petit serveur local (Flask + waitress) sur `http://127.0.0.1:8765`, puis ouvre cette adresse dans le navigateur. Le serveur n'est accessible que depuis l'ordinateur lui-même. Quand la page est fermée depuis environ 3 minutes et qu'aucune transcription n'est en cours, il s'arrête tout seul.

```
├── server.py              serveur local et transcription (faster-whisper)
├── static/index.html      interface web
├── Transcription Audio.app   lanceur Mac sans terminal
├── Lancer-Mac.command     installation Mac (et lancement avec Terminal visible)
├── Lancer-Windows.bat     installation Windows et création du raccourci
├── outils/app-mac.applescript   source de l'app Mac
└── requirements.txt
```

## En cas de problème

- Le fichier **`journal.txt`**, créé dans le dossier de l'outil, contient les messages du serveur.
- **Mac** : `Lancer-Mac.command` lance l'outil avec le Terminal visible.
- **Windows** : dans le dossier de l'outil, lancez `Lancer-Windows.bat console` depuis l'invite de commandes.

Voir aussi [LISEZMOI.txt](LISEZMOI.txt) pour le mode d'emploi détaillé.
