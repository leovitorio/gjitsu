/*
 * Service worker do GJITSU — só notificações.
 *
 * De propósito NÃO guarda nada em cache: o app continua vindo sempre da rede, e
 * uma versão nova nunca fica presa atrás de uma antiga.
 */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

// o app pode morar numa subpasta (/gjitsu/): tudo é relativo ao escopo
const noApp = (caminho) => new URL(String(caminho || '').replace(/^\/+/, ''), self.registration.scope).href

self.addEventListener('push', (e) => {
  let n = {}
  try { n = e.data.json() } catch { /* sem conteúdo legível: mostra o genérico */ }
  e.waitUntil(self.registration.showNotification(n.titulo || 'GJITSU', {
    body: n.corpo || 'Há uma novidade no app.',
    icon: noApp('icon-192.png'),
    // o desenho branco da barra de status do Android
    badge: noApp('badge-96.png'),
    tag: n.id,
    lang: 'pt-BR',
    data: { url: n.url || '/' },
  }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const { url } = e.notification.data ?? {}
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window' })
    const janela = abertas.find((c) => c.visibilityState === 'visible') ?? abertas[0]
    if (!janela) return self.clients.openWindow(noApp(url))
    // já está aberto: o próprio app troca de tela, sem recarregar
    janela.postMessage({ tipo: 'gjiu:abrir', url: url || '/' })
    return janela.focus()
  })())
})
