/*
 * Service worker do GJITSU: notificações, o som do cronômetro ao recarregar e
 * os arquivos do app guardados no aparelho.
 *
 * O que é guardado:
 *   /assets/…   têm o conteúdo no nome (index-Ab12.js): um nome nunca muda de
 *               conteúdo, então o que já veio uma vez não volta à rede;
 *   a página    vem SEMPRE da rede, que é quem diz qual é a versão atual. A
 *               cópia só entra se a rede falhar ou demorar demais: o app abre
 *               com internet ruim, e uma versão nova nunca fica presa atrás de
 *               uma antiga.
 * Nenhum dado das pessoas passa por aqui: só os arquivos do próprio site.
 */
const GUARDA = 'gjitsu-arquivos'
const LIMITE = 260
const ESPERA_PAGINA = 3500
const raiz = () => self.registration.scope
const ehArquivo = (url) => url.origin === self.location.origin && /\/assets\/[\w.-]+-[\w-]{8}\.\w+$/.test(url.pathname)

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  // a página começa a vir enquanto este arquivo ainda acorda
  await self.registration.navigationPreload?.enable().catch(() => {})
  await self.clients.claim()
})()))

async function guardar(chave, resposta) {
  const c = await caches.open(GUARDA)
  await c.put(chave, resposta)
  // as versões antigas saem primeiro; se sair algo ainda em uso, a rede devolve
  const nomes = await c.keys()
  if (nomes.length > LIMITE) await Promise.all(nomes.slice(0, nomes.length - LIMITE + 60).map((n) => c.delete(n)))
}

async function arquivo(e) {
  const pronto = await caches.match(e.request, { cacheName: GUARDA, ignoreVary: true })
  if (pronto) return pronto
  const r = await fetch(e.request)
  if (r.ok) e.waitUntil(guardar(e.request, r.clone()).catch(() => {}))
  return r
}

async function pagina(e) {
  const rede = (async () => {
    const r = (await e.preloadResponse) || (await fetch(e.request))
    // qualquer endereço devolve a mesma página; o GitHub responde 404 nos de
    // dentro do app, mas com a página certa. Só a da raiz é guardada
    if (r.ok && !r.redirected && r.headers.get('content-type')?.includes('text/html') && new URL(e.request.url).pathname === new URL(raiz()).pathname) {
      e.waitUntil(guardar(raiz(), r.clone()).catch(() => {}))
    }
    return r
  })()
  const copia = () => caches.match(raiz(), { cacheName: GUARDA, ignoreVary: true })
  const demorou = new Promise((ok) => setTimeout(ok, ESPERA_PAGINA, null))
  try {
    return (await Promise.race([rede, demorou])) ?? (await copia()) ?? (await rede)
  } catch (erro) {
    const c = await copia()
    if (c) return c
    throw erro
  }
}

// a página conta o que já tinha baixado antes deste arquivo assumir
self.addEventListener('message', (e) => {
  if (e.data?.tipo !== 'gjiu:guardar') return
  e.waitUntil((async () => {
    const c = await caches.open(GUARDA)
    for (const u of e.data.arquivos ?? []) {
      const url = new URL(u)
      if (ehArquivo(url) && !(await c.match(url.href))) await c.add(url.href).catch(() => {})
    }
    if (!(await c.match(raiz()))) await c.add(raiz()).catch(() => {})
  })())
})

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
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (request.mode !== 'navigate') {
    if (ehArquivo(url)) e.respondWith(arquivo(e))
    return
  }
  if (!url.href.startsWith(raiz())) return
  if (!request.isReloadNavigation || !/\/cronometro\/?$/.test(url.pathname)) return e.respondWith(pagina(e))
  e.respondWith((async () => {
    const telas = await self.clients.matchAll({ type: 'window' })
    const respostas = await Promise.all(telas.map(telaAssume))
    return respostas.includes(true) ? new Response(null, { status: 204 }) : pagina(e)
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
