// Service worker : ajoute aux pages de ce site les en-têtes COOP/COEP que GitHub Pages
// ne permet pas de configurer. Ils activent l'« isolation » du navigateur, nécessaire
// pour que la transcription utilise tous les cœurs du processeur (environ 1,4x plus
// rapide sur 4 cœurs). Les requêtes vers d'autres sites ne sont pas touchées.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (new URL(req.url).origin !== self.location.origin) return;
  if (req.cache === "only-if-cached" && req.mode !== "same-origin") return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.status === 0) return res;
      const headers = new Headers(res.headers);
      headers.set("Cross-Origin-Opener-Policy", "same-origin");
      headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      headers.set("Cross-Origin-Resource-Policy", "same-origin");
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    })
  );
});
