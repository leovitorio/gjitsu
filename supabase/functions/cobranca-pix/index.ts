/*
 * cobranca-pix — a assinatura do GJITSU paga por Pix, pelo Mercado Pago.
 *
 *   POST …/gerar      { periodo }  o dono da academia pede o Pix (logado)
 *   POST …/verificar  { id }       a tela pergunta se já caiu (logado)
 *   POST …/aviso                   o Mercado Pago avisa que algo mudou
 *
 * Publicada com "Verify JWT" desligado, porque o Mercado Pago não tem login do
 * Supabase; `gerar` e `verificar` conferem o login aqui dentro.
 *
 * O aviso não precisa ser confiável: dele só se aproveita o NÚMERO do pagamento.
 * Situação, valor e cobrança vêm sempre de uma consulta ao Mercado Pago com o
 * nosso Access Token — um aviso forjado não consegue dizer que algo foi pago.
 *
 * Segredo necessário (Supabase → Edge Functions → Secrets):
 *   MERCADOPAGO_ACCESS_TOKEN   credencial de PRODUÇÃO da conta que recebe
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const MP = 'https://api.mercadopago.com/v1/payments'
const VALE_POR = 24 * 60 * 60 * 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const responder = (corpo: unknown, status = 200) => Response.json(corpo, { status, headers: CORS })

/** Um erro que a pessoa pode ler. */
class Aviso extends Error {
  status: number
  constructor(mensagem: string, status = 400) {
    super(mensagem)
    this.status = status
  }
}

// ---------------------------------------------------------------- Supabase
const base = () => Deno.env.get('SUPABASE_URL')!
const chave = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

async function banco(caminho: string, corpo?: unknown) {
  const r = await fetch(`${base()}/rest/v1/${caminho}`, {
    method: corpo === undefined ? 'GET' : 'POST',
    headers: { apikey: chave(), Authorization: `Bearer ${chave()}`, 'Content-Type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const texto = await r.text()
  if (r.ok) return texto ? JSON.parse(texto) : null
  let erro: { code?: string; message?: string } = {}
  try { erro = JSON.parse(texto) } catch { /* não veio JSON */ }
  // P0001 = raise exception das nossas funções: já é uma frase para a pessoa
  if (erro.code === 'P0001') throw new Aviso(erro.message!)
  throw new Error(`banco ${r.status}: ${texto.slice(0, 200)}`)
}
const rpc = (nome: string, corpo: unknown) => banco(`rpc/${nome}`, corpo)

async function quemPede(req: Request): Promise<string> {
  const r = await fetch(`${base()}/auth/v1/user`, {
    headers: { apikey: chave(), Authorization: req.headers.get('authorization') ?? '' },
  })
  const id = r.ok ? (await r.json()).id : null
  if (!id) throw new Aviso('Entre na sua conta de novo.', 401)
  return id
}

// ------------------------------------------------------------ Mercado Pago
type Pagamento = {
  id: number; status: string; live_mode?: boolean; external_reference?: string | null
  transaction_amount: number; currency_id?: string; date_approved?: string | null
  date_of_expiration?: string | null
  point_of_interaction?: { transaction_data?: { qr_code?: string; qr_code_base64?: string } }
}

function token() {
  const t = Deno.env.get('MERCADOPAGO_ACCESS_TOKEN')
  if (!t) throw new Aviso('O pagamento por Pix ainda não foi ligado. Fale com o administrador do sistema.', 503)
  return t
}

/** O pagamento como o Mercado Pago o conhece, ou nulo se não existe nesta conta. */
async function consultar(mpId: string): Promise<Pagamento | null> {
  const r = await fetch(`${MP}/${mpId}`, { headers: { Authorization: `Bearer ${token()}` } })
  if (r.status === 404) { await r.body?.cancel(); return null }
  if (!r.ok) throw new Error(`Mercado Pago ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return await r.json()
}

/** Leva para o banco a situação que o Mercado Pago informou. */
async function aplicar(p: Pagamento) {
  const id = p.external_reference ?? ''
  if (!UUID.test(id)) return // pagamento da mesma conta que não é do GJITSU
  if (p.live_mode === false) return console.log(`pagamento de teste ${p.id}: ignorado`)
  if (p.status === 'approved') {
    if (p.currency_id && p.currency_id !== 'BRL') throw new Error(`moeda ${p.currency_id}`)
    await rpc('cobranca_confirmar', {
      p_id: id, p_mp_id: String(p.id), p_valor: p.transaction_amount, p_pago_em: p.date_approved ?? null,
    })
  } else if (p.status === 'cancelled' || p.status === 'rejected') {
    await rpc('cobranca_encerrar', { p_id: id, p_status: 'EXPIRADO' })
  } else if (p.status === 'refunded' || p.status === 'charged_back') {
    await rpc('cobranca_encerrar', { p_id: id, p_status: 'DEVOLVIDO' })
  }
}

// ----------------------------------------------------------------- as rotas
async function gerar(req: Request) {
  const usuario = await quemPede(req)
  const t = token()
  const { periodo } = await req.json().catch(() => ({}))
  const c = await rpc('cobranca_abrir', { p_user: usuario, p_periodo: periodo })
  const paraTela = (x: Record<string, unknown>) => ({
    id: c.id, plano: c.plano, periodo: c.periodo, valor: c.valor,
    copia_cola: x.copia_cola, qr_base64: x.qr_base64, expira_em: x.expira_em,
  })
  if (!c.nova) return responder(paraTela(c))

  const expira = new Date(Date.now() + VALE_POR)
  const r = await fetch(MP, {
    method: 'POST',
    headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', 'X-Idempotency-Key': c.id },
    body: JSON.stringify({
      transaction_amount: Number(c.valor),
      description: `GJITSU - plano ${c.plano} (${String(c.periodo).toLowerCase()})`,
      payment_method_id: 'pix',
      external_reference: c.id,
      notification_url: `${base()}/functions/v1/cobranca-pix/aviso`,
      date_of_expiration: expira.toISOString().replace('Z', '+00:00'),
      // só o que o Mercado Pago precisa: o e-mail é obrigatório
      payer: { email: c.email, first_name: String(c.nome ?? '').trim().split(/\s+/)[0] || undefined },
    }),
  })
  const texto = await r.text()
  let p: Pagamento | null = null
  try { p = JSON.parse(texto) } catch { /* não veio JSON */ }
  const pix = p?.point_of_interaction?.transaction_data
  if (!r.ok || !p?.id || !pix?.qr_code) {
    console.error(`Mercado Pago recusou a cobrança ${c.id}: ${r.status} ${texto.slice(0, 300)}`)
    await rpc('cobranca_encerrar', { p_id: c.id, p_status: 'ERRO' })
    throw new Aviso('O Mercado Pago não gerou o Pix agora. Tente de novo em instantes.', 502)
  }
  const dados = { copia_cola: pix.qr_code, qr_base64: pix.qr_code_base64 ?? null, expira_em: p.date_of_expiration ?? expira.toISOString() }
  await rpc('cobranca_gravar', {
    p_id: c.id, p_mp_id: String(p.id), p_copia_cola: dados.copia_cola, p_qr_base64: dados.qr_base64, p_expira_em: dados.expira_em,
  })
  return responder(paraTela(dados))
}

async function verificar(req: Request) {
  const usuario = await quemPede(req)
  const { id } = await req.json().catch(() => ({}))
  if (!UUID.test(String(id))) throw new Aviso('Cobrança inválida.')
  const [eu] = await banco(`profiles?id=eq.${usuario}&select=role`)
  const minha = eu?.role === 'ADM' ? '' : `&user_id=eq.${usuario}`
  const ler = async () => (await banco(`assinatura_pagamentos?id=eq.${id}${minha}&select=status,valida_ate,mp_id`))[0]

  const antes = await ler()
  if (!antes) throw new Aviso('Cobrança não encontrada.', 404)
  if (antes.status === 'PENDENTE' && antes.mp_id) {
    const p = await consultar(antes.mp_id)
    if (p) await aplicar(p)
  }
  const { status, valida_ate } = await ler()
  return responder({ status, valida_ate })
}

async function aviso(req: Request) {
  const url = new URL(req.url)
  const corpo = await req.json().catch(() => ({}))
  const tipo = String(corpo?.type ?? url.searchParams.get('type') ?? url.searchParams.get('topic') ?? 'payment')
  const id = String(corpo?.data?.id ?? url.searchParams.get('data.id') ?? url.searchParams.get('id') ?? '')
  if (tipo !== 'payment' || !/^\d{1,20}$/.test(id)) return new Response(null, { status: 200 })
  // um erro daqui para a frente vira 500, e o Mercado Pago avisa de novo
  const p = await consultar(id)
  if (p) await aplicar(p)
  return new Response(null, { status: 200 })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return responder({ erro: 'método não aceito' }, 405)
  const rota = new URL(req.url).pathname.split('/').filter(Boolean).pop()
  try {
    if (rota === 'gerar') return await gerar(req)
    if (rota === 'verificar') return await verificar(req)
    if (rota === 'aviso') return await aviso(req)
    return responder({ erro: 'não encontrado' }, 404)
  } catch (e) {
    // para o Mercado Pago, qualquer falha é "tente de novo"
    if (e instanceof Aviso) return responder({ erro: e.message }, rota === 'aviso' ? 500 : e.status)
    console.error((e as Error).message)
    return responder({ erro: 'Algo deu errado do nosso lado. Tente de novo em instantes.' }, 500)
  }
})
