/*
 * A memória das consultas: o que faz trocar de tela ser instantâneo.
 *
 * Fica entre o Supabase e a rede (é o `fetch` do cliente em supabase.js), então
 * nenhuma tela precisa saber que ela existe:
 *
 *   REPETIDA    a mesma leitura pedida por duas partes da tela vai uma vez só;
 *   GUARDADA    voltar a uma tela já vista usa o que está aqui, sem rede;
 *   ABERTURA    as consultas de quando o app abre saem juntas (rpc/abrir_app);
 *   ESQUECIDA   qualquer gravação apaga tudo o que estava guardado, e o tempo
 *               real (AoVivo.jsx) apaga o que outra pessoa mudou.
 *
 * Só vive enquanto a página está aberta: nada é gravado no aparelho. E só
 * guarda o que está em DEPENDE; leitura que não está lá sempre vai ao servidor.
 */

/**
 * Leitura → tabelas de que ela depende. É por aqui que o aviso "mudou a tabela
 * X" sabe o que apagar, então a lista só pode ter o que o tempo real cobre
 * (sql/schema.sql, seção 17.3). Tabela consultada direto depende dela mesma e
 * das que aparecem no endereço (as embutidas no select).
 */
const DEPENDE = {
  // visões
  vw_alunos: ['academia_membros', 'profiles', 'presencas', 'mensalidades', 'contratos', 'filiais'],
  vw_membros_academia: ['academia_membros', 'profiles', 'filiais'],
  vw_horarios: ['horarios', 'horario_professores', 'profiles', 'filiais'],
  vw_presencas: ['presencas', 'profiles'],
  vw_avisos: ['avisos', 'aviso_leituras', 'academia_membros'],
  vw_filiais: ['filiais', 'academia_membros', 'membros', 'horarios', 'profiles'],
  vw_tecnicas: ['tecnicas', 'plano_itens', 'planos_treino'],
  vw_planos_treino: ['planos_treino', 'plano_itens', 'plano_horarios', 'horarios'],
  vw_plano_horarios: ['planos_treino', 'plano_horarios', 'horarios'],
  vw_catraca_passagens: ['catraca_passagens'],
  // funções de leitura (toda função que NÃO está aqui é tratada como gravação)
  meu_perfil: ['profiles', 'academia_membros'],
  minhas_academias_detalhe: ['academias', 'academia_membros', 'filiais', 'assinaturas'],
  cota_academias: ['assinaturas', 'academias', 'filiais'],
  cota_filiais: ['assinaturas', 'academias', 'filiais'],
  meus_avisos_pendentes: ['avisos', 'aviso_leituras', 'academia_membros'],
  minhas_pendencias: ['mensalidades'],
  meus_feedbacks_novos: ['feedbacks'],
  meus_convites_graduacao: ['graduacao_listas', 'graduacao_presencas', 'academia_membros'],
  minhas_notificacoes: ['notificacoes_fila'],
  dashboard_resumo: ['presencas', 'academia_membros', 'mensalidades', 'horarios', 'filiais'],
  resumo_alunos: ['academia_membros', 'profiles', 'mensalidades'],
  progresso_graduacao: ['presencas', 'graduacoes', 'graduacao_matriz', 'academia_membros', 'profiles'],
  meus_treinos_abertos: ['horarios', 'horario_professores', 'presencas', 'planos_treino', 'academia_membros'],
  resumo_financeiro: ['lancamentos', 'lancamentos_recorrentes', 'mensalidades', 'aulas_ministradas'],
  projecao_financeira: ['lancamentos', 'lancamentos_recorrentes', 'mensalidades', 'contratos', 'planos'],
  resumo_aulas_professores: ['aulas_ministradas', 'professor_valores', 'professor_valores_hist', 'profiles'],
  minhas_aulas_para_registrar: ['aulas_ministradas', 'horarios', 'horario_professores', 'presencas'],
  tempo_treino: ['presencas'],
  meus_dependentes_detalhe: ['profiles', 'academia_membros', 'mensalidades', 'presencas'],
}

// tabelas consultadas direto que o tempo real cobre
const TABELAS = new Set([
  'academias', 'filiais', 'horarios', 'horario_professores', 'avisos', 'aviso_leituras', 'tecnicas',
  'planos_treino', 'plano_horarios', 'plano_itens', 'produtos',
  'graduacao_matriz', 'graduacao_listas', 'graduacao_lista_itens', 'graduacao_presencas', 'graduacoes',
  'certificado_config', 'academia_membros', 'membros', 'profiles', 'presencas', 'planos', 'contratos',
  'mensalidades', 'trancamentos', 'lancamentos', 'lancamentos_recorrentes', 'convite_links', 'solicitacoes',
  'aulas_experimentais', 'pedidos_loja', 'aulas_ministradas', 'professor_valores', 'professor_valores_hist',
  'feedbacks',
])

// leituras que não guardamos, mas que também não são gravação
const SO_LEITURA = new Set([
  'mapa_filiais', 'vitrine_filiais', 'vitrine_grade', 'marketplace', 'treinos_livres_publicos',
  'convite_link_info', 'certificados', 'meus_consentimentos', 'meus_acessos', 'meus_dados', 'ficha_sensivel',
  'abrir_app',
])

// gravações que não mudam nada do que as telas mostram
const NEUTRAS = new Set(['salvar_inscricao_push', 'remover_inscricao_push', 'testar_notificacao'])
// gravações que só mexem no que é delas
const SO_APAGA = { marcar_notificacoes_lidas: ['notificacoes_fila'] }
const SO_ACESSO = /^\{"ultimo_acesso":"[^"]*"\}$/

// o que muda com o RELÓGIO, e não só com gravação: a aula que abre, o aviso que
// entra no ar, a mensalidade que vence
const DO_RELOGIO = new Set([
  'meus_treinos_abertos', 'minhas_aulas_para_registrar', 'vw_avisos', 'meus_avisos_pendentes',
  'dashboard_resumo', 'minhas_pendencias',
])

const MINUTO = 60_000
// ligado, o tempo real avisa cada mudança; sem ele, a memória vale só para o
// vaivém rápido entre telas
const VALE = { ligado: 10 * MINUTO, desligado: 20_000, relogio: 45_000, abertura: 10_000 }

/** As consultas que saem juntas ao abrir o app (sql/schema.sql, 17.1). */
const ABERTURA = [
  'meu_perfil', 'cota_academias', 'minhas_academias_detalhe', 'meus_avisos_pendentes',
  'minhas_pendencias', 'meus_feedbacks_novos', 'meus_convites_graduacao', 'minhas_notificacoes',
]

/** chave → { recurso, tabelas, em, texto, status, cabecalhos } */
const guardadas = new Map()
/** chave → Promise, para não pedir de novo o que já está a caminho */
const aCaminho = new Map()
const LIMITE = 250

let epoca = 0
// desde quando o tempo real está ligado (0 = desligado): o que foi lido antes
// disso pode ter mudado sem aviso, e vale só o prazo curto
let aoVivoDesde = 0
let abertura = null

export function definirAoVivo(ligado) {
  if (Boolean(aoVivoDesde) !== ligado) aoVivoDesde = ligado ? Date.now() : 0
}

/** Entrou ou saiu alguém: nada do que estava aqui serve. */
export function outraPessoa() {
  abertura = null
  esquecer()
}

/** Esquece o que depende destas tabelas. Sem lista, esquece tudo. */
export function esquecer(tabelas = null) {
  epoca++
  aCaminho.clear()
  if (!tabelas) return guardadas.clear()
  for (const [chave, g] of guardadas) {
    if (g.tabelas.some((t) => tabelas.includes(t))) guardadas.delete(chave)
  }
}

const resposta = (g) => new Response(g.status === 204 || g.vazia ? null : g.texto, { status: g.status, headers: g.cabecalhos })

// o dono da consulta entra na chave: trocar de conta nunca mostra o da anterior
let ultimoToken = ''
let ultimoDono = ''
function dono(autorizacao) {
  if (autorizacao === ultimoToken) return ultimoDono
  ultimoToken = autorizacao
  try {
    ultimoDono = JSON.parse(atob(autorizacao.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub ?? ''
  } catch {
    ultimoDono = ''
  }
  return ultimoDono
}

function tabelasDe(recurso, caminho) {
  if (DEPENDE[recurso]) return DEPENDE[recurso]
  if (!TABELAS.has(recurso)) return null
  // o que vem embutido: usuario:profiles!chave(nome)
  const endereco = caminho.replace(/%28/g, '(').replace(/%21/g, '!')
  return [...TABELAS].filter((t) => t === recurso || endereco.includes(`${t}(`) || endereco.includes(`${t}!`))
}

function validade(g) {
  if (!aoVivoDesde || g.em < aoVivoDesde) return VALE.desligado
  return DO_RELOGIO.has(g.recurso) ? VALE.relogio : VALE.ligado
}

async function buscar(recurso, input, init, tabelas, chave) {
  const minha = epoca
  const r = await fetch(input, init)
  const texto = init?.method === 'HEAD' ? null : await r.text()
  const g = { recurso, tabelas, texto, vazia: init?.method === 'HEAD', status: r.status, cabecalhos: [...r.headers], em: Date.now() }
  // se algo foi gravado enquanto esta leitura vinha, ela pode ser de antes
  if (r.ok && tabelas && minha === epoca) {
    guardadas.set(chave, g)
    if (guardadas.size > LIMITE) guardadas.delete(guardadas.keys().next().value)
  }
  return g
}

/*
 * A abertura: a primeira das ABERTURA que for pedida leva todas junto; as
 * outras esperam essa resposta. Se falhar, cada uma segue sozinha.
 */
function daAbertura(recurso, url, init) {
  if (!abertura) {
    const endereco = url.replace(/\/rpc\/\w+.*$/, '/rpc/abrir_app')
    abertura = { em: Date.now(), epoca }
    abertura.tudo = fetch(endereco, { ...init, method: 'POST', body: '{}' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
  }
  return abertura.tudo.then((tudo) => (tudo && recurso in tudo
    ? { recurso, texto: JSON.stringify(tudo[recurso]), status: 200, cabecalhos: [['content-type', 'application/json']] }
    : null))
}

export async function fetchComMemoria(input, init = {}) {
  const url = typeof input === 'string' ? input : input.url ?? String(input)
  const i = url.indexOf('/rest/v1/')

  if (i < 0) {
    const r = await fetch(input, init)
    // uma função do servidor (o Pix) pode ter gravado
    if (url.includes('/functions/v1/') && init.method === 'POST') esquecer()
    return r
  }

  const caminho = url.slice(i + 9)
  const funcao = caminho.startsWith('rpc/')
  const recurso = (funcao ? caminho.slice(4) : caminho).split('?')[0]
  const metodo = init.method ?? 'GET'
  const leitura = funcao ? Boolean(DEPENDE[recurso]) || SO_LEITURA.has(recurso) : metodo === 'GET' || metodo === 'HEAD'

  if (!leitura) {
    if (NEUTRAS.has(recurso) || (recurso === 'profiles' && SO_ACESSO.test(init.body ?? ''))) return fetch(input, init)
    // antes E depois: a leitura disparada no meio do caminho também é velha
    const apagar = () => esquecer(SO_APAGA[recurso])
    apagar()
    try {
      return await fetch(input, init)
    } finally {
      apagar()
    }
  }

  const cabecalhos = new Headers(init.headers)
  const quem = dono(cabecalhos.get('authorization') ?? '')
  const tabelas = tabelasDe(recurso, caminho)
  if (!quem || init.signal || (funcao && !tabelas)) return fetch(input, init)

  const chave = [quem, metodo, caminho, init.body ?? '', cabecalhos.get('accept') ?? '', cabecalhos.get('prefer') ?? '', cabecalhos.get('range') ?? ''].join('\n')

  const g = guardadas.get(chave)
  if (g && Date.now() - g.em < validade(g)) return resposta(g)

  const vindo = aCaminho.get(chave)
  if (vindo) return resposta(await vindo)

  const minha = epoca
  // só na chegada da pessoa: depois disso, ou depois de uma gravação, cada
  // consulta busca apenas o que é seu
  const abre = funcao && ABERTURA.includes(recurso) && (init.body ?? '{}') === '{}'
    && (!abertura || (abertura.epoca === epoca && Date.now() - abertura.em < VALE.abertura))
  const promessa = (async () => {
    if (abre) {
      const a = await daAbertura(recurso, url, init)
      if (a) {
        const pronta = { ...a, tabelas, em: Date.now() }
        if (minha === epoca) guardadas.set(chave, pronta)
        return pronta
      }
    }
    return buscar(recurso, input, init, tabelas, chave)
  })()

  aCaminho.set(chave, promessa)
  try {
    return resposta(await promessa)
  } finally {
    if (aCaminho.get(chave) === promessa) aCaminho.delete(chave)
  }
}
