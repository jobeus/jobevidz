// vidz service worker: only here for "Share to vidz" on Android (the manifest's share_target).
// Android posts what was shared to /share-target; this keeps it in a cache and sends the app to
// /share, which uploads it to /api/share with the signed-in session or a saved API key
// (client/src/pages/Share.tsx). Every other request goes to the network as usual.
const SHARE_CACHE = 'vidz-share';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.pathname !== '/share-target') return;

  event.respondWith(
    (async () => {
      const form = await event.request.formData();
      const file = form.get('video');
      const cache = await caches.open(SHARE_CACHE);
      const meta = {
        title: String(form.get('title') || ''),
        text: String(form.get('text') || ''),
        url: String(form.get('url') || ''),
        file: file instanceof File && file.size ? { name: file.name, type: file.type } : null,
      };
      await cache.put('/shared/meta', new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
      if (meta.file) await cache.put('/shared/file', new Response(file, { headers: { 'Content-Type': file.type || 'application/octet-stream' } }));
      else await cache.delete('/shared/file');
      return Response.redirect('/share?shared=1', 303);
    })(),
  );
});
