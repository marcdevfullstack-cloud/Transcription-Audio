# NovaTranscription — Transcription Audio

*Une solution Afrik Novatech — Solutions numériques.*

Outil de transcription audio **gratuit, illimité et 100 % local**, sur téléphone (Android, iPhone) et sur ordinateur (Mac, Windows).

Choisissez un fichier audio ou enregistrez-vous, et récupérez le texte. Aucun abonnement, aucun compte, et votre audio n'est jamais envoyé sur Internet.

Il repose sur [Whisper](https://github.com/openai/whisper), le modèle de reconnaissance vocale open source d'OpenAI.

Deux versions au choix :

| | Version web (NovaTranscription) | Version ordinateur |
|---|---|---|
| Appareils | téléphone, tablette, ordinateur | Mac, Windows |
| Installation | aucune : une page à ouvrir | Python + un lanceur |
| Où tourne Whisper | dans le navigateur | sur l'ordinateur ([faster-whisper](https://github.com/SYSTRAN/faster-whisper)) |
| Vitesse | selon l'appareil | la plus rapide |

## Version web : NovaTranscription (téléphone et ordinateur)

**→ [marcdevfullstack-cloud.github.io/Transcription-Audio](https://marcdevfullstack-cloud.github.io/Transcription-Audio/)**

NovaTranscription est une solution **Afrik Novatech** — Solutions numériques.

- Fonctionne dans un navigateur récent : Chrome, Safari, Edge ou Firefox
- Choix d'un fichier audio ou vidéo, ou **enregistrement direct au micro**
- Le modèle Whisper est téléchargé une seule fois, puis gardé par le navigateur. Rapide : ≈ 80 Mo, Équilibrée : ≈ 250 Mo, Précise (ordinateur avec bonne carte graphique) : ≈ 1,6 Go
- Utilise la carte graphique (WebGPU) quand elle est efficace, sinon tous les cœurs du processeur (WebAssembly)
- Peut être ajoutée à l'écran d'accueil comme une app

Pendant la transcription, gardez la page ouverte et l'écran allumé.

Le code se trouve dans [`docs/`](docs/), publié avec GitHub Pages. Il utilise [Transformers.js](https://github.com/huggingface/transformers.js).

## Version ordinateur

La suite de ce document concerne la version ordinateur.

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
3. Ensuite, double-cliquez simplement sur l'app **NovaTranscription**. La page s'ouvre directement dans le navigateur.

> Si macOS bloque l'ouverture (« développeur non identifié ») : **Réglages Système → Confidentialité et sécurité → Ouvrir quand même**.

### Windows

1. Installez Python depuis [python.org](https://www.python.org/downloads/) en cochant **« Add python.exe to PATH »**.
2. Téléchargez le dépôt (**Code → Download ZIP**) et décompressez-le.
3. Double-cliquez sur **`Lancer-Windows.bat`**. Il installe l'outil et crée un raccourci **NovaTranscription** sur le bureau.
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
├── NovaTranscription.app  lanceur Mac sans terminal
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

## Espace de suivi (Afrik Novatech)

Le dossier [`suivi/`](suivi/) contient l'espace de suivi privé de NovaTranscription : une petite API et un tableau de bord protégé par mot de passe, hébergés sur Cloudflare Workers avec une base D1.

Tableau de bord : https://novatranscription-suivi.marcdevfullstack.workers.dev/tableau (mot de passe requis).

- **Ce qui est compté :** visites, visiteurs uniques, installations, ouvertures en mode app, fenêtre d'installation (affichée, acceptée, refusée) et transcriptions (qualité, durée arrondie).
- **Pour chaque événement :** le type d'appareil, le navigateur et le pays.
- **Ce qui n'est jamais collecté :** aucun identifiant, aucun cookie, aucune adresse IP conservée, jamais d'audio ni de texte. Le réglage « Do Not Track » du navigateur est respecté.

Sur iPhone, iOS ne signale pas l'installation elle-même : elle est comptée à la première ouverture de l'app installée.
