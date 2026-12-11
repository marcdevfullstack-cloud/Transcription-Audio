"""NovaTranscription (Afrik Novatech) : transcription audio locale et gratuite (Whisper via faster-whisper).

Lance un petit serveur sur http://127.0.0.1:8765 et ouvre le navigateur.
Tout reste sur l'ordinateur : aucun fichier n'est envoyé sur Internet
(seul le modèle est téléchargé une fois, au premier usage).
"""

import io
import logging
import os
import warnings
import shutil
import socket
import sys
import tempfile
import threading
import time
import uuid
import webbrowser

from flask import Flask, jsonify, request, send_file, send_from_directory

# Messages techniques inutiles pour l'utilisateur (téléchargement anonyme du modèle).
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
warnings.filterwarnings("ignore", message=".*unauthenticated requests.*")
logging.getLogger("huggingface_hub").setLevel(logging.ERROR)

BASE = os.path.dirname(os.path.abspath(__file__))
MODELS_DIR = os.path.join(BASE, "modeles")
STATIC_DIR = os.path.join(BASE, "static")
HOST = "127.0.0.1"
PORT = int(os.environ.get("PORT", "8765"))

ALLOWED_MODELS = {"base", "small", "medium"}

# Mode arrière-plan (lancé par l'icône) : pas de fenêtre, journal dans un fichier,
# et arrêt automatique quand la page est fermée depuis un moment.
BACKGROUND = "--arriere-plan" in sys.argv
IDLE_SECONDS = int(os.environ.get("TRANSCRIPTION_IDLE", "180"))
LOG_FILE = os.path.join(BASE, "journal.txt")
last_seen = time.time()

app = Flask(__name__, static_folder=None)


@app.before_request
def _touch():
    global last_seen
    last_seen = time.time()


@app.get("/api/ping")
def ping():
    return jsonify(ok=True)


def busy():
    return any(
        j["status"] in ("attente", "chargement", "transcription") for j in jobs.values()
    )


def watchdog():
    while True:
        time.sleep(10)
        if not busy() and time.time() - last_seen > IDLE_SECONDS:
            print("Page fermée depuis un moment : arrêt automatique.", flush=True)
            os._exit(0)

jobs = {}
_model = {"name": None, "obj": None}
model_lock = threading.Lock()
work_lock = threading.Lock()  # une transcription à la fois (économise la RAM)


def get_model(name):
    with model_lock:
        if _model["name"] != name:
            # Libère l'ancien modèle avant d'en charger un autre.
            _model["obj"] = None
            _model["name"] = None
            from faster_whisper import WhisperModel

            _model["obj"] = WhisperModel(
                name,
                device="cpu",
                compute_type="int8",
                download_root=MODELS_DIR,
                cpu_threads=os.cpu_count() or 4,
            )
            _model["name"] = name
        return _model["obj"]


def model_is_downloaded(name):
    if not os.path.isdir(MODELS_DIR):
        return False
    return any(name in d and "whisper" in d for d in os.listdir(MODELS_DIR))


def run_job(job_id, path, model_name, language):
    job = jobs[job_id]
    try:
        with work_lock:
            if job["cancel"]:
                job["status"] = "annule"
                return
            job["status"] = "chargement"
            job["downloading"] = not model_is_downloaded(model_name)
            model = get_model(model_name)
            job["status"] = "transcription"
            job["started"] = time.time()
            segments, info = model.transcribe(
                path,
                language=language or None,
                beam_size=5,
                vad_filter=True,
            )
            job["duration"] = info.duration
            job["language"] = info.language
            for s in segments:
                if job["cancel"]:
                    job["status"] = "annule"
                    return
                job["segments"].append(
                    {"start": s.start, "end": s.end, "text": s.text.strip()}
                )
                if info.duration:
                    job["progress"] = min(s.end / info.duration, 1.0)
            job["progress"] = 1.0
            job["status"] = "termine"
    except Exception as e:  # noqa: BLE001
        job["status"] = "erreur"
        job["error"] = str(e)
    finally:
        job["finished"] = time.time()
        shutil.rmtree(os.path.dirname(path), ignore_errors=True)


# ---------- Formats de sortie ----------


def fmt_srt_time(t):
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def to_txt(segments):
    paragraphs, current, last_end = [], [], None
    for s in segments:
        if current and last_end is not None and s["start"] - last_end > 1.5:
            paragraphs.append(" ".join(current))
            current = []
        current.append(s["text"])
        last_end = s["end"]
    if current:
        paragraphs.append(" ".join(current))
    return "\n\n".join(paragraphs) + "\n"


def to_srt(segments):
    out = []
    for i, s in enumerate(segments, 1):
        out.append(
            f"{i}\n{fmt_srt_time(s['start'])} --> {fmt_srt_time(s['end'])}\n{s['text']}\n"
        )
    return "\n".join(out)


# ---------- Routes ----------


@app.get("/")
def index():
    return send_from_directory(STATIC_DIR, "index.html")


@app.get("/static/<path:name>")
def static_file(name):
    return send_from_directory(STATIC_DIR, name)


@app.post("/api/transcribe")
def transcribe():
    f = request.files.get("file")
    if not f or not f.filename:
        return jsonify(error="Aucun fichier reçu."), 400
    model_name = request.form.get("model", "small")
    if model_name not in ALLOWED_MODELS:
        return jsonify(error="Modèle inconnu."), 400
    language = request.form.get("language", "fr").strip()
    if language == "auto":
        language = ""

    tmpdir = tempfile.mkdtemp(prefix="transcription_")
    ext = os.path.splitext(f.filename)[1][:10]
    path = os.path.join(tmpdir, "audio" + ext)
    f.save(path)

    job_id = uuid.uuid4().hex
    jobs[job_id] = {
        "status": "attente",
        "progress": 0.0,
        "segments": [],
        "duration": None,
        "language": None,
        "error": None,
        "cancel": False,
        "downloading": False,
        "filename": os.path.splitext(f.filename)[0] or "transcription",
        "model": model_name,
        "started": None,
        "finished": None,
    }
    threading.Thread(
        target=run_job, args=(job_id, path, model_name, language), daemon=True
    ).start()
    return jsonify(id=job_id)


@app.get("/api/status/<job_id>")
def status(job_id):
    job = jobs.get(job_id)
    if not job:
        return jsonify(error="Transcription introuvable."), 404
    since = request.args.get("since", default=0, type=int)
    elapsed = None
    if job["started"]:
        elapsed = (job["finished"] or time.time()) - job["started"]
    return jsonify(
        status=job["status"],
        progress=job["progress"],
        duration=job["duration"],
        language=job["language"],
        error=job["error"],
        downloading=job["downloading"],
        elapsed=elapsed,
        total=len(job["segments"]),
        segments=job["segments"][since:],
    )


@app.post("/api/cancel/<job_id>")
def cancel(job_id):
    job = jobs.get(job_id)
    if job:
        job["cancel"] = True
    return jsonify(ok=True)


@app.get("/api/download/<job_id>/<fmt>")
def download(job_id, fmt):
    job = jobs.get(job_id)
    if not job or fmt not in ("txt", "srt"):
        return jsonify(error="Introuvable."), 404
    content = to_txt(job["segments"]) if fmt == "txt" else to_srt(job["segments"])
    return send_file(
        io.BytesIO(content.encode("utf-8")),
        mimetype="text/plain; charset=utf-8",
        as_attachment=True,
        download_name=f"{job['filename']}.{fmt}",
    )


# ---------- Démarrage ----------


def port_in_use(host, port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex((host, port)) == 0


def main():
    url = f"http://{HOST}:{PORT}"
    if port_in_use(HOST, PORT):
        print(f"L'outil tourne déjà : ouverture de {url}")
        webbrowser.open(url)
        return
    if BACKGROUND:
        # Pas de console (pythonw sous Windows, app sur Mac) : tout va dans journal.txt.
        log = open(LOG_FILE, "w", encoding="utf-8", buffering=1)
        sys.stdout = sys.stderr = log
        logging.basicConfig(stream=log, level=logging.WARNING)
    print("=" * 60)
    print("  NovaTranscription (Afrik Novatech) — ouvert dans votre navigateur")
    print(f"  Adresse : {url}")
    if BACKGROUND:
        print("  Mode arrière-plan : arrêt automatique après fermeture de la page.")
        threading.Thread(target=watchdog, daemon=True).start()
    else:
        print("  Laissez cette fenêtre ouverte pendant l'utilisation.")
        print("  Pour arrêter : fermez cette fenêtre (ou Ctrl+C).")
    print("=" * 60)
    if not os.environ.get("TRANSCRIPTION_NO_BROWSER"):
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    from waitress import serve

    serve(app, host=HOST, port=PORT, threads=8, max_request_body_size=4 * 1024**3)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
