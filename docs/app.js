// Interface de la version web : choix / enregistrement de l'audio, décodage,
// pilotage du worker Whisper, affichage et export du texte.
const $ = (id) => document.getElementById(id);
const SR = 16000;

// ---------- Capacités de l'appareil ----------

const ua = navigator.userAgent;
const isMobile = /Android|iPhone|iPad|iPod/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
let device = "wasm", f16 = false;

// ?moteur=wasm force le processeur (utile pour comparer ou si la carte graphique pose problème).
const forceWasm = new URLSearchParams(location.search).get("moteur") === "wasm";

async function detectGPU() {
  if (forceWasm || isMobile || !navigator.gpu) return;
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return;
    const info = adapter.info || {};
    // Puces graphiques Intel intégrées anciennes ou GPU simulé : le processeur est plus rapide
    // (mesuré sur une puce Intel gen-11 : 2 fois plus lent en WebGPU qu'en WebAssembly).
    if (info.isFallbackAdapter) return;
    if (info.vendor === "intel" && /^gen-/.test(info.architecture || "")) return;
    device = "webgpu";
    f16 = adapter.features.has("shader-f16");
  } catch {}
}

// Tailles de téléchargement approximatives (Mo), selon le moteur utilisé.
function sizeOf(model) {
  const t = {
    base: { wasm: 77, gpu16: 165, gpu32: 206 },
    small: { wasm: 249, gpu16: 410, gpu32: 586 },
    turbo: { gpu16: 1608 },
  }[model];
  return device === "webgpu" ? (f16 ? t.gpu16 : t.gpu32) : t.wasm;
}
const fmtSize = (mb) => (mb >= 1000 ? (mb / 1000).toFixed(1).replace(".", ",") + " Go" : mb + " Mo");

async function cachedModels() {
  const found = new Set();
  try {
    const cache = await caches.open("transformers-cache");
    const urls = (await cache.keys()).map((r) => r.url);
    // Le fichier dépend du moteur : variante q4 pour la carte graphique, q8 pour le processeur.
    const decoder = device === "webgpu" ? "decoder_model_merged_q4.onnx" : "decoder_model_merged_quantized.onnx";
    for (const [k, id] of [["base", "whisper-base/"], ["small", "whisper-small/"], ["turbo", "whisper-large-v3-turbo/"]]) {
      if (urls.some((u) => u.includes(id) && u.endsWith(decoder))) found.add(k);
    }
  } catch {}
  return found;
}

async function buildModelList() {
  const cached = await cachedModels();
  const list = [
    ["base", "Rapide"],
    ["small", "Équilibrée"],
  ];
  if (device === "webgpu" && f16) list.push(["turbo", "Précise"]);
  const sel = $("model");
  sel.textContent = "";
  for (const [v, name] of list) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = `${name} — ${cached.has(v) ? "déjà téléchargé" : fmtSize(sizeOf(v))}`;
    sel.append(o);
  }
  const saved = localStorage.getItem("trw_model");
  sel.value = saved && list.some(([v]) => v === saved) ? saved : (isMobile ? "base" : "small");
  showHint();
}
const hints = {
  base: "Le plus rapide. Conseillé sur téléphone et pour les longs enregistrements.",
  small: "Plus précis, mais plus lent. Sur téléphone : appareil récent conseillé.",
  turbo: "Le plus précis (grand modèle). Ordinateur avec bonne carte graphique uniquement.",
};
function showHint() { $("modelHint").textContent = hints[$("model").value] || ""; }
$("model").addEventListener("change", () => { localStorage.setItem("trw_model", $("model").value); showHint(); });

const savedLang = localStorage.getItem("trw_lang");
if (savedLang !== null && [...$("language").options].some((o) => o.value === savedLang)) $("language").value = savedLang;
$("language").addEventListener("change", () => localStorage.setItem("trw_lang", $("language").value));

// ---------- Choix du fichier ----------

let file = null;

function pick(f) {
  if (!f) return;
  file = f;
  const info = $("fileInfo");
  info.textContent = `${f.name} (${(f.size / 1048576).toFixed(1).replace(".", ",")} Mo)`;
  if (f.fromRecording) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    a.textContent = "Garder l'enregistrement";
    info.append(a);
  }
  $("go").disabled = false;
}

$("drop").addEventListener("click", () => $("fileInput").click());
$("fileInput").addEventListener("change", (e) => pick(e.target.files[0]));
for (const ev of ["dragenter", "dragover"]) $("drop").addEventListener(ev, (e) => { e.preventDefault(); $("drop").classList.add("over"); });
for (const ev of ["dragleave", "drop"]) $("drop").addEventListener(ev, (e) => { e.preventDefault(); $("drop").classList.remove("over"); });
$("drop").addEventListener("drop", (e) => pick(e.dataTransfer.files[0]));
if (isMobile) $("dropHint").textContent = "Fichiers, mémos vocaux, vidéos…";

// ---------- Enregistrement au micro ----------

let recorder = null, recStart = 0, recTimer = null;

$("rec").addEventListener("click", async () => {
  if (recorder) return recorder.stop();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    $("recHint").textContent = "Accès au micro refusé ou indisponible.";
    return;
  }
  const chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    clearInterval(recTimer);
    const type = recorder.mimeType || "audio/webm";
    const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}h${String(d.getMinutes()).padStart(2, "0")}`;
    const f = new File(chunks, `enregistrement_${stamp}.${ext}`, { type });
    f.fromRecording = true;
    recorder = null;
    $("rec").classList.remove("recording");
    $("recTitle").textContent = "Enregistrer avec le micro";
    $("recHint").textContent = "Parlez, puis appuyez pour arrêter";
    pick(f);
  };
  recorder.start(1000);
  recStart = Date.now();
  $("rec").classList.add("recording");
  $("recTitle").innerHTML = '<span class="dot"></span>Enregistrement… 0:00';
  $("recHint").textContent = "Appuyez pour arrêter";
  recTimer = setInterval(() => {
    $("recTitle").innerHTML = '<span class="dot"></span>Enregistrement… ' + fmt((Date.now() - recStart) / 1000);
  }, 500);
});

// ---------- Décodage audio (16 kHz mono) ----------

async function decode(f) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx({ sampleRate: SR });
  try {
    const ab = await ctx.decodeAudioData(await f.arrayBuffer());
    const n = ab.length, ch = ab.numberOfChannels;
    const mono = new Float32Array(n);
    for (let c = 0; c < ch; c++) {
      const d = ab.getChannelData(c);
      for (let i = 0; i < n; i++) mono[i] += d[i] / ch;
    }
    return mono;
  } finally {
    ctx.close();
  }
}

// ---------- Worker ----------

let worker = null, workerReady = null;

function newWorker() {
  if (worker) worker.terminate();
  worker = new Worker("worker.js", { type: "module" });
  workerReady = null;
  worker.onmessage = onWorker;
  worker.onerror = (e) => fail("Erreur du moteur de transcription : " + (e.message || "inconnue"));
}

let segments = [], total = 0, t0 = 0, running = false, wakeLock = null;

function onWorker({ data }) {
  if (!running) return;
  switch (data.type) {
    case "download": {
      if (modelCached) break; // lecture depuis le cache : rapide, pas de compteur
      const p = data.total ? data.loaded / data.total : 0;
      setBar(p);
      setStatus("Téléchargement du modèle (une seule fois)…");
      $("timing").textContent = `${fmtSize(Math.round(data.loaded / 1e6))} / ${fmtSize(Math.round(data.total / 1e6))}`;
      break;
    }
    case "fallback":
      device = "wasm";
      break;
    case "ready":
      workerReady = data.device;
      startTranscription();
      break;
    case "segments": {
      segments.push(...data.segments);
      render();
      const p = data.done / data.total;
      setBar(p);
      const el = (performance.now() - t0) / 1000;
      $("timing").textContent = `Audio : ${fmt(data.total)} · écoulé : ${fmt(el)}`;
      if (p > 0 && p < 1) $("eta").textContent = "Reste environ " + fmt(el * (1 - p) / p);
      break;
    }
    case "complete": {
      const el = (performance.now() - t0) / 1000;
      setBar(1);
      $("eta").textContent = "";
      $("timing").textContent = `Audio : ${fmt(total)} · transcrit en ${fmt(el)}`;
      finish(segments.length ? "Terminé" : "Terminé — aucune parole détectée", "ok");
      break;
    }
    case "error":
      fail("Erreur : " + data.message);
      break;
  }
}

let audio = null, modelCached = false;

$("go").addEventListener("click", async () => {
  if (!file) return;
  running = true;
  segments = [];
  $("setup").classList.add("hidden");
  $("progress").classList.remove("hidden");
  $("result").classList.remove("hidden");
  $("actions").classList.add("hidden");
  $("cancel").disabled = false;
  $("cancelRow").classList.remove("hidden");
  $("keepOpen").classList.remove("hidden");
  $("text").textContent = "";
  $("pct").textContent = $("timing").textContent = $("eta").textContent = "";
  setBar(null);
  keepAwake(true);

  setStatus("Lecture du fichier audio…");
  try {
    audio = await decode(file);
  } catch (e) {
    return fail("Ce fichier audio n'a pas pu être lu par le navigateur. Essayez un autre format (mp3, m4a, wav).");
  }
  total = audio.length / SR;
  if (!running) return;

  modelCached = (await cachedModels()).has($("model").value);
  setStatus("Chargement du modèle…");
  setBar(null);
  if (!worker) newWorker();
  worker.postMessage({ type: "load", model: $("model").value, device, f16 });
});

function startTranscription() {
  setStatus("Transcription en cours…");
  setBar(0);
  $("timing").textContent = `Audio : ${fmt(total)}`;
  $("eta").textContent = "";
  t0 = performance.now();
  const data = audio;
  audio = null;
  worker.postMessage({ type: "transcribe", audio: data, language: $("language").value }, [data.buffer]);
}

$("cancel").addEventListener("click", () => {
  // Arrête net le calcul ; le modèle reste en cache, le prochain chargement est rapide.
  newWorker();
  finish("Annulé", "");
});

// ---------- Affichage ----------

function fmt(t) {
  t = Math.max(0, Math.round(t));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
}

function setStatus(text, cls) {
  $("statusText").textContent = text;
  $("statusText").className = cls || "";
}

function setBar(p) {
  const bar = $("bar");
  if (p === null) { bar.classList.add("indet"); $("pct").textContent = ""; return; }
  bar.classList.remove("indet");
  bar.firstElementChild.style.width = (p * 100).toFixed(1) + "%";
  $("pct").textContent = Math.floor(p * 100) + " %";
}

function plainText() {
  let out = "", last = null;
  for (const s of segments) {
    if (out) out += last !== null && s.start - last > 1.5 ? "\n\n" : " ";
    out += s.text;
    last = s.end;
  }
  return out;
}

function render() {
  const box = $("text");
  box.textContent = "";
  if ($("showTs").checked) {
    for (const s of segments) {
      const p = document.createElement("p");
      p.className = "seg";
      const ts = document.createElement("span");
      ts.className = "ts";
      ts.textContent = fmt(s.start);
      p.append(ts, document.createTextNode(s.text));
      box.append(p);
    }
  } else {
    box.textContent = plainText();
  }
  box.scrollTop = box.scrollHeight;
}
$("showTs").addEventListener("change", render);

function finish(msg, cls) {
  running = false;
  keepAwake(false);
  setStatus(msg, cls);
  $("bar").classList.remove("indet");
  $("cancel").disabled = true;
  $("cancelRow").classList.add("hidden");
  $("keepOpen").classList.add("hidden");
  $("actions").classList.remove("hidden");
  for (const id of ["copy", "dlTxt", "dlSrt", "share"]) $(id).disabled = segments.length === 0;
  render();
  buildModelList();
}

function fail(msg) {
  if (!running && !$("progress").classList.contains("hidden")) return;
  finish(msg, "err");
}

// ---------- Écran allumé pendant le travail (téléphones) ----------

async function keepAwake(on) {
  try {
    if (on && "wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}
document.addEventListener("visibilitychange", () => {
  if (running && document.visibilityState === "visible") keepAwake(true);
});

// ---------- Exports ----------

function srtTime(t) {
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
}
function toSrt() {
  return segments.map((s, i) => `${i + 1}\n${srtTime(s.start)} --> ${srtTime(s.end)}\n${s.text}\n`).join("\n");
}
function baseName() {
  return (file && file.name.replace(/\.[^.]+$/, "")) || "transcription";
}
function download(content, ext) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  a.download = `${baseName()}.${ext}`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
$("dlTxt").addEventListener("click", () => download(plainText() + "\n", "txt"));
$("dlSrt").addEventListener("click", () => download(toSrt(), "srt"));

$("copy").addEventListener("click", async () => {
  const txt = plainText();
  try { await navigator.clipboard.writeText(txt); }
  catch {
    const t = document.createElement("textarea");
    t.value = txt; document.body.append(t); t.select(); document.execCommand("copy"); t.remove();
  }
  $("copied").classList.remove("hidden");
  setTimeout(() => $("copied").classList.add("hidden"), 1500);
});

if (navigator.share) {
  $("share").classList.remove("hidden");
  $("share").addEventListener("click", () => navigator.share({ title: baseName(), text: plainText() }).catch(() => {}));
}

$("again").addEventListener("click", () => {
  segments = []; file = null; audio = null;
  $("fileInput").value = "";
  $("fileInfo").textContent = "";
  $("go").disabled = true;
  $("progress").classList.add("hidden");
  $("result").classList.add("hidden");
  $("setup").classList.remove("hidden");
});

// ---------- Démarrage ----------

// Active l'isolation (multi-cœurs) via le service worker sw.js : au tout premier
// passage, la page se recharge une fois pour être servie avec les bons en-têtes.
async function enableIsolation() {
  if (window.crossOriginIsolated || !("serviceWorker" in navigator) || !window.isSecureContext) return false;
  // Page déjà servie par le service worker mais pas isolée : le navigateur ne le
  // permet pas (on reste sur un seul cœur, sans recharger).
  const wasControlled = !!navigator.serviceWorker.controller;
  try {
    await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    if (!wasControlled && !sessionStorage.getItem("trw_coi_reload")) {
      sessionStorage.setItem("trw_coi_reload", "1"); // une seule fois : jamais de boucle
      location.reload();
      return true;
    }
  } catch {}
  return false;
}

(async () => {
  if (await enableIsolation()) return;
  if (!("Worker" in window) || !(window.AudioContext || window.webkitAudioContext) || !("WebAssembly" in window)) {
    $("unsupported").textContent = "Ce navigateur est trop ancien pour transcrire. Essayez une version récente de Chrome, Safari, Edge ou Firefox.";
    $("unsupported").classList.remove("hidden");
    $("setup").classList.add("hidden");
    return;
  }
  if (!window.MediaRecorder || !navigator.mediaDevices) $("rec").classList.add("hidden");
  await detectGPU();
  await buildModelList();
})();
