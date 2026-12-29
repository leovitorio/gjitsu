/* Perfis, faixas e regras de permissão do GJITSU. */

export const ROLES = {
  ADM: 'ADM',
  MESTRE_ADM: 'MESTRE_ADM',
  MESTRE: 'MESTRE',
  PROFESSOR: 'PROFESSOR',
  INSTRUTOR: 'INSTRUTOR',
  ALUNO: 'ALUNO',
}

export const ROLE_INFO = {
  ADM: {
    label: 'Administrador',
    curto: 'ADM',
    cor: 'badge-danger',
    descricao: 'Gestor do sistema, com acesso global a todas as academias.',
  },
  MESTRE_ADM: {
    label: 'Mestre ADM',
    curto: 'Mestre ADM',
    cor: 'badge-warn',
    descricao: 'Dono de rede: cria as próprias academias e administra todas elas.',
  },
  MESTRE: {
    label: 'Mestre',
    curto: 'Mestre',
    cor: 'badge-brand',
    descricao: 'Dirige uma academia: filiais, graduações e os perfis da equipe.',
  },
  PROFESSOR: {
    label: 'Professor',
    curto: 'Professor',
    cor: 'badge-accent',
    descricao: 'Gerencia a grade de horários e os alunos da sua filial.',
  },
  INSTRUTOR: {
    label: 'Instrutor',
    curto: 'Instrutor',
    cor: 'badge-info',
    descricao: 'Auxilia nas aulas e registra presença dos alunos.',
  },
  ALUNO: {
    label: 'Aluno',
    curto: 'Aluno',
    cor: 'badge-ok',
    descricao: 'Acompanha a grade de treinos, presenças, graduação e mensalidades.',
  },
}

export const ROLE_LIST = Object.keys(ROLE_INFO)

export const EQUIPE = ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR']

/**
 * Papéis que um usuário pode conceder a outro.
 * ADM é exclusivo do gestor do sistema — só outro ADM concede.
 * O Mestre ADM manda nas academias que criou; o Mestre, na academia dele.
 */
export function rolesGerenciaveis(role) {
  if (role === 'ADM') return ROLE_LIST
  if (role === 'MESTRE_ADM') return ['MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR', 'ALUNO']
  if (role === 'MESTRE') return ['MESTRE', 'PROFESSOR', 'INSTRUTOR', 'ALUNO']
  return []
}

const BRANCO = '#f8fafc'
const CINZA = '#94a3b8'
const AMARELO = '#facc15'
const LARANJA = '#fb923c'
const VERDE = '#22c55e'
const PRETO = '#18181b'
const VERMELHO = '#dc2626'

/**
 * Faixa de duas cores, na ordem em que aparecem no nome: `cor` é o corte reto na
 * metade, para fundos; `cores` são as duas separadas, para o desenho da faixa.
 */
const duasCores = (cima, baixo) => ({
  cor: `linear-gradient(to bottom, ${cima} 0 50%, ${baixo} 50% 100%)`,
  cores: [cima, baixo],
})

/**
 * As 20 graduações da IBJJF, na ordem, com o teto de graus de cada uma.
 *
 * As faixas de duas cores são as do infantil. `cor` entra direto como
 * `background` da barra, então um gradiente funciona igual a uma cor sólida.
 *
 * `graus` é o teto: 4 nas coloridas, 6 na preta, 1 na coral e na vermelha. A
 * regra também vive em public.max_graus, no banco — lá ela é garantida por
 * trigger; aqui ela só evita oferecer o que seria recusado.
 */
/*
 * As categorias do caixa (public.lancamentos.categoria).
 *
 * São SUGESTÕES: o campo é texto livre no banco, e a academia pode digitar a
 * dela. Estas cobrem o que aparece na conta de uma academia de jiu-jitsu.
 */
export const CATEGORIAS_ENTRADA = [
  // MENSALIDADE é a primeira porque é a receita do dia a dia — e é a única
  // que NÃO vira um lançamento avulso: ela escreve em public.mensalidades,
  // que já é a receita recorrente do caixa e o que libera o aluno no controle.
  'MENSALIDADE',
  'MATRICULA', 'LOJA', 'EXAME_FAIXA', 'EVENTO', 'SEMINARIO',
  'ALUGUEL_ESPACO', 'PATROCINIO', 'DOACAO', 'OUTRO',
]

/**
 * Quantos meses cada periodicidade cobre.
 *
 * É o que decide até quando o aluno fica em dia com um pagamento só: o
 * trimestral recebido em setembro cobre setembro, outubro e novembro.
 * AVULSO cobre só o mês recebido — não é recorrente.
 */
export const MESES_PERIODICIDADE = {
  MENSAL: 1,
  TRIMESTRAL: 3,
  SEMESTRAL: 6,
  ANUAL: 12,
  AVULSO: 1,
}

export const CATEGORIAS_SAIDA = [
  'ALUGUEL', 'FOLHA', 'PROFESSORES', 'ENERGIA', 'AGUA', 'INTERNET', 'TELEFONE',
  'LIMPEZA', 'MANUTENCAO', 'TATAME', 'MATERIAL', 'UNIFORME', 'MARKETING',
  'IMPOSTOS', 'CONTABILIDADE', 'SOFTWARE', 'SEGURO', 'COMPETICOES', 'OUTRO',
]

/** 'EXAME_FAIXA' → 'Exame faixa'. O banco guarda em maiúsculas, sem acento. */
export const rotuloCategoria = (c) => {
  const t = String(c ?? '').replace(/_/g, ' ').toLowerCase()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export const FAIXAS = [
  { valor: 'BRANCA', label: 'Branca', cor: BRANCO, graus: 4 },

  { valor: 'CINZA_BRANCA', label: 'Cinza/Branca', ...duasCores(CINZA, BRANCO), graus: 4 },
  { valor: 'CINZA', label: 'Cinza', cor: CINZA, graus: 4 },
  { valor: 'CINZA_PRETA', label: 'Cinza/Preta', ...duasCores(CINZA, PRETO), graus: 4 },

  { valor: 'AMARELA_BRANCA', label: 'Amarela/Branca', ...duasCores(AMARELO, BRANCO), graus: 4 },
  { valor: 'AMARELA', label: 'Amarela', cor: AMARELO, graus: 4 },
  { valor: 'AMARELA_PRETA', label: 'Amarela/Preta', ...duasCores(AMARELO, PRETO), graus: 4 },

  { valor: 'LARANJA_BRANCA', label: 'Laranja/Branca', ...duasCores(LARANJA, BRANCO), graus: 4 },
  { valor: 'LARANJA', label: 'Laranja', cor: LARANJA, graus: 4 },
  { valor: 'LARANJA_PRETA', label: 'Laranja/Preta', ...duasCores(LARANJA, PRETO), graus: 4 },

  { valor: 'VERDE_BRANCA', label: 'Verde/Branca', ...duasCores(VERDE, BRANCO), graus: 4 },
  { valor: 'VERDE', label: 'Verde', cor: VERDE, graus: 4 },
  { valor: 'VERDE_PRETA', label: 'Verde/Preta', ...duasCores(VERDE, PRETO), graus: 4 },

  { valor: 'AZUL', label: 'Azul', cor: '#3b82f6', graus: 4 },
  { valor: 'ROXA', label: 'Roxa', cor: '#a855f7', graus: 4 },
  { valor: 'MARROM', label: 'Marrom', cor: '#78350f', graus: 4 },
  // a preta é a única com 6 graus, e a única de ponteira vermelha
  { valor: 'PRETA', label: 'Preta', cor: PRETO, ponta: VERMELHO, graus: 6 },

  { valor: 'CORAL_PRETA', label: 'Coral (vermelha/preta)', ...duasCores(VERMELHO, PRETO), graus: 1 },
  { valor: 'CORAL_BRANCA', label: 'Coral (vermelha/branca)', ...duasCores(VERMELHO, BRANCO), graus: 1 },
  { valor: 'VERMELHA', label: 'Vermelha', cor: VERMELHO, graus: 1 },
]

export const FAIXA_MAP = Object.fromEntries(FAIXAS.map((f) => [f.valor, f]))

/** Teto de graus da faixa. Espelha public.max_graus. */
export const maxGraus = (faixa) => FAIXA_MAP[faixa]?.graus ?? 4

/*
 * As trilhas da matriz de graduação — o mesmo caminho de
 * public.proxima_graduacao. A branca é de todos; dela, quem tem menos de 16
 * anos segue o infantil, que desemboca na azul.
 */
export const TRILHA_INICIANTE = ['BRANCA']
export const TRILHA_ADULTO = ['AZUL', 'ROXA', 'MARROM', 'PRETA']
export const TRILHA_INFANTIL = [
  'CINZA_BRANCA', 'CINZA', 'CINZA_PRETA',
  'AMARELA_BRANCA', 'AMARELA', 'AMARELA_PRETA',
  'LARANJA_BRANCA', 'LARANJA', 'LARANJA_PRETA',
  'VERDE_BRANCA', 'VERDE', 'VERDE_PRETA',
]

/**
 * Uma matriz de partida, para a academia ajustar: check-ins por passo nas
 * coloridas e, na preta, os meses da IBJJF (3 anos do 1º ao 3º grau, 5 anos
 * do 4º ao 6º). Chave `FAIXA|grau`, valor em texto (é o que o formulário usa).
 */
export function sugestaoMatriz() {
  const v = {}
  const faixa = (f, entrada, porGrau) => {
    if (entrada != null) v[`${f}|0`] = String(entrada)
    for (let g = 1; g <= 4; g++) v[`${f}|${g}`] = String(porGrau)
  }
  faixa('BRANCA', null, 30)
  faixa('AZUL', 40, 50)
  faixa('ROXA', 60, 60)
  faixa('MARROM', 60, 50)
  v['PRETA|0'] = '60'
  TRILHA_INFANTIL.forEach((f) => faixa(f, 20, 15))
  ;[36, 36, 36, 60, 60, 60].forEach((meses, i) => { v[`PRETA|${i + 1}`] = String(meses) })
  return v
}

export const DIAS_SEMANA = [
  { valor: 0, curto: 'Dom', label: 'Domingo' },
  { valor: 1, curto: 'Seg', label: 'Segunda' },
  { valor: 2, curto: 'Ter', label: 'Terça' },
  { valor: 3, curto: 'Qua', label: 'Quarta' },
  { valor: 4, curto: 'Qui', label: 'Quinta' },
  { valor: 5, curto: 'Sex', label: 'Sexta' },
  { valor: 6, curto: 'Sáb', label: 'Sábado' },
]

/**
 * As modalidades da academia.
 *
 * O HORÁRIO tem uma só: é a grade daquela modalidade, e é por ela que o aluno
 * marca presença e o professor registra a aula dada — duas modalidades podem
 * ocupar o mesmo horário na mesma unidade. Planejamento e técnica aceitam
 * VÁRIAS, porque o mesmo conteúdo costuma servir a mais de uma.
 *
 * Os valores espelham o check das tabelas horarios, aulas, tecnicas e
 * planos_treino (03.5.3 do schema): mexer aqui pede mexer lá.
 */
export const MODALIDADES = [
  { valor: 'JIU_JITSU', label: 'Jiu-Jitsu', curto: 'JJ', cor: '#e5342a', tom: 'brand' },
  { valor: 'JUDO', label: 'Judô', curto: 'Judô', cor: '#2563eb', tom: 'info' },
  { valor: 'MMA', label: 'MMA', curto: 'MMA', cor: '#7c3aed', tom: 'accent' },
]

export const MODALIDADE_MAP = Object.fromEntries(MODALIDADES.map((m) => [m.valor, m]))

/** Tipo do treino: com kimono (gi) ou sem (no-gi). */
export const TIPOS_TREINO = [
  { valor: 'KIMONO', label: 'Kimono', curto: 'Gi', cor: '#e5342a' },
  { valor: 'NOGI', label: 'No-Gi', curto: 'No-Gi', cor: '#52525b' },
]

export const TIPO_TREINO_MAP = Object.fromEntries(TIPOS_TREINO.map((t) => [t.valor, t]))

/** Público do treino. */
export const PUBLICOS_TREINO = [
  { valor: 'MISTO', label: 'Misto' },
  { valor: 'MASCULINO', label: 'Masculino' },
  { valor: 'FEMININO', label: 'Feminino' },
]

export const PUBLICO_TREINO_MAP = Object.fromEntries(PUBLICOS_TREINO.map((p) => [p.valor, p]))

/* Treino livre: o tatame aberto a quem é de outra academia */
export const TIPOS_TREINO_LIVRE = [
  { valor: 'KIMONO', label: 'Kimono', tom: 'brand' },
  { valor: 'NOGI', label: 'No-Gi', tom: 'accent' },
  { valor: 'AMBOS', label: 'Kimono e No-Gi', tom: 'info' },
]

export const TIPO_TREINO_LIVRE_MAP = Object.fromEntries(TIPOS_TREINO_LIVRE.map((t) => [t.valor, t]))

/** O caminho de uma aula experimental, do pedido na vitrine ao tatame. */
/* Loja da academia */
export const CATEGORIAS_PRODUTO = [
  { valor: 'KIMONO', label: 'Kimono' },
  { valor: 'FAIXA', label: 'Faixa' },
  { valor: 'RASHGUARD', label: 'Rash guard' },
  { valor: 'VESTUARIO', label: 'Vestuário' },
  { valor: 'ACESSORIO', label: 'Acessório' },
  { valor: 'SUPLEMENTO', label: 'Suplemento' },
  { valor: 'OUTRO', label: 'Outro' },
]
export const CATEGORIA_PRODUTO_MAP = Object.fromEntries(CATEGORIAS_PRODUTO.map((c) => [c.valor, c]))

export const STATUS_PEDIDO = {
  PENDENTE: { label: 'Aguardando a academia', tom: 'warn' },
  CONFIRMADO: { label: 'Separado', tom: 'brand' },
  ENTREGUE: { label: 'Entregue', tom: 'ok' },
  CANCELADO: { label: 'Cancelado' },
}

/* Marketplace: o estado do material anunciado */
export const CONDICOES_ANUNCIO = [
  { valor: 'NOVO', label: 'Novo' },
  { valor: 'SEMINOVO', label: 'Seminovo' },
  { valor: 'USADO', label: 'Usado' },
]
export const CONDICAO_ANUNCIO_MAP = Object.fromEntries(CONDICOES_ANUNCIO.map((c) => [c.valor, c]))

// atalhos do cadastro: a grade de tamanhos que cada tipo de peça costuma ter
export const TAMANHOS_PRESET = [
  { label: 'Kimono adulto', tamanhos: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'] },
  { label: 'Kimono infantil', tamanhos: ['M000', 'M00', 'M0', 'M1', 'M2', 'M3', 'M4'] },
  { label: 'Roupas', tamanhos: ['PP', 'P', 'M', 'G', 'GG', 'XGG'] },
]

/* Avisos: para quem vai, e os atalhos da repetição mensal */
export const DESTINO_AVISO = {
  TODOS: { label: 'Todos os integrantes' },
  ALUNOS: { label: 'Só alunos' },
  EQUIPE: { label: 'Só a equipe' },
}

// "dia 31" vale como o último dia do mês (o banco ajusta em fevereiro)
export const SEMANAS_DO_MES = [
  { valor: '1-7', label: '1ª semana (dias 1 a 7)', inicio: 1, fim: 7 },
  { valor: '8-14', label: '2ª semana (dias 8 a 14)', inicio: 8, fim: 14 },
  { valor: '15-21', label: '3ª semana (dias 15 a 21)', inicio: 15, fim: 21 },
  { valor: '22-31', label: 'Última semana (22 ao fim do mês)', inicio: 22, fim: 31 },
]

export const STATUS_EXPERIMENTAL = {
  PENDENTE: { label: 'Aguardando', tom: 'warn' },
  CONFIRMADA: { label: 'Confirmada', tom: 'brand' },
  COMPARECEU: { label: 'Veio', tom: 'ok' },
  FALTOU: { label: 'Não veio', tom: 'danger' },
  CANCELADA: { label: 'Cancelada', tom: undefined },
}

/** O que o visitante conta sobre si ao pedir a aula experimental. */
export const EXPERIENCIAS = [
  { valor: 'NUNCA', label: 'Nunca treinei' },
  { valor: 'JA_TREINOU', label: 'Já treinei' },
  { valor: 'TREINA', label: 'Treino atualmente' },
]

export const EXPERIENCIA_MAP = Object.fromEntries(EXPERIENCIAS.map((e) => [e.valor, e]))

/** As três etapas de um treino, na ordem em que acontecem. */
export const ETAPAS_TREINO = [
  {
    valor: 'AQUECIMENTO',
    label: 'Aquecimento',
    plural: 'Aquecimentos',
    cor: '#f59e0b',
    tom: 'warn',
    descricao: 'Preparo do corpo: mobilidade, deslocamentos, drills de entrada.',
  },
  {
    valor: 'TECNICA',
    label: 'Técnica',
    plural: 'Técnicas',
    cor: '#e5342a',
    tom: 'brand',
    descricao: 'O conteúdo da aula: posições, passagens, finalizações, raspagens.',
  },
  {
    valor: 'SPARRING',
    label: 'Sparring',
    plural: 'Sparrings',
    cor: '#3b82f6',
    tom: 'info',
    descricao: 'Treino livre ou situacional, com os formatos e tempos de luta.',
  },
]

export const ETAPA_TREINO_MAP = Object.fromEntries(ETAPAS_TREINO.map((e) => [e.valor, e]))

export const STATUS_GERAL = ['ATIVO', 'INATIVO', 'PENDENTE', 'SUSPENSO']
export const PERIODICIDADES = ['MENSAL', 'TRIMESTRAL', 'SEMESTRAL', 'ANUAL', 'AVULSO']
export const FORMAS_PAGAMENTO = [
  'PIX',
  'DINHEIRO',
  'CARTAO_CREDITO',
  'CARTAO_DEBITO',
  'BOLETO',
  'TRANSFERENCIA',
  'OUTRO',
]
export const FORMA_PAGAMENTO_LABEL = {
  PIX: 'Pix',
  DINHEIRO: 'Dinheiro',
  CARTAO_CREDITO: 'Cartão de crédito',
  CARTAO_DEBITO: 'Cartão de débito',
  BOLETO: 'Boleto',
  TRANSFERENCIA: 'Transferência',
  OUTRO: 'Outro',
}

export const UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT',
  'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
]

/* ------------------------------ Permissões ------------------------------ */

const MATRIZ = {
  // criar academia é do gestor do sistema e do dono de rede
  criarAcademia: ['ADM', 'MESTRE_ADM'],
  editarAcademia: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  excluirAcademia: ['ADM', 'MESTRE_ADM'],
  verTodasAcademias: ['ADM'],
  gerenciarFiliais: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  gerenciarEquipe: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  gerenciarAlunos: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
  gerenciarHorarios: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
  // o acervo é da academia; quem planeja a aula é quem dá aula
  gerenciarTecnicas: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
  // a catraca (controle de acesso) é configuração da academia: da direção
  gerenciarCatracas: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  // mexe na configuração do equipamento, com a senha dele
  conectarCatraca: ['ADM', 'MESTRE_ADM'],
  planejarTreino: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR'],
  // o check-in é do próprio aluno; a equipe apenas consulta e ajusta
  verPresencas: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR'],
  // conferir é mais estreito que lançar: o instrutor ajuda na aula, mas quem
  // fecha o registro — e depois exclui o que já foi fechado — é o professor
  aprovarPresenca: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
  graduar: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
  graduarFaixaPreta: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  // conceder é uma coisa; mexer no que já foi concedido é da direção
  corrigirGraduacao: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  // a régua de check-ins por grau vale para a academia inteira: é da direção
  // (a mesma de pode_gerir_academia, que salvar_matriz_graduacao confere)
  gerenciarMatrizGraduacao: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  verFinanceiro: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
  // o caixa (entradas, saídas, custos fixos e projeção) segue o financeiro:
  // lê quem cuida do dinheiro, lança a direção (as policies repetem)
  verCaixa: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
  // Check-in Class: quem dá aula registra a aula dada (o instrutor não entra);
  // quem aprova é o dono da rede — ninguém aprova a própria conta
  registrarAulaDada: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
  aprovarAulaDada: ['ADM', 'MESTRE_ADM'],
  gerenciarValorAula: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  gerenciarFinanceiro: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  gerenciarPlanos: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  // o aviso vira pop-up que só sai com a confirmação: é da direção (a policy repete)
  publicarAviso: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  // publicar produtos e tratar os pedidos da loja (a policy repete)
  gerenciarLoja: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  // abrir o tatame a visitantes: a direção e o professor (a policy repete)
  publicarTreinoLivre: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
  gerarConvite: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
  // tratar o pedido é da equipe toda; apagar os dados de contato (um pedido de
  // remoção, pela LGPD) é da direção — a mesma regra da policy de delete
  excluirExperimental: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  // dizer ao aluno como está o desempenho dele: de quem conduz o treino. O
  // instrutor fica de fora — a mesma lista de `graduar` (a policy repete)
  darFeedback: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
  // mexer no que JÁ foi dito é da direção — o professor corrige só o dele, e
  // quem decide isso é a policy (autor_id = auth.uid() ou pode_gerir_academia)
  corrigirFeedback: ['ADM', 'MESTRE_ADM', 'MESTRE'],
  // abrir a ficha de saúde e o contato de emergência de um aluno. É de quem
  // está no tatame — o instrutor entra, porque é ele quem socorre. Toda
  // leitura fica registrada (ficha_sensivel, no banco), e a função repete a
  // regra: aqui é só a tela que se esconde.
  verFichaSensivel: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR'],
}

/** `pode('criarAcademia', perfil)` → boolean */
export function pode(acao, role) {
  const permitidos = MATRIZ[acao]
  if (!permitidos) return false
  return permitidos.includes(role)
}

/**
 * Quem pode a ação, como lista. É o que o menu e as rotas usam para se
 * esconder — assim a tela some e a URL fecha pela MESMA regra da matriz, em
 * vez de três listas copiadas que um dia discordam.
 */
export const quemPode = (acao) => MATRIZ[acao] ?? []

export const ACOES = Object.keys(MATRIZ)

/* ===========================================================================
 * LGPD — quem responde pelos dados, e qual texto está valendo
 *
 * PREENCHA ANTES DE COLOCAR NO AR. A lei exige que o titular saiba QUEM trata
 * os dados dele e como falar com essa pessoa (arts. 9º, I e V, e 41). Nada
 * aqui pode ser adivinhado pelo sistema: são o nome da empresa, o CNPJ e o
 * contato do encarregado. Enquanto estiverem em branco, a página de
 * privacidade mostra um aviso no lugar — visível, de propósito.
 * ======================================================================== */
export const CONTROLADOR = {
  // Quem opera o GJITSU. Pessoa física: o nome completo basta. Virando
  // empresa, troque pela razão social e preencha o CNPJ.
  nome: 'Leonardo Ferreira de Souza Santos',
  // CNPJ só existe para pessoa jurídica; em branco, a página simplesmente não
  // o mostra. CPF NÃO entra aqui: esta página é pública, e a lei pede contato
  // do controlador (art. 9º, I), não o documento dele.
  cnpj: '',
  // Endereço completo. Opcional para quem opera como pessoa física — o
  // canal de contato é o e-mail abaixo, e endereço residencial em página
  // aberta é exposição sem contrapartida.
  endereco: '',
  encarregado: 'Leonardo Ferreira de Souza Santos',
  // por onde o titular exerce os direitos do art. 18. Prazo de resposta: 15 dias
  email: 'leonardo_fsantos@hotmail.com',
}

/**
 * Versão do texto de privacidade e dos termos.
 *
 * É o que vai gravado em cada consentimento. Mudou o texto de um jeito que
 * altere o que se faz com o dado, suba a versão: o app volta a pedir o aceite
 * de todo mundo, e o registro antigo continua provando o que valia antes.
 * Correção de vírgula não é versão nova.
 */
export const TERMOS_VERSAO = '1.0'

/** Data da versão acima, como aparece no rodapé da página. */
export const TERMOS_DATA = '2026-09-20'
