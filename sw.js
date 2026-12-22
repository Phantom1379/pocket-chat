const CORE = ['./','index.html','app.js','manifest.webmanifest','icon-192.png','icon-512.png','apple-touch-icon.png'];
const V = 'pocketchat-v1';
self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== V && !k.startsWith('webllm')).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});
// origins whose big files the model engine caches itself; skip duplicating them
const SKIP = /huggingface|hf\.co|raw\.githubusercontent|mlc-ai|cdn\.discordapp/i;
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    e.respondWith((async () => {
      const c = await caches.open(V);
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      try {
        const resp = await fetch(req);
        if (resp && resp.ok) c.put(req, resp.clone());
        return resp;
      } catch (err) {
        const fallback = await c.match('index.html');
        return fallback || new Response('Offline', { status: 503 });
      }
    })());
  } else if (!SKIP.test(url.href)) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      try {
        const resp = await fetch(req);
        if (resp && (resp.ok || resp.type === 'opaqueredirect')) {
          try { const c = await caches.open(V); await c.put(req, resp.clone()); } catch (err) {}
        }
        return resp;
      } catch (err) { return Response.error(); }
    })());
  }
});
