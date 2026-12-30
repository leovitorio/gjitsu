import { useEffect, useSyncExternalStore } from 'react'
import { supabase } from './supabase'
import { ehIOS } from './instalar'

/*
 * Notificações no celular (Web Push) — um estado só, lido pelo menu lateral e
 * pelo Meu perfil.
 *
 *   indisponivel  o navegador não tem o recurso, ou o servidor ainda não foi
 *                 preparado (seção 14 do schema + função enviar-notificacoes)
 *   instalar      iPhone no Safari: a Apple só libera com o app na tela de início
 *   bloqueada     a pessoa negou; só ela desfaz, nas configurações do aparelho
 *   desligada     dá para ativar
 *   ligada        este aparelho recebe
 *
 * A inscrição é do APARELHO e pertence a quem está logado: sair da conta a
 * retira do servidor, para o próximo não receber o que é de outra pessoa. A
 * marca em localStorage faz ela voltar quando a mesma pessoa entra de novo.
 */

const MARCA = 'gjiu.push'
const suporta = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const instalado = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true

let estado = 'indisponivel'
let chave = null
let conferido = null
const ouvintes = new Set()
const mudar = (e) => { estado = e; ouvintes.forEach((f) => f()) }

const guardar = (v) => { try { v ? localStorage.setItem(MARCA, v) : localStorage.removeItem(MARCA) } catch { /* navegação privada */ } }
const guardado = () => { try { return localStorage.getItem(MARCA) } catch { return null } }

async function buscarChave() {
  if (chave) return chave
  const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/enviar-notificacoes`)
  if (!r.ok) throw new Error('servidor de notificações indisponível')
  chave = (await r.json()).chave
  return chave
}

const emBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const emTexto = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/*
 * No Android, também como o app está aberto: é isso que decide se a notificação
 * sai com o ícone do GJITSU ou do navegador. "Atalho" abre sem a barra do
 * navegador, mas não é um aplicativo para o Android, e sai com o ícone dele.
 */
async function comoAbriu() {
  if (!instalado()) return 'navegador'
  const apps = await Promise.race([
    navigator.getInstalledRelatedApps?.().catch(() => null),
    new Promise((r) => setTimeout(r, 2000, null)),
  ])
  if (!apps) return 'tela inicial'
  return apps.length ? 'app instalado' : 'atalho'
}

async function nomeDoAparelho() {
  const ua = navigator.userAgent
  if (ehIOS()) return 'iPhone/iPad'
  if (/android/i.test(ua)) return `Android · ${await comoAbriu()}`
  return /windows/i.test(ua) ? 'Windows' : /mac/i.test(ua) ? 'Mac' : 'Computador'
}

const inscricaoAtual = async () =>
  (await (await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL))?.pushManager.getSubscription()) ?? null

async function inscrever(userId) {
  const publica = await buscarChave()
  await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
  const reg = await navigator.serviceWorker.ready
  let ins = await reg.pushManager.getSubscription()
  // inscrição feita com outra chave não recebe nada: refaz
  if (ins && emTexto(ins.options.applicationServerKey) !== publica) {
    await ins.unsubscribe()
    ins = null
  }
  const criar = () => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: emBytes(publica) })
  const aparelho = await nomeDoAparelho()
  const salvar = async () => {
    const { keys } = ins.toJSON()
    const { data, error } = await supabase.rpc('salvar_inscricao_push', {
      p_endpoint: ins.endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth, p_aparelho: aparelho,
    })
    if (error) throw error
    return data
  }
  const existia = Boolean(ins)
  ins ??= await criar()
  // o servidor não conhecia uma inscrição que já existia aqui: o serviço de push
  // a deu por morta (ou a pessoa saiu da conta). Uma nova resolve os dois casos
  if (await salvar() === true && existia) {
    const morta = ins.endpoint
    await ins.unsubscribe()
    ins = await criar()
    await salvar()
    if (ins.endpoint !== morta) await supabase.rpc('remover_inscricao_push', { p_endpoint: morta })
  }
  guardar(userId)
}

async function conferir(userId) {
  if (conferido === userId) return
  conferido = userId
  if (!userId) return mudar('indisponivel')
  const soInstalando = ehIOS() && !instalado()
  if (!suporta && !soInstalando) return
  try {
    await buscarChave()
    if (soInstalando) return mudar('instalar')
    if (Notification.permission === 'denied') return mudar('bloqueada')
    if (Notification.permission === 'granted' && guardado() === userId) {
      // o navegador troca o endereço de tempos em tempos: reenvia a cada abertura
      await inscrever(userId)
      return mudar('ligada')
    }
    mudar('desligada')
  } catch {
    mudar(chave && suporta ? 'desligada' : 'indisponivel')
  }
}

/** Chamar direto do toque no botão: o iPhone recusa o pedido fora dele. */
export async function ativarNotificacoes(userId) {
  const permissao = await Notification.requestPermission()
  if (permissao !== 'granted') {
    mudar(permissao === 'denied' ? 'bloqueada' : 'desligada')
    return { ok: false, bloqueada: permissao === 'denied' }
  }
  try {
    await inscrever(userId)
    mudar('ligada')
    // a primeira chega na hora: é a prova de que funciona neste aparelho
    await supabase.rpc('testar_notificacao')
    return { ok: true }
  } catch {
    return { ok: false }
  }
}

export async function desativarNotificacoes() {
  const ins = await inscricaoAtual()
  if (ins) {
    const { error } = await supabase.rpc('remover_inscricao_push', { p_endpoint: ins.endpoint })
    if (error) return false
    await ins.unsubscribe()
  }
  guardar(null)
  mudar('desligada')
  return true
}

/** Ao sair da conta. Nunca segura a saída: sem rede, desiste em dois segundos. */
export async function soltarAparelho() {
  if (!suporta || !guardado()) return
  await Promise.race([
    (async () => {
      const ins = await inscricaoAtual()
      if (ins) await supabase.rpc('remover_inscricao_push', { p_endpoint: ins.endpoint })
    })().catch(() => {}),
    new Promise((r) => setTimeout(r, 2000)),
  ])
}

const assinar = (f) => { ouvintes.add(f); return () => ouvintes.delete(f) }

/** `depois`: espera em ms, para não disputar a rede com a tela que está abrindo. */
export function useNotificacoes(userId, depois = 0) {
  const atual = useSyncExternalStore(assinar, () => estado)
  useEffect(() => {
    const t = setTimeout(conferir, depois, userId ?? null)
    return () => clearTimeout(t)
  }, [userId, depois])
  return atual
}
