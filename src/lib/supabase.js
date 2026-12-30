import { createClient, RealtimeClient } from '@supabase/supabase-js'
import { fetchComMemoria } from './memoria'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!url || !anonKey) {
  throw new Error(
    'Configuração ausente: defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no arquivo .env',
  )
}

export const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: 'gjiu.auth',
  },
  // consultas repetidas e telas já vistas não voltam ao servidor (memoria.js)
  global: { fetch: fetchComMemoria },
})

/**
 * Uma conexão de tempo real nova. Descartável de propósito: a do cliente acima
 * reaproveita canais que ainda estão fechando, e quem volta para o app logo
 * depois de sair ficaria preso num deles.
 */
export const novaConexao = () => new RealtimeClient(`${url}/realtime/v1`, {
  params: { apikey: anonKey },
  accessToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
})

/** Traduz os erros mais comuns do Supabase para português. */
export function traduzErro(erro) {
  if (!erro) return null
  const msg = String(erro.message || erro)

  const mapa = [
    ['Invalid login credentials', 'E-mail ou senha incorretos.'],
    ['Email not confirmed', 'E-mail ainda não confirmado. Desative a confirmação em Authentication → Sign In / Providers.'],
    ['User already registered', 'Já existe uma conta com este e-mail.'],
    ['Password should be at least', 'A senha deve ter no mínimo 6 caracteres.'],
    ['Unable to validate email address', 'E-mail inválido.'],
    ['duplicate key value', 'Já existe um registro com esses dados.'],
    ['violates foreign key', 'Registro relacionado não encontrado.'],
    ['violates row-level security', 'Você não tem permissão para esta ação.'],
    ['new row violates row-level security', 'Você não tem permissão para criar este registro.'],
    ['permission denied', 'Você não tem permissão para esta ação.'],
    ['Failed to fetch', 'Sem conexão com o servidor. Verifique sua internet.'],
    ['For security purposes', 'Aguarde alguns segundos antes de tentar novamente.'],
    ['Signup requires a valid password', 'Informe uma senha válida.'],
    ['schema "public" does not', 'Banco não configurado. Rode o arquivo sql/schema.sql no Supabase.'],
    ['relation "public.', 'Tabela não encontrada. Rode o arquivo sql/schema.sql no Supabase.'],
    // Banco desatualizado: o app chama uma função (ou uma coluna) que a versão
    // instalada do schema ainda não tem. Sem estas linhas a mensagem chegava em
    // inglês e não dizia o que fazer.
    ['Could not find the function', 'Função não encontrada no banco. Rode o arquivo sql/schema.sql no Supabase.'],
    ['schema cache', 'O banco está desatualizado em relação ao app. Rode o arquivo sql/schema.sql no Supabase.'],
    // duas versões da mesma função convivendo: o PostgREST não sabe qual usar
    ['Could not choose the best candidate function', 'Há duas versões desta função no banco. Rode o arquivo sql/schema.sql inteiro no Supabase para deixar só a atual.'],
    ['function public.', 'Função não encontrada no banco. Rode o arquivo sql/schema.sql no Supabase.'],
    // NÃO acrescentar aqui um `does not exist` genérico. Já esteve, e foi um
    // erro caro: ele capturava também os erros de SQL das nossas próprias
    // funções — "function min(uuid) does not exist" virava "rode o schema", e
    // o defeito real ficou escondido por várias tentativas. Erro que não se
    // encaixa nos padrões acima chega cru, em inglês: feio, porém verdadeiro.
  ]

  // Na família "banco desatualizado", o DETALHE é o que resolve: ele nomeia a
  // coluna, a tabela ou a função que falta. Traduzir sem ele deixa a tela
  // amigável e o diagnóstico impossível — a mesma frase para causas
  // diferentes. Nos outros casos a tradução basta e o técnico só assusta.
  const COM_DETALHE = new Set([
    'relation "public.',
    'Could not find the function',
    'schema cache',
    'Could not choose the best candidate function',
    'function public.',
    'does not exist',
  ])

  for (const [chave, traducao] of mapa) {
    if (!msg.includes(chave)) continue
    return COM_DETALHE.has(chave) ? `${traducao}\n\nDetalhe: ${msg}` : traducao
  }
  return msg
}
