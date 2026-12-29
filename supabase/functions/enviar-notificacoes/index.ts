/*
 * enviar-notificacoes — entrega as notificações do GJITSU nos celulares.
 *
 *   GET   devolve a chave pública do Web Push (o app precisa dela para ativar
 *         as notificações num aparelho). No primeiro uso, cria o par de chaves.
 *   POST  chamado pelo banco (seção 14 do schema.sql) com o segredo no
 *         cabeçalho x-segredo: esvazia a fila e entrega cada mensagem.
 *
 * PUBLICAR: no painel do Supabase, Edge Functions → nova função com o nome
 * enviar-notificacoes → colar este arquivo → desligar "Verify JWT". Quem chama
 * é o banco, que não tem login; a proteção é o segredo. Não há nada a
 * preencher: o segredo e as chaves ficam em public.push_config.
 *
 * Sem bibliotecas: a cifra (RFC 8291) e a assinatura (RFC 8292) usam o
 * WebCrypto, que já vem no ambiente.
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
}
// quem envia, para o serviço de push ter a quem recorrer (exigência da RFC 8292)
const CONTATO = 'https://leovitorio.github.io/gjitsu/'
const VALIDADE = 24 * 60 * 60 // aparelho desligado: o serviço guarda por um dia
const LOTE = 100
const EM_PARALELO = 20
// aparelho recém-ativado que o serviço diz não conhecer: pode ser só demora
const INSISTIR = [3_000, 8_000]

type Config = { segredo: string; chave_publica: string | null; chave_privada: JsonWebKey | null }
type Item = {
  id: string; titulo: string; corpo: string; url: string
  inscricao_id: string; endpoint: string; p256dh: string; auth: string; nova?: boolean
}

const texto = new TextEncoder()

export function b64url(b: ArrayBuffer | Uint8Array) {
  return btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export function deB64url(s: string) {
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
}
function junta(...partes: Uint8Array[]) {
  const r = new Uint8Array(partes.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of partes) { r.set(p, i); i += p.length }
  return r
}

// ---------------------------------------------------------------- banco
async function banco(caminho: string, opcoes: { method?: string; body?: unknown } = {}) {
  const chave = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/${caminho}`, {
    method: opcoes.method ?? 'GET',
    headers: { apikey: chave, Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
    body: opcoes.body === undefined ? undefined : JSON.stringify(opcoes.body),
  })
  const t = await r.text()
  if (!r.ok) throw new Error(`banco ${r.status}: ${t.slice(0, 300)}`)
  return t ? JSON.parse(t) : null
}

async function lerConfig(): Promise<Config> {
  const [c] = await banco('push_config?select=segredo,chave_publica,chave_privada')
  if (!c) throw new Error('push_config vazia: rode o schema.sql')
  return c
}

/** A configuração com as chaves; na primeira vez, cria o par e guarda. */
async function configComChaves() {
  const c = await lerConfig()
  if (c.chave_publica && c.chave_privada) return c
  const par = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
  // o filtro garante que só a primeira chamada grava; as outras releem
  await banco('push_config?chave_publica=is.null', {
    method: 'PATCH',
    body: {
      chave_publica: b64url(await crypto.subtle.exportKey('raw', par.publicKey)),
      chave_privada: await crypto.subtle.exportKey('jwk', par.privateKey),
    },
  })
  return await lerConfig()
}

// ---------------------------------------------------------------- Web Push
async function hkdf(sal: Uint8Array, segredo: Uint8Array, info: Uint8Array, bytes: number) {
  const k = await crypto.subtle.importKey('raw', segredo, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sal, info }, k, bytes * 8))
}

/** Cifra a mensagem para um aparelho (RFC 8291, aes128gcm): só ele consegue ler. */
export async function cifrar(mensagem: string, p256dh: string, auth: string) {
  const deles = deB64url(p256dh)
  const par = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair
  const minha = new Uint8Array(await crypto.subtle.exportKey('raw', par.publicKey))
  const publica = await crypto.subtle.importKey('raw', deles, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const comum = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: publica }, par.privateKey, 256))

  const ikm = await hkdf(deB64url(auth), comum, junta(texto.encode('WebPush: info\0'), deles, minha), 32)
  const sal = crypto.getRandomValues(new Uint8Array(16))
  const chave = await hkdf(sal, ikm, texto.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(sal, ikm, texto.encode('Content-Encoding: nonce\0'), 12)

  const aes = await crypto.subtle.importKey('raw', chave, 'AES-GCM', false, ['encrypt'])
  // o 2 no fim marca o último (e único) registro
  const cifrado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, junta(texto.encode(mensagem), new Uint8Array([2])))
  return junta(sal, new Uint8Array([0, 0, 16, 0, minha.length]), minha, new Uint8Array(cifrado))
}

/** O crachá de quem envia (VAPID, RFC 8292): um JWT por serviço de push. */
export async function cracha(origem: string, publica: string, privada: JsonWebKey) {
  const parte = (o: unknown) => b64url(texto.encode(JSON.stringify(o)))
  const corpo = `${parte({ typ: 'JWT', alg: 'ES256' })}.${parte({
    aud: origem, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: CONTATO,
  })}`
  const k = await crypto.subtle.importKey('jwk', privada, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const assinatura = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, texto.encode(corpo))
  return `vapid t=${corpo}.${b64url(assinatura)}, k=${publica}`
}

// ---------------------------------------------------------------- envio
async function esvaziarFila(c: Config) {
  const crachas = new Map<string, Promise<string>>()
  const mortas = new Set<string>()
  const devolver = new Set<string>()
  const erros = new Map<string, string>()
  let enviadas = 0

  const enviar = async (n: Item, vez = 0): Promise<void> => {
    try {
      const origem = new URL(n.endpoint).origin
      if (!crachas.has(origem)) crachas.set(origem, cracha(origem, c.chave_publica!, c.chave_privada!))
      const r = await fetch(n.endpoint, {
        method: 'POST',
        headers: {
          Authorization: await crachas.get(origem)!,
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: String(VALIDADE),
          Urgency: 'high',
        },
        body: await cifrar(JSON.stringify({ id: n.id, titulo: n.titulo, corpo: n.corpo, url: n.url }), n.p256dh, n.auth),
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      })
      const resposta = await r.text()
      const sumiu = r.status === 404 || r.status === 410
      if (!r.ok) erros.set(n.id, `${r.status} ${origem} ${resposta.slice(0, 200)}`)
      if (sumiu && n.nova && vez < INSISTIR.length) {
        await new Promise((ok) => setTimeout(ok, INSISTIR[vez]))
        return await enviar(n, vez + 1)
      }
      if (r.ok) enviadas++
      // o app foi desinstalado ou a permissão foi retirada
      else if (sumiu) mortas.add(n.inscricao_id)
      else if (r.status === 429 || r.status >= 500) devolver.add(n.id)
      else console.error('push recusado', r.status, origem, resposta.slice(0, 200))
    } catch (e) {
      console.error('push falhou', String(e))
      erros.set(n.id, String(e).slice(0, 200))
      devolver.add(n.id)
    }
  }

  try {
    for (let volta = 0; volta < 50; volta++) {
      const itens: Item[] = await banco('rpc/pegar_notificacoes', { method: 'POST', body: { p_limite: LOTE } })
      if (!itens.length) break
      for (let i = 0; i < itens.length; i += EM_PARALELO) {
        await Promise.all(itens.slice(i, i + EM_PARALELO).map(enviar))
      }
    }
  } finally {
    for (const [id, erro] of erros) await banco(`notificacoes_fila?id=eq.${id}`, { method: 'PATCH', body: { erro } })
    if (mortas.size) await banco(`push_inscricoes?id=in.(${[...mortas].join(',')})`, { method: 'DELETE' })
    // só no fim: devolver no meio faria a mesma linha voltar neste mesmo laço
    if (devolver.size) await banco('rpc/devolver_notificacoes', { method: 'POST', body: { p_ids: [...devolver] } })
  }
  console.log(`enviadas ${enviadas}, aparelhos removidos ${mortas.size}, a repetir ${devolver.size}`)
}

function json(dados: unknown, status = 200) {
  return new Response(JSON.stringify(dados), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  try {
    if (req.method === 'GET') return json({ chave: (await configComChaves()).chave_publica })
    if (req.method !== 'POST') return json({ erro: 'método não aceito' }, 405)

    const c = await configComChaves()
    if (req.headers.get('x-segredo') !== c.segredo) return json({ erro: 'não autorizado' }, 401)

    // responde já e envia em segundo plano: o banco não espera a fila andar
    const envio = esvaziarFila(c).catch((e) => console.error('fila', String(e)))
    // @ts-ignore: EdgeRuntime só existe no ambiente do Supabase
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(envio)
    else await envio
    return json({ ok: true }, 202)
  } catch (e) {
    console.error(String(e))
    return json({ erro: 'falha interna' }, 500)
  }
})
