// Espace de suivi NovaTranscription (Afrik Novatech).
// - POST /e        : reçoit un événement anonyme envoyé par l'app (aucun identifiant, IP non conservée)
// - GET  /tableau  : tableau de bord privé (mot de passe)
// - GET  /api/stats: chiffres agrégés pour le tableau de bord (mot de passe)

const TYPES = new Set([
  "visit", "install_prompt", "install_accepted", "install_dismissed", "appinstalled",
  "transcription_done", "transcription_error",
]);
const PLATFORMS = new Set(["android", "ios", "desktop"]);
const BROWSERS = new Set(["chrome", "safari", "firefox", "edge", "samsung", "autre"]);
const MODELS = new Set(["base", "small", "turbo"]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/e") return await collect(request, env);
      if (url.pathname === "/" ) return Response.redirect(url.origin + "/tableau", 302);
      if (url.pathname === "/tableau" || url.pathname === "/api/stats") {
        if (!authorized(request, env)) {
          return new Response("Accès réservé à Afrik Novatech.", {
            status: 401,
            headers: { "WWW-Authenticate": 'Basic realm="NovaTranscription - suivi", charset="UTF-8"', "content-type": "text/plain; charset=utf-8" },
          });
        }
        if (url.pathname === "/api/stats") return json(await stats(env, url.searchParams.get("jours")));
        return new Response(DASHBOARD, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
      }
      return new Response("Introuvable", { status: 404 });
    } catch (e) {
      return new Response("Erreur : " + (e && e.message), { status: 500 });
    }
  },
};

// ---------- Collecte ----------

function cors(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ORIGINES_AUTORISEES || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  return { ok, headers: ok ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST", "Access-Control-Max-Age": "86400", Vary: "Origin" } : {} };
}

async function collect(request, env) {
  const c = cors(request, env);
  if (request.method === "OPTIONS") return new Response(null, { status: c.ok ? 204 : 403, headers: c.headers });
  if (request.method !== "POST" || !c.ok) return new Response(null, { status: 403 });

  const raw = await request.text();
  if (raw.length > 1000) return new Response(null, { status: 413, headers: c.headers });
  let d;
  try { d = JSON.parse(raw); } catch { return new Response(null, { status: 400, headers: c.headers }); }
  if (!TYPES.has(d.t)) return new Response(null, { status: 400, headers: c.headers });

  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const platform = PLATFORMS.has(d.p) ? d.p : null;
  const browser = BROWSERS.has(d.b) ? d.b : "autre";
  const country = /^[A-Z]{2}$/.test(request.cf?.country || "") ? request.cf.country : null;
  const standalone = d.app ? 1 : 0;
  const model = MODELS.has(d.m) ? d.m : null;
  const sec = Number.isFinite(d.s) ? Math.min(86400, Math.max(0, Math.round(d.s / 10) * 10)) : null;

  const rows = [d.t];
  if (d.t === "visit" && d.nouveau) rows.push("first_visit");          // première visite sur cet appareil
  if (d.t === "visit" && d.app && d.appNouveau) rows.push("app_first_open"); // première ouverture de l'app installée

  const stmt = env.DB.prepare(
    "INSERT INTO events (ts, day, type, platform, browser, country, standalone, model, audio_sec) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  );
  await env.DB.batch(rows.map((t) => stmt.bind(now, day, t, platform, browser, country, standalone, model, sec)));
  return new Response(null, { status: 204, headers: c.headers });
}

// ---------- Tableau de bord ----------

function authorized(request, env) {
  const expected = env.MOT_DE_PASSE;
  if (!expected) return false;
  const h = request.headers.get("Authorization") || "";
  if (!h.startsWith("Basic ")) return false;
  let decoded = "";
  try { decoded = new TextDecoder().decode(Uint8Array.from(atob(h.slice(6)), (ch) => ch.charCodeAt(0))); } catch { return false; }
  const pass = decoded.slice(decoded.indexOf(":") + 1);
  // comparaison à durée constante
  const a = new TextEncoder().encode(pass), b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] || 0) ^ (b[i] || 0);
  return diff === 0;
}

const json = (data) => new Response(JSON.stringify(data), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

async function stats(env, joursParam) {
  const jours = ["7", "30", "90"].includes(joursParam) ? Number(joursParam) : null; // null = tout
  const since = jours ? new Date(Date.now() - (jours - 1) * 86400000).toISOString().slice(0, 10) : "0000-00-00";
  const q = (sql, ...args) => env.DB.prepare(sql).bind(...args).all().then((r) => r.results);

  const [totals, daily, platforms, countries, models, recent, first, appOpens] = await Promise.all([
    q("SELECT type, COUNT(*) AS n FROM events WHERE day >= ? GROUP BY type", since),
    q("SELECT day, type, COUNT(*) AS n FROM events WHERE day >= ? AND type IN ('first_visit','app_first_open','transcription_done') GROUP BY day, type", since),
    q("SELECT COALESCE(platform,'inconnu') AS k, COUNT(*) AS n FROM events WHERE day >= ? AND type = 'app_first_open' GROUP BY k ORDER BY n DESC", since),
    q("SELECT COALESCE(country,'??') AS k, COUNT(*) AS n FROM events WHERE day >= ? AND type = 'first_visit' GROUP BY k ORDER BY n DESC LIMIT 10", since),
    q("SELECT COALESCE(model,'?') AS k, COUNT(*) AS n, SUM(COALESCE(audio_sec,0)) AS sec FROM events WHERE day >= ? AND type = 'transcription_done' GROUP BY k ORDER BY n DESC", since),
    q("SELECT ts, type, platform, browser, country, standalone, model, audio_sec FROM events WHERE type NOT IN ('first_visit','app_first_open') ORDER BY id DESC LIMIT 40"),
    q("SELECT MIN(day) AS d FROM events"),
    q("SELECT COUNT(*) AS n FROM events WHERE day >= ? AND type = 'visit' AND standalone = 1", since),
  ]);
  const start = jours ? since : (first[0] && first[0].d) || new Date().toISOString().slice(0, 10);
  return { jours, start, end: new Date().toISOString().slice(0, 10), totals, daily, platforms, countries, models, recent, appOpens: appOpens[0].n };
}

// Page du tableau de bord (charte Afrik Novatech). Les données arrivent par /api/stats.
const DASHBOARD = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Suivi — NovaTranscription</title>
<meta name="robots" content="noindex">
<link rel="icon" href="https://marcdevfullstack-cloud.github.io/Transcription-Audio/icon.svg">
<style>
  :root { --bg:#050b1f; --surface:#0b1430; --surface-2:#101c40; --line:rgba(255,255,255,.08); --grid:rgba(255,255,255,.07);
          --ink:#eef0ff; --muted:#a3a9c2; --dim:#6f7591; --blue:#3b7bff; --warm:linear-gradient(135deg,#ff7a1a,#ffb627);
          --mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  .wrap { max-width:1080px; margin:0 auto; padding:22px 18px 50px; }
  header { display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap; margin-bottom:22px; }
  .brand { display:flex; align-items:center; gap:12px; }
  .brand img { width:40px; height:40px; border-radius:11px; }
  .brand b { font-size:18px; letter-spacing:-.02em; } .brand b span { background:var(--warm); -webkit-background-clip:text; background-clip:text; color:transparent; }
  .brand small { display:block; font:500 11.5px/1.3 var(--mono); color:var(--dim); }
  .filters { display:flex; gap:4px; padding:4px; border-radius:12px; background:rgba(0,0,0,.3); border:1px solid var(--line); }
  .filters button { border:0; background:none; color:var(--muted); font:600 13.5px/1 system-ui,sans-serif; padding:9px 13px; border-radius:9px; cursor:pointer; }
  .filters button[aria-pressed="true"] { background:var(--surface-2); color:var(--ink); box-shadow:inset 0 0 0 1px rgba(59,123,255,.55); }
  .grid { display:grid; gap:14px; }
  .kpis { grid-template-columns: 1.4fr repeat(4, 1fr); }
  @media (max-width:860px) { .kpis { grid-template-columns: repeat(2, 1fr); } .hero { grid-column: 1 / -1; } }
  .two { grid-template-columns: 1fr 1fr; align-items: start; } @media (max-width:760px) { .two { grid-template-columns: 1fr; } }
  .card { background:var(--surface); border:1px solid var(--line); border-radius:18px; padding:18px; min-width:0; }
  .label { font-size:13px; color:var(--muted); }
  .value { font-size:30px; font-weight:650; letter-spacing:-.02em; margin-top:4px; }
  .hero .value { font-size:52px; line-height:1.05; }
  .sub { font-size:12.5px; color:var(--dim); margin-top:4px; }
  h2 { font-size:15px; margin:0 0 2px; } .h-sub { font-size:12.5px; color:var(--dim); margin:0 0 12px; }
  .chart { position:relative; }
  .chart svg { width:100%; height:200px; display:block; overflow:visible; }
  .axis { font:11px var(--mono); fill:var(--dim); }
  .tip { position:absolute; pointer-events:none; background:#13204a; border:1px solid rgba(255,255,255,.16); border-radius:9px; padding:7px 10px; font-size:12.5px; white-space:nowrap; transform:translate(-50%,-110%); opacity:0; transition:opacity .12s; }
  .tip b { display:block; font-size:14px; }
  .hbar { display:grid; grid-template-columns: 120px 1fr auto; align-items:center; gap:10px; margin:9px 0; font-size:13.5px; }
  .hbar .track { height:12px; } .hbar .fill { height:12px; background:var(--blue); border-radius:0 4px 4px 0; min-width:2px; }
  .hbar .n { font-variant-numeric:tabular-nums; color:var(--muted); }
  .empty { color:var(--dim); font-size:13.5px; padding:18px 0; }
  details { margin-top:10px; } summary { cursor:pointer; color:var(--muted); font-size:12.5px; }
  table { width:100%; border-collapse:collapse; font-size:13px; margin-top:8px; }
  th, td { text-align:left; padding:8px 8px; border-bottom:1px solid var(--line); }
  th { color:var(--dim); font-weight:600; font-size:12px; } td.num { font-variant-numeric:tabular-nums; text-align:right; }
  .tbl-wrap { overflow-x:auto; }
  .note { color:var(--dim); font-size:12.5px; margin-top:18px; line-height:1.6; }
  :focus-visible { outline:2px solid #ff9a2e; outline-offset:2px; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="brand">
      <img src="https://marcdevfullstack-cloud.github.io/Transcription-Audio/icon-192.png" alt="">
      <div><b>Nova<span>Transcription</span></b><small>Suivi · Afrik Novatech</small></div>
    </div>
    <div class="filters" role="group" aria-label="Période">
      <button data-j="7">7 jours</button><button data-j="30" aria-pressed="true">30 jours</button><button data-j="90">90 jours</button><button data-j="tout">Tout</button>
    </div>
  </header>

  <section class="grid kpis">
    <div class="card hero"><div class="label">Installations</div><div class="value" id="kInstall">–</div><div class="sub">appareils ayant ouvert l'app installée (Android, iPhone, ordinateur)</div></div>
    <div class="card"><div class="label">Visiteurs uniques</div><div class="value" id="kVisitors">–</div><div class="sub">premières visites</div></div>
    <div class="card"><div class="label">Visites</div><div class="value" id="kVisits">–</div><div class="sub">dont <span id="kAppOpens">–</span> en mode app</div></div>
    <div class="card"><div class="label">Transcriptions</div><div class="value" id="kTranscr">–</div><div class="sub"><span id="kHours">–</span> d'audio</div></div>
    <div class="card"><div class="label">Fenêtre d'installation</div><div class="value" id="kRate">–</div><div class="sub" id="kRateSub">acceptée / affichée (Android)</div></div>
  </section>

  <section class="grid two" style="margin-top:14px">
    <div class="card"><h2>Installations par jour</h2><p class="h-sub">premières ouvertures de l'app installée</p><div class="chart" id="cInstall"></div></div>
    <div class="card"><h2>Visiteurs uniques par jour</h2><p class="h-sub">premières visites sur un appareil</p><div class="chart" id="cVisitors"></div></div>
  </section>

  <section class="grid two" style="margin-top:14px">
    <div class="card"><h2>Installations par appareil</h2><p class="h-sub">sur la période</p><div id="bPlatforms"></div></div>
    <div class="card"><h2>Visiteurs par pays</h2><p class="h-sub">10 premiers pays</p><div id="bCountries"></div></div>
  </section>

  <section class="grid two" style="margin-top:14px">
    <div class="card"><h2>Transcriptions par qualité</h2><p class="h-sub">sur la période</p><div id="bModels"></div></div>
    <div class="card"><h2>Derniers événements</h2><p class="h-sub">40 plus récents</p><div class="tbl-wrap"><table id="tRecent"></table></div></div>
  </section>

  <p class="note">Données anonymes : aucun identifiant, aucune adresse IP conservée, jamais d'audio ni de texte. Le pays est déduit par Cloudflare au moment de la visite. Les personnes dont le navigateur demande de ne pas être suivies (« Do Not Track ») ne sont pas comptées. Sur iPhone, l'installation elle-même n'est pas signalée par iOS : elle est comptée à la première ouverture de l'app installée.</p>
</div>
<div class="tip" id="tip"></div>

<script>
const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat("fr-FR");
const regions = (() => { try { return new Intl.DisplayNames(["fr"], { type: "region" }); } catch { return null; } })();
const PLAT = { android: "Android", ios: "iPhone / iPad", desktop: "Ordinateur", inconnu: "Inconnu" };
const MOD = { base: "Rapide", small: "Équilibrée", turbo: "Précise" };
const TYPE = { visit: "Visite", install_prompt: "Fenêtre d'installation affichée", install_accepted: "Installation acceptée", install_dismissed: "Installation refusée", appinstalled: "App installée", transcription_done: "Transcription terminée", transcription_error: "Erreur de transcription" };
const dayFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });

let jours = "30";
for (const b of document.querySelectorAll(".filters button")) b.addEventListener("click", () => {
  jours = b.dataset.j;
  for (const x of document.querySelectorAll(".filters button")) x.setAttribute("aria-pressed", String(x === b));
  load();
});

async function load() {
  const r = await fetch("/api/stats?jours=" + jours, { cache: "no-store" });
  if (!r.ok) { document.body.innerHTML = "<p style='padding:24px'>Impossible de charger les données (" + r.status + ").</p>"; return; }
  render(await r.json());
}

function days(start, end) {
  const out = []; let d = new Date(start + "T00:00:00Z"); const e = new Date(end + "T00:00:00Z");
  while (d <= e) { out.push(d.toISOString().slice(0, 10)); d = new Date(d.getTime() + 86400000); }
  return out;
}
const total = (data, t) => (data.totals.find((x) => x.type === t) || { n: 0 }).n;

function render(data) {
  $("kInstall").textContent = nf.format(total(data, "app_first_open"));
  $("kVisitors").textContent = nf.format(total(data, "first_visit"));
  $("kVisits").textContent = nf.format(total(data, "visit"));
  $("kTranscr").textContent = nf.format(total(data, "transcription_done"));
  const sec = data.models.reduce((a, m) => a + (m.sec || 0), 0);
  $("kHours").textContent = dur(sec);
  const shown = total(data, "install_prompt"), acc = total(data, "install_accepted");
  $("kRate").textContent = shown ? Math.round((acc / shown) * 100) + " %" : "–";
  $("kRateSub").textContent = shown ? nf.format(acc) + " acceptée(s) sur " + nf.format(shown) + " affichée(s)" : "pas encore affichée (Android)";
  $("kAppOpens").textContent = nf.format(data.appOpens);

  const ds = days(data.start, data.end);
  const series = (t) => ds.map((d) => ({ d, n: (data.daily.find((x) => x.day === d && x.type === t) || { n: 0 }).n }));
  columns($("cInstall"), series("app_first_open"), "installation");
  columns($("cVisitors"), series("first_visit"), "visiteur");
  bars($("bPlatforms"), data.platforms.map((x) => ({ k: PLAT[x.k] || x.k, n: x.n })));
  bars($("bCountries"), data.countries.map((x) => ({ k: x.k === "??" ? "Inconnu" : (regions ? regions.of(x.k) : x.k), n: x.n })));
  bars($("bModels"), data.models.map((x) => ({ k: MOD[x.k] || x.k, n: x.n })));
  recent(data.recent);
}

// Colonnes par jour (une seule série : pas de légende ; infobulle au survol ; tableau des données)
function columns(el, pts, unit) {
  const W = 520, H = 200, L = 34, B = 22, T = 8;
  const max = Math.max(1, ...pts.map((p) => p.n));
  const step = niceStep(max), top = Math.ceil(max / step) * step;
  const pw = W - L, ph = H - B - T, slot = pw / pts.length, bw = Math.min(24, Math.max(2, slot - 2));
  const y = (v) => T + ph - (v / top) * ph;
  let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + unit + 's par jour">';
  for (let v = 0; v <= top; v += step) s += '<line x1="' + L + '" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="var(--grid)" stroke-width="1"/><text class="axis" x="' + (L - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + nf.format(v) + '</text>';
  pts.forEach((p, i) => {
    const x = L + i * slot + (slot - bw) / 2, h = y(0) - y(p.n), r = Math.min(4, bw / 2, h);
    if (p.n > 0) s += '<path fill="var(--blue)" d="M' + x + ' ' + y(0) + 'V' + (y(p.n) + r) + 'Q' + x + ' ' + y(p.n) + ' ' + (x + r) + ' ' + y(p.n) + 'H' + (x + bw - r) + 'Q' + (x + bw) + ' ' + y(p.n) + ' ' + (x + bw) + ' ' + (y(p.n) + r) + 'V' + y(0) + 'Z"/>';
    s += '<rect class="hit" data-i="' + i + '" x="' + (L + i * slot) + '" y="' + T + '" width="' + slot + '" height="' + ph + '" fill="transparent" tabindex="0"/>';
  });
  const lab = (i, anchor) => '<text class="axis" x="' + (L + i * slot + slot / 2) + '" y="' + (H - 4) + '" text-anchor="' + anchor + '">' + dayFmt.format(new Date(pts[i].d + "T00:00:00Z")) + '</text>';
  s += lab(0, "start") + (pts.length > 2 ? lab(Math.floor(pts.length / 2), "middle") : "") + (pts.length > 1 ? lab(pts.length - 1, "end") : "");
  s += "</svg>";
  const rows = pts.slice().reverse().filter((p) => p.n > 0).map((p) => "<tr><td>" + dayFmt.format(new Date(p.d + "T00:00:00Z")) + "</td><td class='num'>" + nf.format(p.n) + "</td></tr>").join("");
  el.innerHTML = s + "<details><summary>Voir les données</summary><table><tr><th>Jour</th><th style='text-align:right'>Nombre</th></tr>" + (rows || "<tr><td colspan='2' class='empty'>Aucune donnée</td></tr>") + "</table></details>";
  const tip = $("tip");
  for (const h of el.querySelectorAll(".hit")) {
    const show = () => {
      const p = pts[+h.dataset.i], r = h.getBoundingClientRect();
      tip.innerHTML = "<b>" + nf.format(p.n) + " " + unit + (p.n > 1 ? "s" : "") + "</b>" + dayFmt.format(new Date(p.d + "T00:00:00Z"));
      tip.style.left = (r.left + r.width / 2 + scrollX) + "px"; tip.style.top = (r.top + scrollY + 6) + "px"; tip.style.opacity = 1;
    };
    const hide = () => (tip.style.opacity = 0);
    h.addEventListener("mouseenter", show); h.addEventListener("focus", show);
    h.addEventListener("mouseleave", hide); h.addEventListener("blur", hide);
  }
}
function niceStep(max) { for (const s of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]) if (max / s <= 4) return s; return 20000; }

// Barres horizontales (valeur au bout, une seule série)
function bars(el, items) {
  if (!items.length) { el.innerHTML = '<div class="empty">Pas encore de données sur cette période.</div>'; return; }
  const max = Math.max(...items.map((i) => i.n));
  el.innerHTML = items.map((i) => '<div class="hbar"><span>' + esc(i.k) + '</span><div class="track"><div class="fill" style="width:' + ((i.n / max) * 100).toFixed(1) + '%"></div></div><span class="n">' + nf.format(i.n) + "</span></div>").join("");
}

function recent(list) {
  const t = $("tRecent");
  if (!list.length) { t.innerHTML = '<tr><td class="empty">Aucun événement pour l\\'instant.</td></tr>'; return; }
  const when = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  t.innerHTML = "<tr><th>Quand</th><th>Événement</th><th>Appareil</th><th>Pays</th></tr>" + list.map((e) => {
    let what = TYPE[e.type] || e.type;
    if (e.type === "visit" && e.standalone) what += " (app)";
    if (e.model) what += " · " + (MOD[e.model] || e.model);
    if (e.audio_sec) what += " · " + dur(e.audio_sec);
    return "<tr><td>" + when.format(new Date(e.ts)) + "</td><td>" + esc(what) + "</td><td>" + esc(PLAT[e.platform] || "—") + "</td><td>" + esc(e.country ? (regions ? regions.of(e.country) : e.country) : "—") + "</td></tr>";
  }).join("");
}
function dur(sec) {
  if (sec >= 3600) return (sec / 3600).toFixed(1).replace(".", ",") + " h";
  if (sec >= 60) return Math.round(sec / 60) + " min";
  return sec + " s";
}
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); }

load();
</script>
</body>
</html>`;
