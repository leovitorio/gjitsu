import { lazy, useState } from 'react'
import { carregar } from './carregar'

/*
 * As telas, cada uma no seu arquivo.
 *
 * Antes o app inteiro vinha num arquivo só: abrir o Painel baixava também o
 * mapa, o caixa, a loja… Agora cada tela vem quando é pedida — e, com o app já
 * aberto e parado, as do menu da pessoa são adiantadas (adiantar), então o
 * toque não espera por download nenhum.
 */
const IMPORTAR = {
  '/': () => import('../pages/Dashboard'),
  '/academias': () => import('../pages/Academias'),
  '/filiais': () => import('../pages/Filiais'),
  '/horarios': () => import('../pages/Horarios'),
  '/calendario': () => import('../pages/Calendario'),
  '/graduacao': () => import('../pages/Graduacao'),
  '/tecnicas': () => import('../pages/Tecnicas'),
  '/catracas': () => import('../pages/Catracas'),
  '/planejamento': () => import('../pages/Planejamento'),
  '/checkin': () => import('../pages/CheckIn'),
  '/checkin-class': () => import('../pages/CheckinClass'),
  '/presencas': () => import('../pages/Presencas'),
  '/experimentais': () => import('../pages/Experimentais'),
  '/cronometro': () => import('../pages/Cronometro'),
  '/alunos': () => import('../pages/Alunos'),
  '/usuarios': () => import('../pages/Usuarios'),
  '/sistema/usuarios': () => import('../pages/UsuariosSistema'),
  '/sistema/assinaturas': () => import('../pages/Assinaturas'),
  '/assinatura': () => import('../pages/MinhaAssinatura'),
  '/convites': () => import('../pages/Convites'),
  '/avisos': () => import('../pages/Avisos'),
  '/loja': () => import('../pages/Loja'),
  '/marketplace': () => import('../pages/Marketplace'),
  '/treino-livre': () => import('../pages/TreinoLivre'),
  '/entrar': () => import('../pages/Entrar'),
  '/mapa': () => import('../pages/Mapa'),
  '/vitrine': () => import('../pages/Vitrine'),
  '/sobre': () => import('../pages/Landing'),
  '/login': () => import('../pages/Auth'),
  '/mensalidades': () => import('../pages/Financeiro'),
  '/perfil': () => import('../pages/Perfil'),
  '/privacidade': () => import('../pages/Privacidade'),
}
IMPORTAR['/caixa'] = IMPORTAR['/planos'] = IMPORTAR['/mensalidades']

// rota → a tela, quando o arquivo dela já chegou
const prontas = {}
const importar = (rota) => IMPORTAR[rota]().then((m) => {
  prontas[rota] = m.default
  return m
})

export function tela(rota) {
  const Espera = lazy(() => carregar(() => importar(rota)))
  return function Tela(props) {
    // já chegou: desenha direto, sem a pausa do `lazy`. A escolha é feita uma
    // vez só, ao abrir, para a tela não ser remontada no meio do uso
    const [Conteudo] = useState(() => prontas[rota] ?? Espera)
    return <Conteudo {...props} />
  }
}

const feitas = new Set()

/** Baixa o arquivo de uma tela antes do toque. Falhar aqui não é problema: o toque tenta de novo. */
export function adiantar(caminho) {
  const rota = IMPORTAR[caminho] ? caminho : `/${String(caminho).split('/')[1] ?? ''}`
  if (!IMPORTAR[rota] || feitas.has(rota)) return Promise.resolve()
  feitas.add(rota)
  return importar(rota).catch(() => { feitas.delete(rota) })
}

/** As telas do menu, uma por vez, com o app parado. Quem economiza dados fica de fora. */
export function adiantarTodas(caminhos) {
  if (navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType ?? '')) return () => {}
  const parado = window.requestIdleCallback ?? ((f) => setTimeout(f, 200))
  let segue = true
  const proxima = (i) => {
    if (!segue || i >= caminhos.length) return
    parado(() => { if (segue) adiantar(caminhos[i]).then(() => proxima(i + 1)) })
  }
  const t = setTimeout(() => proxima(0), 1500)
  return () => { segue = false; clearTimeout(t) }
}
