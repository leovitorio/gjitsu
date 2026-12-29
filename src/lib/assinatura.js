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
/** Pergunta ao Mercado Pago como está a cobrança → { status, valida_ate }. */
export const verificarPix = (id) => chamar('verificar', { id })

/** Dias até vencer (negativo = vencida); nulo quando não há vencimento. */
export function diasParaVencer(validaAte) {
  if (!validaAte) return null
  return Math.round((Date.parse(validaAte) - Date.parse(hojeISO())) / 86_400_000)
}

export const PERIODO = { MENSAL: 'Mensal', ANUAL: 'Anual' }

export const SITUACAO_PAGAMENTO = {
  PENDENTE: { label: 'Aguardando', tom: 'warn' },
  PAGO: { label: 'Pago', tom: 'ok' },
  EXPIRADO: { label: 'Expirado', tom: undefined },
  ERRO: { label: 'Não gerado', tom: undefined },
  DEVOLVIDO: { label: 'Devolvido', tom: 'danger' },
}

/** Pix que ninguém pagou a tempo: o Mercado Pago pode demorar a avisar. */
export const situacaoPagamento = (p) =>
  SITUACAO_PAGAMENTO[p.status === 'PENDENTE' && p.expira_em && Date.parse(p.expira_em) < Date.now() ? 'EXPIRADO' : p.status]
