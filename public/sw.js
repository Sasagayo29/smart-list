const CACHE_NAME = 'smart-list-v3';

self.addEventListener('install', () => {
  self.skipWaiting();
});

// Remove versões antigas de cache ao publicar um novo deploy
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((chaves) =>
      Promise.all(
        chaves
          .filter((chave) => chave !== CACHE_NAME)
          .map((chave) => caches.delete(chave))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Ignora métodos diferentes de GET, chamadas ao Supabase e rotas /api/ da Vercel
  if (
    request.method !== 'GET' ||
    url.hostname.includes('supabase.co') ||
    url.pathname.startsWith('/api/')
  ) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        // Salva no cache apenas respostas válidas da mesma origem (HTML, JS, CSS, ícones)
        if (networkResponse && networkResponse.status === 200 && url.origin === self.location.origin) {
          const copia = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copia));
        }
        return networkResponse;
      })
      .catch(async () => {
        const cachedResponse = await caches.match(request);
        if (cachedResponse) return cachedResponse;

        // Fallback para navegação offline (ex: /lista.html?id=... buscando /lista.html)
        if (request.mode === 'navigate') {
          const fallbackSemQuery = await caches.match(url.pathname);
          if (fallbackSemQuery) return fallbackSemQuery;
        }

        return new Response('Sem conexão e sem cache disponível.', { status: 503 });
      })
  );
});