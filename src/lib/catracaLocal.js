import { supabase } from './supabase'

/*
 * Falar com a catraca A PARTIR DO NAVEGADOR, na rede da academia.
 *
 * O site é https e a catraca só atende http num IP local. O Chrome e o Edge
 * recentes deixam passar, depois de perguntar à pessoa ("acessar aparelhos da
 * rede local"); mas ainda é a catraca que precisa autorizar o site a LER a
 * resposta (CORS). Cada recusa vira um código, para o aviso na tela dizer o que
 * aconteceu em vez de um "erro de rede" genérico.
 */
export class ErroCatraca extends Error {
  constructor(codigo, detalhe = '') {
    super(codigo)
    this.codigo = codigo
    this.detalhe = String(detalhe).slice(0, 200)
  }
}

const CAMPOS = ['push_remote_address', 'push_request_timeout', 'push_request_period']
const FUNCAO = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/catraca-push`
const ESPERA_CONTATO = 45_000
const dorme = (ms) => new Promise((r) => setTimeout(r, ms))
const chaveOriginal = (id) => `gjiu.catraca.original.${id}`

// a senha só pode ir para um endereço de rede local, nunca para a internet
export const ipLocal = (ip) => {
  const n = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)?.slice(1).map(Number)
  if (!n || n.some((x) => x > 255)) return false
  return n[0] === 10 || (n[0] === 192 && n[1] === 168) || (n[0] === 172 && n[1] >= 16 && n[1] <= 31)
}

async function permissaoNegada() {
  for (const name of ['local-network-access', 'local-network']) {
    try {
      if ((await navigator.permissions.query({ name })).state === 'denied') return true
    } catch { /* este navegador não conhece o nome */ }
  }
  return false
}

/** Uma conversa com o equipamento: descobre o formato que ele aceita e o repete. */
function conversa(ip) {
  let tipo = null
  let sessao = ''

  const pedir = async (cmd, corpo, contentType, espera) => {
    const r = await fetch(`http://${ip}/${cmd}.fcgi${sessao && `?session=${sessao}`}`, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(espera),
    })
    const t = await r.text()
    let dados
    try { dados = t ? JSON.parse(t) : {} } catch { throw new ErroCatraca('OUTRO_APARELHO', `${r.status} ${t}`) }
    return { status: r.status, dados, texto: t }
  }

  return {
    /** Vê, SEM mandar a senha, se é uma catraca e se ela deixa o site ler. */
    async encontrar() {
      let ultimo
      // text/plain dispensa a consulta prévia (OPTIONS), que o equipamento pode não atender
      for (const t of ['application/json', 'text/plain']) {
        try {
          // a primeira espera inclui a pessoa responder à pergunta do navegador
          await pedir('session_is_valid', {}, t, 60_000)
          tipo = t
          return
        } catch (e) {
          if (e instanceof ErroCatraca) throw e
          ultimo = e
          if (e.name === 'TimeoutError') break // ninguém respondeu: insistir só dobra a espera
        }
      }
      if (await permissaoNegada()) throw new ErroCatraca('SEM_PERMISSAO', ultimo)
      // `no-cors` não lê nada, mas diz se havia alguém do outro lado
      const alguem = ultimo.name !== 'TimeoutError' && await fetch(`http://${ip}/`, { mode: 'no-cors', signal: AbortSignal.timeout(10_000) })
        .then(() => true, () => false)
      throw new ErroCatraca(alguem ? 'BLOQUEADA' : 'NAO_ENCONTRADA', ultimo)
    },
    async entrar(login, password) {
      const r = await pedir('login', { login, password }, tipo, 15_000)
      if (!r.dados.session) throw new ErroCatraca('SENHA', `${r.status} ${r.dados.error ?? ''}`)
      sessao = r.dados.session
    },
    async comando(cmd, corpo) {
      const r = await pedir(cmd, corpo, tipo, 15_000)
      if (r.status !== 200) throw new ErroCatraca('RECUSOU', `${cmd} ${r.status} ${r.texto}`)
      return r.dados
    },
  }
}

const contato = async (id) => {
  const { data } = await supabase.from('catracas').select('nuvem_contato_em').eq('id', id).maybeSingle()
  return data?.nuvem_contato_em ?? null
}

/**
 * Teste: aponta a catraca para o GJITSU, espera ela aparecer e devolve a
 * configuração que estava antes — inclusive quando algo falha no meio.
 */
export async function testarCatraca(c, senha, aoAndar = () => {}) {
  if (!ipLocal(c.ip)) throw new ErroCatraca('IP', c.ip)
  const cat = conversa(c.ip)
  aoAndar('PROCURANDO')
  await cat.encontrar()
  aoAndar('CONFIGURANDO')
  await cat.entrar(c.login, senha)

  const ler = async () => (await cat.comando('get_configuration', { push_server: CAMPOS })).push_server ?? {}
  const gravar = (push_server) => cat.comando('set_configuration', { push_server })
  const chave = chaveOriginal(c.id)

  // teste anterior interrompido: o original é o guardado, não o que está lá agora
  let original
  try { original = JSON.parse(localStorage.getItem(chave)) } catch { /* nada guardado */ }
  if (!original) {
    const lido = await ler()
    if (!CAMPOS.every((k) => k in lido)) throw new ErroCatraca('RECUSOU', `push_server ${JSON.stringify(lido)}`)
    original = Object.fromEntries(CAMPOS.map((k) => [k, String(lido[k] ?? '')]))
    if (original.push_remote_address.startsWith(FUNCAO)) original.push_remote_address = ''
    try { localStorage.setItem(chave, JSON.stringify(original)) } catch { /* navegação privada */ }
  }

  let falha = null
  try {
    const antes = await contato(c.id)
    const ate = Math.floor(Date.now() / 1000) + 120
    const endereco = `${FUNCAO}/${c.token_agente}/${ate}`
    await gravar({ push_remote_address: endereco, push_request_timeout: '15000', push_request_period: '5' })
    const ficou = (await ler()).push_remote_address
    if (ficou !== endereco) throw new ErroCatraca('RECUSOU', `endereço gravado com ${ficou?.length ?? 0} de ${endereco.length} caracteres`)

    aoAndar('ESPERANDO')
    const limite = Date.now() + ESPERA_CONTATO
    let chegou = false
    while (!chegou && Date.now() < limite) {
      await dorme(2000)
      const agora = await contato(c.id)
      chegou = Boolean(agora) && agora !== antes
    }
    if (!chegou) throw new ErroCatraca('SEM_INTERNET')
    aoAndar('CHEGOU')
    await dorme(6000) // tempo de a mensagem aparecer na tela dela
  } catch (e) {
    falha = e
  }

  aoAndar('RESTAURANDO')
  let restaurada = false
  for (let i = 0; i < 3 && !restaurada; i++) {
    try {
      await gravar(original)
      const l = await ler()
      restaurada = CAMPOS.every((k) => String(l[k] ?? '') === original[k])
    } catch { await dorme(1500) }
  }
  if (restaurada) localStorage.removeItem(chave)
  if (falha) {
    const e = falha instanceof ErroCatraca ? falha : new ErroCatraca('CAIU', falha)
    e.restaurada = restaurada
    throw e
  }
  return { restaurada }
}
