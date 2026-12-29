import { supabase } from './supabase'

/*
 * URL assinada das fotos de perfil.
 *
 * O bucket `avatares` é FECHADO (sql/schema.sql, seção 11): rosto de aluno —
 * e de criança — não fica atrás de link público e eterno. Em troca, a foto
 * agora precisa de uma URL assinada, que vale uma hora e só é emitida a quem a
 * policy do Storage autoriza.
 *
 * O componente <Avatar> chama isto a cada renderização, e uma lista de alunos
 * tem dezenas deles. Daí as três defesas:
 *
 *   CACHE      a mesma foto é assinada uma vez por hora, não uma vez por
 *              render (`cache`, por caminho);
 *   FILA       os pedidos que nascem no mesmo tick viram UMA chamada
 *              `createSignedUrls` com todos os caminhos — 50 avatares custam
 *              uma ida ao servidor, não 50;
 *   FALLBACK   se a assinatura falhar, devolvemos a URL original. Num banco
 *              onde o schema novo ainda não rodou, o bucket continua público e
 *              a foto aparece do mesmo jeito — o app não quebra no meio da
 *              migração.
 */

const BUCKET = 'avatares'
const VALIDADE = 3600
// renova um pouco antes de expirar: URL assinada que vence no meio da tela é
// imagem quebrada sem motivo aparente
const MARGEM_MS = 5 * 60 * 1000

/** caminho → { url, expiraEm } */
const cache = new Map()
/** caminho → Promise<string|null>, para não pedir a mesma foto duas vezes */
const pendentes = new Map()

let fila = []
let agendado = false

/**
 * Extrai o caminho dentro do bucket a partir do que está gravado em
 * `profiles.avatar_url`.
 *
 * Convivem duas formas, de propósito: a URL pública inteira (o que o banco já
 * tem gravado de antes, e o que o upload continua gravando) e o caminho puro.
 * Qualquer outra coisa — a logo da unidade, um link de fora — volta nula e
 * segue direto, sem assinatura.
 */
export function caminhoAvatar(valor) {
  const v = String(valor ?? '').trim()
  if (!v) return null

  const marca = `/${BUCKET}/`
  const i = v.indexOf(marca)
  if (i >= 0) return v.slice(i + marca.length).split('?')[0]

  // caminho puro: "<id da pessoa>/1700000000.jpg"
  if (!v.includes('://') && v.includes('/')) return v

  return null
}

function agendarLote() {
  if (agendado) return
  agendado = true

  // microtask: junta tudo que foi pedido na mesma renderização
  Promise.resolve().then(async () => {
    const lote = fila
    fila = []
    agendado = false
    if (!lote.length) return

    const caminhos = [...new Set(lote.map((p) => p.caminho))]

    let resultado = []
    try {
      const { data, error } = await supabase.storage
        .from(BUCKET)
        .createSignedUrls(caminhos, VALIDADE)
      if (error) throw error
      resultado = data ?? []
    } catch {
      resultado = []
    }

    const porCaminho = new Map()
    for (const r of resultado) {
      // a resposta traz `path` (ou `signedUrl: null` quando aquele arquivo falhou)
      if (r?.path && r?.signedUrl) porCaminho.set(r.path, r.signedUrl)
    }

    const expiraEm = Date.now() + VALIDADE * 1000 - MARGEM_MS

    for (const pedido of lote) {
      const url = porCaminho.get(pedido.caminho) ?? null
      if (url) cache.set(pedido.caminho, { url, expiraEm })
      pendentes.delete(pedido.caminho)
      pedido.resolver(url)
    }
  })
}

/**
 * Devolve uma URL que o <img> consegue abrir.
 *
 * Recebe o que está gravado no perfil e devolve a versão assinada. O que não
 * for do bucket de avatares volta igual — é o caso das logos, que continuam
 * públicas porque o mapa é aberto.
 */
export async function urlFoto(valor) {
  const caminho = caminhoAvatar(valor)
  if (!caminho) return valor || null

  const guardada = cache.get(caminho)
  if (guardada && guardada.expiraEm > Date.now()) return guardada.url

  if (pendentes.has(caminho)) return pendentes.get(caminho)

  const promessa = new Promise((resolver) => {
    fila.push({ caminho, resolver })
    agendarLote()
  }).then((url) => url ?? valor ?? null)

  pendentes.set(caminho, promessa)
  return promessa
}

/**
 * Esquece o que foi assinado para uma pessoa.
 *
 * Chamado depois de trocar ou apagar a foto: sem isso, a URL velha continuaria
 * no cache por até uma hora e a tela mostraria o rosto antigo.
 */
export function esquecerFoto(valor) {
  const caminho = caminhoAvatar(valor)
  if (caminho) {
    cache.delete(caminho)
    pendentes.delete(caminho)
    return
  }
  const pessoa = String(valor ?? '').trim()
  if (!pessoa) return
  for (const chave of [...cache.keys()]) {
    if (chave.startsWith(`${pessoa}/`)) cache.delete(chave)
  }
}
