import { useSyncExternalStore } from 'react'

/*
 * Instalação do app (PWA) — um estado só, lido pelo botão suspenso e pelo
 * menu lateral.
 *
 * Os ouvintes ficam no nível do módulo, e não num useEffect: o Chrome pode
 * disparar `beforeinstallprompt` antes de o React montar a tela, e o evento
 * perdido só volta quando a página é recarregada.
 */

function jaEhApp() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
}

/** iPhone e iPad: não há instalação por botão, só o passo a passo do Safari. */
export function ehIOS() {
  // o iPad com iPadOS se apresenta como Mac: o toque é que denuncia
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

/** Android pelo navegador, e não pelo app instalado. */
export function noNavegadorAndroid() {
  return /android/i.test(navigator.userAgent) && !jaEhApp()
}

let estado = { pedido: null, instalado: jaEhApp(), ajuda: false }
const ouvintes = new Set()

function mudar(m) {
  estado = { ...estado, ...m }
  ouvintes.forEach((f) => f())
}

window.addEventListener('beforeinstallprompt', (e) => {
  // sem isto o Chrome mostra a própria barrinha e o evento se perde
  e.preventDefault()
  mudar({ pedido: e })
})
window.addEventListener('appinstalled', () => mudar({ pedido: null, instalado: true }))

const assinar = (f) => {
  ouvintes.add(f)
  return () => ouvintes.delete(f)
}
const ler = () => estado

/**
 * Abre a instalação: o pedido nativo no Chrome/Edge, o passo a passo no
 * iPhone. Devolve 'accepted' ou 'dismissed' (Chrome), ou null.
 */
export async function instalar() {
  if (ehIOS()) {
    mudar({ ajuda: true })
    return null
  }
  const { pedido } = estado
  if (!pedido) return null
  pedido.prompt()
  const { outcome } = await pedido.userChoice
  // o evento serve uma vez só: o Chrome volta a oferecer na próxima visita
  mudar({ pedido: null })
  return outcome
}

export function useInstalar() {
  const s = useSyncExternalStore(assinar, ler)
  return {
    /** Dá para instalar agora: o navegador ofereceu, ou é iPhone/iPad. */
    disponivel: !s.instalado && (Boolean(s.pedido) || ehIOS()),
    /** O passo a passo do iPhone está aberto. */
    ajuda: s.ajuda,
    instalar,
    fecharAjuda: () => mudar({ ajuda: false }),
  }
}
