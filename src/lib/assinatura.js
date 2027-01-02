import { supabase } from './supabase'
import { hojeISO } from './format'

/** Chama a função cobranca-pix; em erro, lança a frase que ela mandou. */
async function chamar(rota, corpo) {
  const { data, error } = await supabase.functions.invoke(`cobranca-pix/${rota}`, { body: corpo })
  if (!error) return data
  const r = await error.context?.json?.().catch(() => null)
  throw new Error(r?.erro ?? 'Sem conexão com o servidor. Verifique sua internet.')
}

export const gerarPix = (periodo) => chamar('gerar', { periodo })
/** Cobrança à parte, do ADM: { valor, descricao, dias, user_id | nome, email }. */
export const gerarAvulso = (dados) => chamar('avulso', dados)
/** O ADM desiste de uma cobrança pendente → { status } (PAGO, se caiu antes). */
export const cancelarPix = (id) => chamar('cancelar', { id })
/** Pergunta ao Mercado Pago como está a cobrança → { status, valida_ate }. */
export const verificarPix = (id) => chamar('verificar', { id })

/** Dias até vencer (negativo = vencida); nulo quando não há vencimento. */
export function diasParaVencer(validaAte) {
  if (!validaAte) return null
  return Math.round((Date.parse(validaAte) - Date.parse(hojeISO())) / 86_400_000)
}

/** Faltando tantos dias ou menos, destacamos no controle do ADM. */
export const AVISAR_COM = 7
/** …e avisamos o dono: nos 2 dias antes, no dia e dali em diante. */
export const AVISAR_DONO = 2

const somaDias = (iso, n) => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10)
/** O último dia para pagar sem perder o acesso (o banco diz quando bloqueia). */
export const ultimoDia = (bloqueiaEm) => (bloqueiaEm ? somaDias(bloqueiaEm, -1) : null)

/** O vencimento sugerido para quem entra: o próximo dia 5 a pelo menos uma semana daqui. */
export function proximoVencimento(hoje = hojeISO()) {
  const d = new Date(Date.parse(hoje) + 7 * 86_400_000)
  const mes = d.getUTCDate() <= 5 ? d.getUTCMonth() : d.getUTCMonth() + 1
  return new Date(Date.UTC(d.getUTCFullYear(), mes, 5)).toISOString().slice(0, 10)
}

/** '2026-12-29T…' → '2026-12', no fuso de Brasília. */
export const mesDe = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)

export const FORMA = {
  MERCADO_PAGO: 'Pix pelo app',
  PIX: 'Pix direto',
  DINHEIRO: 'Dinheiro',
  TRANSFERENCIA: 'Transferência',
  CARTAO: 'Cartão',
  OUTRO: 'Outro',
}
/** As que o ADM registra à mão. */
export const FORMAS_MANUAIS = Object.entries(FORMA).filter(([v]) => v !== 'MERCADO_PAGO').map(([value, label]) => ({ value, label }))

export const PERIODO = { MENSAL: 'Mensal', ANUAL: 'Anual' }

/** Do que é a cobrança: a descrição da avulsa ou o plano e o período. */
export const nomeCobranca = (p) =>
  p.periodo === 'AVULSO' ? p.descricao : `Plano ${p.plano_nome ?? p.plano} · ${PERIODO[p.periodo].toLowerCase()}`

/** Por quantos dias o Pix avulso pode valer (a função cobranca-pix confere). */
export const VALIDADES_AVULSO = [
  { value: '1', label: '1 dia' },
  { value: '3', label: '3 dias' },
  { value: '7', label: '7 dias' },
  { value: '15', label: '15 dias' },
]

/** '1.250,50' → 1250.5 */
export const valorDigitado = (v) => Number(String(v).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'))

export const SITUACAO_PAGAMENTO = {
  PENDENTE: { label: 'Aguardando', tom: 'warn' },
  PAGO: { label: 'Pago', tom: 'ok' },
  EXPIRADO: { label: 'Expirado', tom: undefined },
  CANCELADO: { label: 'Cancelado', tom: undefined },
  ERRO: { label: 'Não gerado', tom: undefined },
  DEVOLVIDO: { label: 'Devolvido', tom: 'danger' },
}

/** Pix que ninguém pagou a tempo: o Mercado Pago pode demorar a avisar. */
const venceu = (p) => Boolean(p.expira_em) && Date.parse(p.expira_em) < Date.now()
export const situacaoPagamento = (p) => SITUACAO_PAGAMENTO[p.status === 'PENDENTE' && venceu(p) ? 'EXPIRADO' : p.status]
/** Tem Pix e ele ainda pode ser pago. */
export const emAberto = (p) => p.status === 'PENDENTE' && Boolean(p.mp_id) && !venceu(p)

/** O Pix de uma cobrança já criada, para mostrar de novo. */
export async function buscarPix(id) {
  const { data, error } = await supabase.from('assinatura_pagamentos')
    .select('id,plano_nome,periodo,descricao,valor,copia_cola,qr_base64,expira_em').eq('id', id).single()
  if (error) throw error
  return data
}
