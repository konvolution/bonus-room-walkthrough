// Keep the live walkthrough network-only.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request, {cache:'no-store'}).catch(() => new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bonus Room</title><body style="font:1rem system-ui;margin:2rem;background:#202823;color:#f3efe6"><h1>Bonus Room</h1><p>Connect to the internet to open the walkthrough.</p><p><a href="./" style="color:#d5e3ce">Try again</a></p></body></html>',
    {status:503, headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}}
  )));
});
