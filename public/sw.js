/*
 * Service worker do GJITSU: notificações e o som do cronômetro ao recarregar.
 *
 * De propósito NÃO guarda nada em cache: o app continua vindo sempre da rede, e
 * uma versão nova nunca fica presa atrás de uma antiga.
 */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

// o app pode morar numa subpasta (/gjitsu/): tudo é relativo ao escopo
const noApp = (caminho) => new URL(String(caminho || '').replace(/^\/+/, ''), self.registration.scope).href

/*
 * Recarregar o cronômetro com treino em andamento (botão do navegador, puxar a
 * tela). O navegador corta o som de toda página que ELE recarrega, até o próximo
 * toque; quando é a página que se recarrega, o som segue liberado. Então
 * perguntamos à tela se ela assume: se sim, 204 desiste desta recarga (a tela
 * continua onde está) e ela mesma se recarrega em seguida. Sem resposta rápida,
 * a recarga acontece normalmente. Só vale para o endereço do cronômetro.
 */
const telaAssume = (tela) => new Promise((ok) => {
  const canal = new MessageChannel()
  canal.port1.onmessage = (m) => ok(m.data === true)
  setTimeout(() => ok(false), 400)
  tela.postMessage({ tipo: 'gjiu:recarregando' }, [canal.port2])
})

self.addEventListener('fetch', (e) => {
  const { request } = e
  if (request.mode !== 'navigate' || !request.isReloadNavigation) return
  if (!/\/cronometro\/?$/.test(new URL(request.url).pathname)) return
  e.respondWith((async () => {
    const telas = await self.clients.matchAll({ type: 'window' })
    const respostas = await Promise.all(telas.map(telaAssume))
    return respostas.includes(true) ? new Response(null, { status: 204 }) : fetch(request)
  })())
})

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
