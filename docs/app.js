// Interface de la version web : enregistrement / choix de l'audio, décodage,
// pilotage du worker Whisper, affichage, exports et proposition d'installation.
const $ = (id) => document.getElementById(id);
const SR = 16000;

// ---------- Capacités de l'appareil ----------

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
const isAndroid = /Android/i.test(ua);
const isMobile = isIOS || isAndroid;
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

// ---------- Qualité (sélecteur segmenté) ----------

let model = "base";
const hints = {
  base: "Le plus rapide. Idéal sur téléphone et pour les longs enregistrements.",
  small: "Plus précis, mais plus lent. Sur téléphone : appareil récent conseillé.",
  turbo: "Le plus précis. Ordinateur avec une bonne carte graphique uniquement.",
};

async function buildModelList() {
  const cached = await cachedModels();
  const list = [["base", "Rapide"], ["small", "Équilibrée"]];
  if (device === "webgpu" && f16) list.push(["turbo", "Précise"]);
  const saved = localStorage.getItem("trw_model");
  if (!list.some(([v]) => v === model)) model = "base";
  if (!buildModelList.done) model = saved && list.some(([v]) => v === saved) ? saved : (isMobile ? "base" : "small");
  buildModelList.done = true;

  const box = $("quality");
  box.style.setProperty("--n", list.length);
  box.textContent = "";
  for (const [v, name] of list) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "seg-btn";
    b.dataset.value = v;
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(v === model));
    const s = document.createElement("strong"); s.textContent = name;
    const m = document.createElement("small"); m.textContent = cached.has(v) ? "✓ prêt" : fmtSize(sizeOf(v));
    b.append(s, m);
    b.addEventListener("click", () => selectModel(v));
    box.append(b);
  }
  $("modelHint").textContent = hints[model];
}

function selectModel(v) {
  model = v;
  localStorage.setItem("trw_model", v);
  for (const b of $("quality").children) b.setAttribute("aria-checked", String(b.dataset.value === v));
  $("modelHint").textContent = hints[v];
}

const savedLang = localStorage.getItem("trw_lang");
if (savedLang !== null && [...$("language").options].some((o) => o.value === savedLang)) $("language").value = savedLang;
$("language").addEventListener("change", () => localStorage.setItem("trw_lang", $("language").value));

// ---------- Choix du fichier ----------

let file = null;

function pick(f) {
  if (!f) return;
  file = f;
  $("fileName").textContent = f.name;
  $("fileMeta").textContent = (f.size / 1048576).toFixed(1).replace(".", ",") + " Mo";
  const keep = $("keepRec");
  if (f.fromRecording) {
    keep.href = URL.createObjectURL(f);
    keep.download = f.name;
    keep.classList.remove("hidden");
  } else {
    keep.classList.add("hidden");
  }
  $("fileChip").classList.remove("hidden");
  $("go").disabled = false;
}

function clearFile() {
  file = null;
  $("fileInput").value = "";
  $("fileChip").classList.add("hidden");
  $("go").disabled = true;
}

$("drop").addEventListener("click", () => $("fileInput").click());
$("fileInput").addEventListener("change", (e) => pick(e.target.files[0]));
$("clearFile").addEventListener("click", clearFile);
for (const ev of ["dragenter", "dragover"]) $("drop").addEventListener(ev, (e) => { e.preventDefault(); $("drop").classList.add("over"); });
for (const ev of ["dragleave", "drop"]) $("drop").addEventListener(ev, (e) => { e.preventDefault(); $("drop").classList.remove("over"); });
$("drop").addEventListener("drop", (e) => pick(e.dataTransfer.files[0]));
if (isMobile) $("dropHint").textContent = "Fichiers, mémos vocaux, vidéos…";
else {
  document.querySelector("#recIdle .rec-label").textContent = "Cliquez pour enregistrer";
  document.querySelector("#recLive .rec-sub").textContent = "Cliquez sur le bouton pour arrêter";
}

// ---------- Enregistrement au micro (avec visualisation du niveau) ----------

let recorder = null, recStart = 0, recTimer = null, recCtx = null, raf = null, levels = [];

function drawWave(analyser) {
  const canvas = $("wave");
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== w * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
  const ctx = canvas.getContext("2d");
  const buf = new Float32Array(analyser.fftSize);
  const bars = Math.max(24, Math.floor(w / 6));
  const grad = ctx.createLinearGradient(0, 0, w * dpr, 0);
  grad.addColorStop(0, "#3b7bff");
  grad.addColorStop(1, "#ffb627");
  const step = () => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    levels.push(Math.min(1, Math.sqrt(sum / buf.length) * 6));
    if (levels.length > bars) levels.shift();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = grad;
    const bw = (w * dpr) / bars;
    for (let i = 0; i < levels.length; i++) {
      const v = Math.max(0.04, levels[i]);
      const bh = v * h * dpr * 0.9;
      const x = (bars - levels.length + i) * bw;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x + bw * 0.2, (h * dpr - bh) / 2, bw * 0.6, bh, bw * 0.3) : ctx.rect(x + bw * 0.2, (h * dpr - bh) / 2, bw * 0.6, bh);
      ctx.fill();
    }
    raf = requestAnimationFrame(step);
  };
  step();
}

$("rec").addEventListener("click", async () => {
  if (recorder) return recorder.stop();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    toast("Accès au micro refusé ou indisponible");
    return;
  }
  const chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    clearInterval(recTimer);
    cancelAnimationFrame(raf);
    if (recCtx) { recCtx.close(); recCtx = null; }
    const type = recorder.mimeType || "audio/webm";
    const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, "0");
    const f = new File(chunks, `enregistrement_${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}h${p2(d.getMinutes())}.${ext}`, { type });
    f.fromRecording = true;
    recorder = null;
    setRecUI(false);
    pick(f);
  };
  recorder.start(1000);
  recStart = Date.now();
  levels = [];
  setRecUI(true);
  $("recTime").textContent = "0:00";
  recTimer = setInterval(() => { $("recTime").textContent = fmt((Date.now() - recStart) / 1000); }, 250);
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    recCtx = new Ctx();
    const an = recCtx.createAnalyser();
    an.fftSize = 1024;
    recCtx.createMediaStreamSource(stream).connect(an);
    drawWave(an);
  } catch {}
});

function setRecUI(on) {
  $("rec").classList.toggle("recording", on);
  $("rec").setAttribute("aria-label", on ? "Arrêter l'enregistrement" : "Démarrer l'enregistrement");
  $("recIcon").innerHTML = `<use href="#i-${on ? "stop" : "mic"}"/>`;
  $("recIcon").style.color = "#fff";
  $("recIdle").classList.toggle("hidden", on);
  $("recLive").classList.toggle("hidden", !on);
}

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

// ---------- Vues ----------

function show(view) {
  for (const v of ["viewHome", "viewWork", "viewResult"]) $(v).classList.toggle("hidden", v !== view);
  $("faq").classList.toggle("hidden", view !== "viewHome");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

const RING = 326.73;
function setRing(p) {
  const wrap = $("ringWrap");
  if (p === null) {
    wrap.classList.add("indet");
    $("ringBar").style.strokeDashoffset = RING * 0.75;
    $("pct").textContent = "…";
    return;
  }
  wrap.classList.remove("indet");
  $("ringBar").style.strokeDashoffset = RING * (1 - p);
  $("pct").textContent = Math.floor(p * 100) + "%";
}

const STEPS = ["read", "model", "asr"];
function setStep(step, label) {
  const idx = STEPS.indexOf(step);
  for (const li of document.querySelectorAll(".steps li")) {
    const i = STEPS.indexOf(li.dataset.step);
    li.classList.toggle("done", i < idx);
    li.classList.toggle("active", i === idx);
  }
  $("stageLabel").textContent = label;
}

function setStatus(text, err) {
  $("statusText").textContent = text;
  $("statusText").classList.toggle("err", !!err);
}

// ---------- Worker ----------

let worker = null;

function newWorker() {
  if (worker) worker.terminate();
  worker = new Worker("worker.js", { type: "module" });
  worker.onmessage = onWorker;
  worker.onerror = (e) => fail("Erreur du moteur de transcription : " + (e.message || "inconnue"));
}

let segments = [], total = 0, t0 = 0, running = false, wakeLock = null, audio = null, modelCached = false;

function onWorker({ data }) {
  if (!running) return;
  switch (data.type) {
    case "download": {
      if (modelCached) break; // lecture depuis le cache : rapide, pas de compteur
      setRing(data.total ? data.loaded / data.total : 0);
      setStatus("Téléchargement du modèle — une seule fois");
      $("timing").textContent = `${fmtSize(Math.round(data.loaded / 1e6))} / ${fmtSize(Math.round(data.total / 1e6))}`;
      break;
    }
    case "fallback":
      device = "wasm";
      break;
    case "ready":
      startTranscription();
      break;
    case "segments": {
      segments.push(...data.segments);
      $("liveText").textContent = plainText();
      $("liveText").scrollTop = $("liveText").scrollHeight;
      const p = data.done / data.total;
      setRing(p);
      const el = (performance.now() - t0) / 1000;
      $("timing").textContent = `Audio ${fmt(data.total)} · ${fmt(el)} écoulé`;
      $("eta").textContent = p > 0 && p < 1 ? "≈ " + fmt(el * (1 - p) / p) + " restant" : "";
      break;
    }
    case "complete":
      complete((performance.now() - t0) / 1000);
      break;
    case "error":
      fail("Erreur : " + data.message);
      break;
  }
}

$("go").addEventListener("click", async () => {
  if (!file) return;
  running = true;
  segments = [];
  show("viewWork");
  $("liveText").textContent = "";
  $("timing").textContent = $("eta").textContent = "";
  $("keepOpen").classList.remove("hidden");
  $("cancel").textContent = "Annuler";
  setStep("read", "Lecture");
  setRing(null);
  setStatus("Lecture du fichier audio…");
  keepAwake(true);

  try {
    audio = await decode(file);
  } catch {
    return fail("Ce fichier n'a pas pu être lu par le navigateur. Essayez un autre format (mp3, m4a, wav).");
  }
  total = audio.length / SR;
  if (!running) return;

  modelCached = (await cachedModels()).has(model);
  setStep("model", "Modèle");
  setStatus(modelCached ? "Chargement du modèle…" : "Téléchargement du modèle — une seule fois");
  setRing(null);
  if (!worker) newWorker();
  worker.postMessage({ type: "load", model, device, f16 });
});

function startTranscription() {
  setStep("asr", "Transcription");
  setStatus("Transcription en cours…");
  setRing(0);
  $("timing").textContent = `Audio ${fmt(total)}`;
  $("eta").textContent = "";
  t0 = performance.now();
  const data = audio;
  audio = null;
  worker.postMessage({ type: "transcribe", audio: data, language: $("language").value }, [data.buffer]);
}

$("cancel").addEventListener("click", () => {
  if (running) {
    // Arrête net le calcul ; le modèle reste en cache, le prochain chargement est rapide.
    newWorker();
    stop();
    toast("Transcription annulée");
  }
  show("viewHome");
});

function stop() {
  running = false;
  keepAwake(false);
  buildModelList();
}

function complete(elapsed) {
  stop();
  track("transcription_done", { m: model, s: total });
  setStatus("Terminé");
  const words = plainText().split(/\s+/).filter(Boolean).length;
  $("resultTitle").textContent = segments.length ? "Transcription terminée" : "Aucune parole détectée";
  $("resultMeta").textContent = `${fmt(total)} d'audio · ${words} mots · en ${fmt(elapsed)}`;
  for (const id of ["copy", "dlTxt", "dlSrt", "share"]) $(id).disabled = segments.length === 0;
  render();
  show("viewResult");
}

function fail(msg) {
  if (!running) return;
  stop();
  track("transcription_error", { m: model });
  setRing(0);
  $("pct").textContent = "!";
  setStatus(msg, true);
  $("keepOpen").classList.add("hidden");
  $("cancel").textContent = "Retour";
}

// ---------- Texte ----------

function fmt(t) {
  t = Math.max(0, Math.round(t));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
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
}
$("showTs").addEventListener("change", render);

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
const toSrt = () => segments.map((s, i) => `${i + 1}\n${srtTime(s.start)} --> ${srtTime(s.end)}\n${s.text}\n`).join("\n");
const baseName = () => (file && file.name.replace(/\.[^.]+$/, "")) || "transcription";

function download(content, ext) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  a.download = `${baseName()}.${ext}`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast(`Fichier .${ext} téléchargé`);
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
  toast("Texte copié");
});

if (navigator.share) {
  $("share").addEventListener("click", () => navigator.share({ title: baseName(), text: plainText() }).catch(() => {}));
} else {
  $("share").classList.add("hidden");
  document.querySelector(".actions").style.gridTemplateColumns = "repeat(3, 1fr)";
}

$("again").addEventListener("click", () => {
  segments = []; audio = null;
  clearFile();
  show("viewHome");
});

// ---------- Notifications ----------

let toastTimer = null;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

// ---------- Installation (application web) ----------
// Android / Chrome / Edge : vrai bouton « Installer » (événement beforeinstallprompt).
// iPhone / iPad : Apple ne permet pas l'installation automatique, on montre les 3 gestes.

const isStandalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const SNOOZE_MS = 24 * 3600 * 1000; // « Plus tard » : on repropose le lendemain
let installEvent = null;

const snoozed = () => Date.now() - Number(localStorage.getItem("trw_install_later") || 0) < SNOOZE_MS;

function openSheet() {
  const manual = !installEvent;
  const ios = manual && isIOS;
  $("howtoIOS").classList.toggle("hidden", !ios);
  $("howtoAndroid").classList.toggle("hidden", !manual || ios);
  $("sheetPerks").classList.toggle("hidden", manual);
  $("sheetInstall").classList.toggle("hidden", manual);
  $("sheetTitle").textContent = manual ? "Ajouter à l'écran d'accueil" : "Installer l'application";
  if (!manual && !openSheet.tracked) { openSheet.tracked = true; track("install_prompt"); }
  $("sheetLater").textContent = manual ? "Plus tard" : "Plus tard";
  $("sheet").classList.remove("hidden");
}
function closeSheet() { $("sheet").classList.add("hidden"); }

$("sheetInstall").addEventListener("click", async () => {
  if (!installEvent) return;
  installEvent.prompt();
  const { outcome } = await installEvent.userChoice;
  installEvent = null;
  closeSheet();
  track(outcome === "accepted" ? "install_accepted" : "install_dismissed");
  if (outcome !== "accepted") localStorage.setItem("trw_install_later", Date.now());
});
$("sheetLater").addEventListener("click", () => {
  if (installEvent) track("install_dismissed");
  localStorage.setItem("trw_install_later", Date.now());
  closeSheet();
});
$("sheet").addEventListener("click", (e) => { if (e.target === $("sheet")) closeSheet(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
$("installBtn").addEventListener("click", openSheet);

function maybePrompt() {
  if (isStandalone || snoozed() || running || recorder) return;
  openSheet();
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvent = e;
  $("installBtn").classList.remove("hidden");
  if (!$("sheet").classList.contains("hidden")) openSheet(); // passe du mode manuel au vrai bouton
  else setTimeout(maybePrompt, 800);
});
window.addEventListener("appinstalled", () => {
  track("appinstalled");
  installEvent = null;
  closeSheet();
  $("installBtn").classList.add("hidden");
  toast("Application installée");
});

function setupInstall() {
  if (isStandalone) return;
  // Sur téléphone, on propose dès l'arrivée. Si le navigateur fournit son bouton
  // (Android/Chrome), la fenêtre l'utilisera ; sinon elle montre les gestes à faire.
  if (isMobile) {
    $("installBtn").classList.remove("hidden");
    setTimeout(maybePrompt, 1200);
  }
}

// ---------- Statistiques anonymes (espace de suivi Afrik Novatech) ----------
// Aucun identifiant, aucun cookie, jamais d'audio ni de texte : seulement le type
// d'événement, le type d'appareil et de navigateur (le pays est déduit par le serveur).
const SUIVI_URL = "https://novatranscription-suivi.marcdevfullstack.workers.dev/e"; // espace de suivi Afrik Novatech
const noTrack = navigator.doNotTrack === "1" || window.doNotTrack === "1" || navigator.globalPrivacyControl === true;
const browserName = /SamsungBrowser/.test(ua) ? "samsung" : /Edg(e|A|iOS)?\//.test(ua) ? "edge" : /Firefox|FxiOS/.test(ua) ? "firefox" : /Chrome|CriOS/.test(ua) ? "chrome" : /Safari/.test(ua) ? "safari" : "autre";
const platformName = isAndroid ? "android" : isIOS ? "ios" : "desktop";

function track(t, extra = {}) {
  if (!SUIVI_URL || noTrack) return;
  try {
    fetch(SUIVI_URL, {
      method: "POST", mode: "cors", credentials: "omit", keepalive: true,
      body: JSON.stringify({ t, p: platformName, b: browserName, app: isStandalone ? 1 : 0, ...extra }),
    }).catch(() => {});
  } catch {}
}

function trackVisit() {
  let nouveau = 0, appNouveau = 0;
  try {
    nouveau = localStorage.getItem("trw_vu") ? 0 : 1;           // première visite sur cet appareil
    localStorage.setItem("trw_vu", "1");
    if (isStandalone) {                                          // première ouverture de l'app installée
      appNouveau = localStorage.getItem("trw_app_vu") ? 0 : 1;
      localStorage.setItem("trw_app_vu", "1");
    }
  } catch {}
  track("visit", { nouveau, appNouveau });
}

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
    $("viewHome").classList.add("hidden");
    return;
  }
  if (!window.MediaRecorder || !navigator.mediaDevices) {
    $("rec").classList.add("hidden");
    $("recIdle").classList.add("hidden");
    document.querySelector(".or").classList.add("hidden");
  }
  await detectGPU();
  await buildModelList();
  setupInstall();
  trackVisit();
})();
