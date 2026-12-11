// Transcription Whisper dans le navigateur (Transformers.js), dans un Web Worker
// pour que la page reste fluide. L'audio ne quitte jamais l'appareil :
// seuls les fichiers du modèle sont téléchargés (une fois, puis mis en cache).
import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

env.allowLocalModels = false;

const SR = 16000;
const MODELS = {
  base: "onnx-community/whisper-base",
  small: "onnx-community/whisper-small",
  turbo: "onnx-community/whisper-large-v3-turbo",
};

// Phrases que Whisper « invente » sur les passages silencieux (connu en français).
const HALLUCINATIONS = /amara\.org|sous-titres? réalisés? (par|para)|sous-titrage (st'|société radio-canada)/i;

let asr = null;
let loadedKey = null;

const post = (msg) => self.postMessage(msg);

function dtypeFor(device, f16) {
  if (device === "webgpu") {
    return { encoder_model: f16 ? "fp16" : "fp32", decoder_model_merged: "q4" };
  }
  return { encoder_model: "q8", decoder_model_merged: "q8" };
}

async function createPipeline(model, device, f16) {
  return pipeline("automatic-speech-recognition", MODELS[model], {
    device,
    dtype: dtypeFor(device, f16),
    progress_callback: (p) => {
      if (p.status !== "progress_total") return;
      // La bibliothèque liste aussi des variantes qu'elle ne télécharge pas :
      // on ne compte que les fichiers réellement en cours de téléchargement.
      let loaded = 0, total = 0;
      for (const f of Object.values(p.files)) {
        if (f.loaded > 0) { loaded += f.loaded; total += f.total; }
      }
      post({ type: "download", loaded, total });
    },
  });
}

async function load({ model, device, f16 }) {
  const key = `${model}|${device}|${f16}`;
  if (asr && loadedKey === key) return post({ type: "ready", device });
  if (asr) {
    try { await asr.dispose(); } catch {}
    asr = null;
  }
  let used = device;
  try {
    asr = await createPipeline(model, device, f16);
  } catch (e) {
    if (device === "wasm") throw e;
    // WebGPU indisponible ou instable sur cet appareil : on repasse sur le processeur.
    post({ type: "fallback", reason: String(e && e.message || e) });
    used = "wasm";
    asr = await createPipeline(model, "wasm", false);
  }
  loadedKey = key;
  post({ type: "ready", device: used });
}

// Découpe en morceaux de 30 s max, en coupant sur le passage le plus silencieux
// entre 20 et 30 s pour ne pas trancher un mot.
function splitPoints(audio) {
  const MAX = 30 * SR, MIN = 20 * SR, FRAME = SR / 10;
  const out = [];
  let s = 0;
  while (audio.length - s > MAX) {
    let best = s + MAX, bestE = Infinity;
    for (let f = s + MIN; f + FRAME <= s + MAX; f += FRAME) {
      let e = 0;
      for (let k = f; k < f + FRAME; k++) e += audio[k] * audio[k];
      if (e < bestE) { bestE = e; best = f + FRAME / 2; }
    }
    out.push([s, best]);
    s = best;
  }
  out.push([s, audio.length]);
  return out;
}

function peak(a) {
  let m = 0;
  for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > m) m = v; }
  return m;
}

async function transcribe({ audio, language }) {
  const total = audio.length / SR;
  const bounds = splitPoints(audio);
  for (const [a, b] of bounds) {
    const chunk = audio.subarray(a, b);
    const off = a / SR, dur = (b - a) / SR;
    let segments = [];
    if (peak(chunk) >= 0.01) { // morceau silencieux : rien à transcrire
      const opts = { return_timestamps: true, task: "transcribe" };
      if (language) opts.language = language;
      const out = await asr(chunk, opts);
      const parts = out.chunks && out.chunks.length
        ? out.chunks
        : [{ timestamp: [0, dur], text: out.text || "" }];
      segments = parts
        .map((c) => {
          const st = Math.min(c.timestamp[0] ?? 0, dur);
          const en = Math.min(c.timestamp[1] ?? dur, dur);
          return { start: off + st, end: off + Math.max(en, st), text: (c.text || "").trim() };
        })
        .filter((s) => s.text && !HALLUCINATIONS.test(s.text));
    }
    post({ type: "segments", segments, done: b / SR, total });
  }
  post({ type: "complete" });
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "load") await load(data);
    else if (data.type === "transcribe") await transcribe(data);
  } catch (e) {
    post({ type: "error", message: String(e && e.message || e) });
  }
};
