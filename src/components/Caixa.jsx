import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Plus,
  Repeat,
  Scale,
  Trash2,
  TrendingUp,
  TriangleAlert,
  Wallet,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import {
  CATEGORIAS_ENTRADA,
  CATEGORIAS_SAIDA,
  FORMAS_PAGAMENTO,
  FORMA_PAGAMENTO_LABEL,
  MESES_PERIODICIDADE,
  rotuloCategoria,
} from '../lib/constants'
import { competencia, data, hojeISO, moeda, numero } from '../lib/format'
import {
  Alert,
  Avatar,
  Badge,
  Belt,
  Button,
  Card,
  CardHead,
  Empty,
  Input,
  Loading,
  Modal,
  Select,
  Stat,
  Switch,
  TableWrap,
  Textarea,
} from './ui'

/*
 * O CAIXA da academia.
 *
 * As mensalidades continuam sendo a receita recorrente e vivem na aba
 * Controle; aqui entra o resto do dinheiro — entradas avulsas, custo fixo e
 * custo variável — e a leitura que junta os dois lados.
 *
 * O relatório é por CAIXA: conta quando o dinheiro entrou ou saiu. Por isso o
 * lançamento em aberto aparece como "a pagar" e não como despesa do mês.
 */

const MES_ATUAL = () => hojeISO().slice(0, 7)

/** Primeiro e último dia do mês 'AAAA-MM'. */
function periodoDoMes(mes) {
  const [ano, m] = mes.split('-').map(Number)
  const ultimo = new Date(ano, m, 0).getDate()
  return { de: `${mes}-01`, ate: `${mes}-${String(ultimo).padStart(2, '0')}` }
}

/** ['a', 'b', 'c'] → 'a, b e c' */
const listar = (xs) =>
  xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`

/** O dia de vencimento dentro do mês aberto, no formato do <input type="date">. */
const diaDoMes = (mes, dia) =>
  `${mes}-${String(Math.min(Math.max(Number(dia) || 10, 1), 28)).padStart(2, '0')}`

const vazio = (tipo, mes) => ({
  tipo,
  natureza: tipo === 'SAIDA' ? 'FIXO' : 'VARIAVEL',
  categoria: tipo === 'SAIDA' ? 'ALUGUEL' : 'MATRICULA',
  descricao: '',
  valor: '',
  filial_id: '',
  // o custo fixo cadastrado a que esta saída corresponde; vazio = saída avulsa
  recorrente_id: '',
  // de quem é: na entrada de MENSALIDADE e na de MATRÍCULA
  aluno_id: '',
  // só na entrada de MENSALIDADE: por qual plano e — separado da data do
  // recebimento — QUAL MÊS está sendo pago. Começa no mês aberto na
  // tela, que é o caso comum; antecipação e retroativo mudam daqui.
  plano_id: '',
  vigencia: mes,
  // editando: o recebimento que este vai substituir
  substitui: null,
  competencia: `${mes}-01`,
  vencimento: `${mes}-10`,
  pago_em: '',
  forma_pagamento: 'PIX',
  observacao: '',
})

const fixoVazio = () => ({
  tipo: 'SAIDA',
  natureza: 'FIXO',
  categoria: 'ALUGUEL',
  descricao: '',
  valor: '',
  filial_id: '',
  dia_vencimento: 10,
  inicio: hojeISO(),
  fim: '',
  ativo: true,
})

export default function Caixa({ academiaId, podeGerir }) {
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const [secao, setSecao] = useState('movimento')
  const [mes, setMes] = useState(MES_ATUAL)
  const [filial, setFilial] = useState('')
  const [filiais, setFiliais] = useState([])
  // quem paga e o que se cobra: só a entrada de mensalidade usa
  const [membros, setMembros] = useState([])
  const [planos, setPlanos] = useState([])
  const [resumo, setResumo] = useState(null)
  // o mês INTEIRO, sem recorte de unidade: a lista da tela é um filtro disso,
  // mas o modal precisa enxergar o mês todo para saber se um custo fixo já foi
  // lançado — inclusive quando ele é de uma unidade que o filtro esconde
  const [lancamentosMes, setLancamentosMes] = useState([])
  // as mensalidades pagas no mês. Não são lançamentos — não existe linha em
  // `lancamentos` para elas —, mas são dinheiro que entrou, e o caixa precisa
  // mostrá-las. Entram só na LISTA; os totais seguem vindo da RPC, que já as
  // conta uma vez (é por isso que gravar um lançamento seria contar duas).
  const [mensMes, setMensMes] = useState([])
  const [fixos, setFixos] = useState([])
  const [projecao, setProjecao] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [form, setForm] = useState(null)
  const [modalFixo, setModalFixo] = useState(null)
  const [salvando, setSalvando] = useState(false)

  const { de, ate } = useMemo(() => periodoDoMes(mes), [mes])

  useEffect(() => {
    if (!academiaId) return
    let cancelado = false

    Promise.all([
      supabase.from('filiais').select('id, nome').eq('academia_id', academiaId).order('nome'),
      // a lista de integrantes da entrada de mensalidade: quem paga é pessoa,
      // não unidade. Vem todo mundo, porque professor também pode ter plano.
      supabase
        .from('vw_membros_academia')
        .select('user_id, nome, role, avatar_url, faixa, graus')
        .eq('academia_id', academiaId)
        .eq('status', 'ATIVO')
        .order('nome'),
      supabase
        .from('planos')
        .select('id, nome, valor, periodicidade')
        .eq('academia_id', academiaId)
        .eq('status', 'ATIVO')
        .order('nome'),
    ]).then(([f, m, p]) => {
      if (cancelado) return
      setFiliais(f.data ?? [])
      setMembros(m.data ?? [])
      setPlanos(p.data ?? [])
    })

    return () => { cancelado = true }
  }, [academiaId])

  const carregar = useCallback(async () => {
    if (!academiaId) return
    setCarregando(true)

    const filtroFilial = filial || null

    const [r, l, f, p, me] = await Promise.all([
      supabase.rpc('resumo_financeiro', {
        p_academia: academiaId, p_de: de, p_ate: ate, p_filial: filtroFilial,
      }),
      supabase
        .from('lancamentos')
        .select('*, filial:filiais(nome)')
        .eq('academia_id', academiaId)
        .eq('competencia', de)
        .order('vencimento', { nullsFirst: false })
        .limit(500),
      supabase
        .from('lancamentos_recorrentes')
        .select('*, filial:filiais(nome)')
        .eq('academia_id', academiaId)
        .order('descricao'),
      supabase.rpc('projecao_financeira', {
        p_academia: academiaId, p_meses: 6, p_filial: filtroFilial,
      }),
      // filtra pelas unidades da academia: a RLS de mensalidades libera todas
      // as filiais cujo financeiro a pessoa cuida, e sem este recorte o caixa
      // de uma academia mostraria a mensalidade de outra. Na primeira volta
      // `filiais` ainda está vazio e a consulta é pulada — quando ele chega,
      // o próprio `carregar` roda de novo (está nas dependências).
      filiais.length
        ? supabase
            .from('mensalidades')
            .select(
              'id, aluno_id, valor, valor_pago, pago_em, competencia, filial_id, forma_pagamento,' +
                ' observacao, recebimento_id, plano_id, aluno:profiles(nome), filial:filiais(nome)',
            )
            .in('filial_id', filiais.map((f) => f.id))
            .eq('status', 'PAGA')
            .gte('pago_em', de)
            .lte('pago_em', ate)
            .order('pago_em')
            .limit(500)
        : Promise.resolve({ data: [] }),
    ])

    if (r.error) toastErro(traduzErro(r.error))
    setResumo(r.error ? null : r.data)
    setLancamentosMes(l.data ?? [])
    setFixos(f.data ?? [])
    setProjecao(p.data ?? [])
    setMensMes(me.data ?? [])
    setCarregando(false)
  }, [academiaId, de, ate, filial, filiais, toastErro])

  useEffect(() => { carregar() }, [carregar])

  /* ------------------------------ ações ------------------------------- */

  /*
   * Liga a saída a um custo fixo cadastrado — é isto que faz o REALIZADO
   * sobrepor o projetado na aba Projeção.
   *
   * Se aquele custo já tem lançamento no mês (lançado por outra mão, ou vindo
   * de um mês gerado em lote numa versão anterior), não nasce um segundo: o
   * banco recusaria pelo índice único (recorrente_id, competência), e duas
   * linhas para o mesmo aluguel
   * seriam despesa dobrada. O modal passa a EDITAR o que já existe, que é
   * justamente onde o valor real deve entrar.
   */
  function escolherFixo(id) {
    if (!id) return setForm({ ...form, recorrente_id: '' })

    const fixo = fixos.find((f) => f.id === id)
    if (!fixo) return

    const existente = lancamentoDoFixo(id)
    if (existente) {
      setForm({
        ...existente,
        valor: String(existente.valor),
        filial_id: existente.filial_id ?? '',
        vencimento: existente.vencimento ?? '',
        pago_em: existente.pago_em ?? '',
        forma_pagamento: existente.forma_pagamento ?? 'PIX',
        observacao: existente.observacao ?? '',
      })
      return sucesso(
        'Este custo fixo já tem lançamento neste mês: você está editando o que existe, para informar quanto foi de verdade.',
      )
    }

    setForm({
      ...form,
      recorrente_id: id,
      descricao: form.descricao?.trim() ? form.descricao : fixo.descricao,
      categoria: fixo.categoria,
      natureza: fixo.natureza,
      filial_id: fixo.filial_id ?? '',
      // o valor do cadastro entra como PONTO DE PARTIDA — é a estimativa, e o
      // esperado é que seja trocado pelo que veio na conta
      valor: form.valor || String(fixo.valor),
      vencimento: form.vencimento || diaDoMes(mes, fixo.dia_vencimento),
    })
  }

  /* Escolheu o plano: o valor dele é o que se espera receber. */
  function escolherPlano(id) {
    const plano = planos.find((p) => p.id === id)
    setForm({ ...form, plano_id: id, valor: plano ? String(plano.valor) : form.valor })
  }

  /*
   * A entrada de MENSALIDADE não vira lançamento: vira mensalidade.
   *
   * O caixa soma as mensalidades pagas E os lançamentos de entrada — gravar
   * nos dois lugares contaria o mesmo dinheiro duas vezes. Escrevendo em
   * mensalidades, a receita entra uma vez só, o controle de mensalidades fica
   * automático e é ele que libera o check-in (public.aluno_em_dia).
   */
  /*
   * Editar um recebimento é reabrir o modal como ele foi preenchido e gravar
   * por cima: o banco desfaz o anterior e refaz, numa transação só. Sem isso,
   * corrigir um trimestral significaria caçar três meses na mão.
   */
  function editarRecebimento(l) {
    setForm({
      ...vazio('ENTRADA', mes),
      categoria: 'MENSALIDADE',
      aluno_id: l.aluno_id ?? '',
      plano_id: l.plano_id ?? '',
      vigencia: String(l.competencia ?? '').slice(0, 7),
      valor: String(l.valor ?? ''),
      pago_em: l.pago_em ?? '',
      forma_pagamento: l.forma_pagamento ?? 'PIX',
      observacao: l.observacao ?? '',
      // o grupo, quando o mês foi recebido por aqui; senão, a própria linha
      substitui: l.recebimento_id ?? l.mensalidade_id,
    })
  }

  async function excluirRecebimento(l) {
    const ok = await confirmar({
      titulo: 'Excluir este recebimento?',
      item: `${l.descricao} — ${moeda(l.valor)}`,
      mensagem:
        'Os meses cobertos voltam a ficar em aberto. O que existia só por causa deste pagamento é apagado, e o aluno deixa de estar em dia por ele.',
      confirmar: 'Excluir',
    })
    if (!ok) return

    const { error } = await supabase.rpc('excluir_recebimento', {
      p_recebimento: l.recebimento_id ?? l.mensalidade_id,
    })
    if (error) return toastErro(traduzErro(error))
    sucesso('Recebimento desfeito.')
    carregar()
  }

  async function receberMensalidade() {
    if (!form.aluno_id) return toastErro('Escolha de quem é a mensalidade.')
    if (!form.plano_id) return toastErro('Escolha o plano: é ele que diz quantos meses o pagamento cobre.')
    if (!form.vigencia) return toastErro('Informe o início da vigência: é ele que diz qual mês está sendo pago.')
    if (!form.pago_em) return toastErro('Informe a data em que você recebeu o valor.')
    // zero é válido aqui, e só aqui: é a mensalidade do bolsista integral. O
    // campo vazio continua sendo erro — "não informou" não é "informou zero".
    const valorInformado = String(form.valor ?? '').trim()
    if (valorInformado === '' || !Number.isFinite(Number(valorInformado)) || Number(valorInformado) < 0) {
      return toastErro('Informe o valor recebido. Pode ser 0 — é o caso do bolsista integral.')
    }

    setSalvando(true)
    const { data: r, error } = await supabase.rpc('receber_mensalidade', {
      p_academia: academiaId,
      p_aluno: form.aluno_id,
      p_plano: form.plano_id,
      p_pago_em: form.pago_em,
      p_valor: Number(form.valor),
      // a vigência: o mês pago, que pode não ser o do recebimento
      p_competencia: `${form.vigencia}-01`,
      p_forma: form.forma_pagamento || null,
      p_observacao: form.observacao?.trim() || null,
      // editando: o banco desfaz este antes de gravar o novo
      p_substitui: form.substitui ?? null,
    })
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    /*
     * CONFERE O QUE FICOU GRAVADO, e não o que a função disse ter feito.
     *
     * Uma cobertura que não se materializa é invisível: os meses seguintes
     * simplesmente não ficam verdes no Controle, e não há nada na tela que
     * explique por quê — some sem erro, sem aviso, sem rastro. Aqui as linhas
     * do recebimento são relidas da tabela e os meses saem pelo NOME. Se vier
     * um só quando deveriam vir três, isso aparece na hora, com todas as letras.
     */
    const meses = Number(r?.meses) || 0
    const { data: gravadas } = r?.recebimento
      ? await supabase
          .from('mensalidades')
          .select('competencia')
          .eq('recebimento_id', r.recebimento)
          .order('competencia')
      : { data: null }
    const nomes = (gravadas ?? []).map((m) => competencia(m.competencia))

    setForm(null)
    carregar()

    // função antiga no banco: ela nem agrupa o recebimento, então não tem como
    // cobrir mês nenhum além do primeiro
    if (!r?.recebimento) {
      return toastErro(
        'O valor entrou, mas a função receber_mensalidade do seu Supabase é de uma versão anterior:'
          + ' ela não agrupa os meses cobertos. Rode o sql/schema.sql inteiro no Supabase para o'
          + ' trimestral, o semestral e o anual passarem a cobrir os meses seguintes.',
      )
    }

    if (nomes.length < meses) {
      return toastErro(
        `O banco informou cobrir ${meses} mês(es), mas gravou ${nomes.length}.`
          + ' Rode o sql/schema.sql inteiro no Supabase e lance de novo.',
      )
    }

    sucesso(
      `Mensalidade recebida: ${moeda(r?.valor)}. `
        + `${nomes.length > 1 ? 'Meses pagos' : 'Mês pago'}: ${listar(nomes)}.`,
    )
  }

  async function salvarLancamento(e) {
    e.preventDefault()

    // a mensalidade tem caminho próprio, e é o único que não grava lançamento
    if (form.tipo === 'ENTRADA' && form.categoria === 'MENSALIDADE') {
      return receberMensalidade()
    }

    // matrícula antiga, de antes deste campo, continua editável sem a pessoa
    if (ehMatricula && !form.id && !form.aluno_id) return toastErro('Escolha de quem é a matrícula.')
    if (!form.descricao.trim()) return toastErro('Descreva o lançamento.')
    if (!(Number(form.valor) > 0)) return toastErro('Informe um valor maior que zero.')

    const payload = {
      academia_id: academiaId,
      filial_id: form.filial_id || null,
      // é o que liga o realizado ao custo cadastrado na projeção
      recorrente_id: form.recorrente_id || null,
      tipo: form.tipo,
      natureza: form.natureza,
      categoria: form.categoria,
      descricao: form.descricao.trim(),
      valor: Number(form.valor),
      competencia: form.competencia,
      vencimento: form.vencimento || null,
      pago_em: form.pago_em || null,
      forma_pagamento: form.pago_em ? form.forma_pagamento : null,
      observacao: form.observacao?.trim() || null,
    }
    // Só vai quando há o que gravar (ou limpar): um banco onde o schema novo
    // ainda não rodou não tem a coluna, e as outras entradas e saídas não
    // podem parar por causa dela.
    if (ehMatricula && form.aluno_id) payload.aluno_id = form.aluno_id
    else if (form.id && form.aluno_id) payload.aluno_id = null

    setSalvando(true)
    const { error } = form.id
      ? await supabase.from('lancamentos').update(payload).eq('id', form.id)
      : await supabase.from('lancamentos').insert(payload)
    setSalvando(false)
    if (error?.code === 'PGRST204') {
      return toastErro('O banco ainda não guarda de quem é a matrícula. Rode o sql/schema.sql inteiro no Supabase e salve de novo.')
    }
    if (error) return toastErro(traduzErro(error))

    sucesso(form.id ? 'Lançamento atualizado.' : 'Lançamento registrado.')
    setForm(null)
    carregar()
  }

  async function baixar(l) {
    const { error } = await supabase
      .from('lancamentos')
      .update({ pago_em: hojeISO(), forma_pagamento: l.forma_pagamento ?? 'PIX' })
      .eq('id', l.id)
    if (error) return toastErro(traduzErro(error))
    sucesso(l.tipo === 'SAIDA' ? 'Pagamento registrado.' : 'Recebimento registrado.')
    carregar()
  }

  async function excluirLancamento(l) {
    const ok = await confirmar({
      titulo: 'Excluir este lançamento?',
      item: `${l.descricao} — ${moeda(l.valor)}`,
      confirmar: 'Excluir',
    })
    if (!ok) return
    const { error } = await supabase.from('lancamentos').delete().eq('id', l.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Lançamento excluído.')
    carregar()
  }

  async function salvarFixo(e) {
    e.preventDefault()
    if (!modalFixo.descricao.trim()) return toastErro('Descreva o custo.')
    if (!(Number(modalFixo.valor) > 0)) return toastErro('Informe um valor maior que zero.')

    const payload = {
      academia_id: academiaId,
      filial_id: modalFixo.filial_id || null,
      tipo: modalFixo.tipo,
      natureza: modalFixo.natureza,
      categoria: modalFixo.categoria,
      descricao: modalFixo.descricao.trim(),
      valor: Number(modalFixo.valor),
      dia_vencimento: Number(modalFixo.dia_vencimento) || 10,
      inicio: modalFixo.inicio,
      fim: modalFixo.fim || null,
      ativo: modalFixo.ativo,
    }

    setSalvando(true)
    const { error } = modalFixo.id
      ? await supabase.from('lancamentos_recorrentes').update(payload).eq('id', modalFixo.id)
      : await supabase.from('lancamentos_recorrentes').insert(payload)
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso(modalFixo.id ? 'Custo atualizado.' : 'Custo cadastrado.')
    setModalFixo(null)
    carregar()
  }

  async function excluirFixo(f) {
    const ok = await confirmar({
      titulo: 'Excluir este custo fixo?',
      item: `${f.descricao} — ${moeda(f.valor)}/mês`,
      mensagem: 'Os lançamentos que já foram gerados nos meses anteriores continuam no caixa.',
      confirmar: 'Excluir',
    })
    if (!ok) return
    const { error } = await supabase.from('lancamentos_recorrentes').delete().eq('id', f.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Custo fixo excluído.')
    carregar()
  }

  /* ------------------------------ leitura ----------------------------- */

  const fixoMensal = useMemo(
    () => fixos.filter((f) => f.ativo && f.tipo === 'SAIDA').reduce((s, f) => s + Number(f.valor), 0),
    [fixos],
  )

  /*
   * A lista da tela: o recorte por unidade do mês inteiro, com as mensalidades
   * pagas no meio.
   *
   * Elas são montadas aqui — não há `lancamento` por trás —, mas se editam e
   * se excluem como as outras linhas: o que muda é o caminho. Em vez de
   * escrever em `lancamentos`, a edição refaz o recebimento e a exclusão o
   * desfaz (public.receber_mensalidade e public.excluir_recebimento). Só o
   * "Baixar" não aparece: mensalidade nesta lista é, por definição, já paga.
   *
   * Mês coberto por um pagamento trimestral fica de fora: ele vale R$ 0, o
   * dinheiro entrou uma vez só no primeiro mês, e uma linha de zero no caixa
   * seria ruído — o mês aparece pago é na grade do controle.
   */
  const lancamentos = useMemo(() => {
    /*
     * Quem representa o recebimento na lista é a linha do PRIMEIRO mês do
     * grupo — e ela entra mesmo valendo R$ 0,00, porque esse é o bolsista
     * integral. Os meses cobertos continuam de fora: o dinheiro entrou uma vez
     * só, e uma linha zerada por mês coberto seria ruído.
     *
     * Linha sem grupo (o "Baixar" da aba Mensalidades, ou um banco anterior ao
     * recebimento_id) segue a regra antiga: só aparece se moveu dinheiro.
     */
    const cabeca = new Map()
    for (const m of mensMes) {
      if (!m.recebimento_id) continue
      const atual = cabeca.get(m.recebimento_id)
      if (!atual || String(m.competencia) < String(atual)) cabeca.set(m.recebimento_id, m.competencia)
    }

    const doMes = mensMes
      .filter((m) =>
        m.recebimento_id
          ? cabeca.get(m.recebimento_id) === m.competencia
          : Number(m.valor_pago ?? m.valor) > 0,
      )
      .map((m) => ({
        id: `mensalidade-${m.id}`,
        origem: 'MENSALIDADE',
        tipo: 'ENTRADA',
        categoria: 'MENSALIDADE',
        descricao: `Mensalidade · ${m.aluno?.nome ?? 'aluno'}`,
        competencia: m.competencia,
        valor: m.valor_pago ?? m.valor,
        filial_id: m.filial_id,
        filial: m.filial,
        pago_em: m.pago_em,
        // o que a edição precisa para reabrir o modal como ele foi preenchido.
        // `recebimento_id` nulo = mês quitado por outro caminho (o "Baixar" da
        // aba Mensalidades, ou um banco anterior ao grupo): aí o que se desfaz
        // é a própria linha, e é para isso que o id dela vai junto.
        aluno_id: m.aluno_id,
        plano_id: m.plano_id,
        forma_pagamento: m.forma_pagamento,
        observacao: m.observacao,
        recebimento_id: m.recebimento_id,
        mensalidade_id: m.id,
      }))

    return [...lancamentosMes, ...doMes]
      .filter((x) => !filial || x.filial_id === filial)
      // o mês lido em ordem: cada linha na data que a move (recebida/paga) ou,
      // em aberto, na data em que vence
      .sort((a, b) => (a.pago_em ?? a.vencimento ?? '').localeCompare(b.pago_em ?? b.vencimento ?? ''))
  }, [lancamentosMes, mensMes, filial])

  // os custos cadastrados que podem receber um realizado neste mês: saída,
  // ativos e com o período cobrindo a competência aberta
  const fixosSaida = useMemo(
    () =>
      fixos.filter(
        (f) => f.ativo && f.tipo === 'SAIDA' && f.inicio <= ate && (!f.fim || f.fim >= de),
      ),
    [fixos, de, ate],
  )

  // o lançamento deste custo fixo no mês aberto (o índice único do banco
  // garante no máximo um por modelo e competência)
  function lancamentoDoFixo(id) {
    return lancamentosMes.find((l) => l.recorrente_id === id) ?? null
  }

  // a entrada de mensalidade tem campos próprios e não grava lançamento
  const ehMensalidade = form?.tipo === 'ENTRADA' && form?.categoria === 'MENSALIDADE'
  const ehMatricula = form?.tipo === 'ENTRADA' && form?.categoria === 'MATRICULA'

  // foto e graduação junto do nome: numa academia com três "João Silva", o nome
  // sozinho não diz quem é
  const opcoesPessoas = useMemo(
    () =>
      membros.map((m) => ({
        value: m.user_id,
        label: m.nome,
        conteudo: (
          <span className="sel-pessoa">
            <Avatar nome={m.nome} url={m.avatar_url} size="sm" />
            <span className="sel-pessoa-txt">
              <span className="truncate">{m.nome}</span>
              {m.faixa
                ? <Belt faixa={m.faixa} graus={m.graus ?? 0} />
                : <span className="person-meta">Sem graduação</span>}
            </span>
          </span>
        ),
      })),
    [membros],
  )
  const nomePorId = useMemo(() => new Map(membros.map((m) => [m.user_id, m.nome])), [membros])

  const planoEscolhido = planos.find((p) => p.id === form?.plano_id)
  const mesesCobertos = MESES_PERIODICIDADE[planoEscolhido?.periodicidade] ?? 1

  /*
   * Quais meses este pagamento vai deixar pagos, pelo nome.
   *
   * Dizer "cobre 3 meses" não denuncia nada quando o plano está cadastrado com
   * a periodicidade errada — o nome do plano pode ser "Trimestral" e o campo,
   * MENSAL. Nomear os meses denuncia, e antes de salvar: ou aparecem os três,
   * ou aparece um só e a conversa acontece aqui, e não no controle depois.
   */
  const cobertura = useMemo(() => {
    const [ano, m] = String(form?.vigencia ?? '').split('-').map(Number)
    if (!ano || !m) return []
    return Array.from({ length: mesesCobertos }, (_, i) => {
      const somado = m - 1 + i
      return `${ano + Math.floor(somado / 12)}-${String((somado % 12) + 1).padStart(2, '0')}-01`
    })
  }, [form?.vigencia, mesesCobertos])

  const categorias = form?.tipo === 'ENTRADA' ? CATEGORIAS_ENTRADA : CATEGORIAS_SAIDA
  const categoriasFixo = modalFixo?.tipo === 'ENTRADA' ? CATEGORIAS_ENTRADA : CATEGORIAS_SAIDA

  if (carregando && !resumo) return <Loading texto="Carregando o caixa…" />

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row">
        <Input
          type="month"
          aria-label="Mês"
          value={mes}
          onChange={(e) => setMes(e.target.value || MES_ATUAL())}
          style={{ maxWidth: 170 }}
        />
        <Select
          aria-label="Unidade"
          value={filial}
          onChange={(e) => setFilial(e.target.value)}
          style={{ maxWidth: 220 }}
        >
          <option value="">Todas as unidades</option>
          {filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
        </Select>
        <div className="segmented" style={{ marginLeft: 'auto' }}>
          {[
            { v: 'movimento', l: 'Movimento' },
            { v: 'fixos', l: 'Custos fixos' },
            { v: 'projecao', l: 'Projeção' },
          ].map((s) => (
            <button key={s.v} className={secao === s.v ? 'active' : ''} onClick={() => setSecao(s.v)}>
              {s.l}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-stats">
        <Stat
          label="Entradas"
          value={moeda(resumo?.entradas ?? 0)}
          icon={ArrowUpRight}
          tom="ok"
          foot={`Mensalidades ${moeda(resumo?.mensalidades ?? 0)} · avulsas ${moeda(resumo?.entradas_avulsas ?? 0)}`}
        />
        <Stat
          label="Saídas"
          value={moeda(resumo?.saidas ?? 0)}
          icon={ArrowDownRight}
          tom="danger"
          foot={`Fixo ${moeda(resumo?.saidas_fixas ?? 0)} · variável ${moeda(resumo?.saidas_variaveis ?? 0)}`}
        />
        <Stat
          label="Saldo do mês"
          value={moeda(resumo?.saldo ?? 0)}
          icon={Scale}
          tom={(resumo?.saldo ?? 0) >= 0 ? 'accent' : 'danger'}
          foot={competencia(de)}
        />
        <Stat
          label="A receber / a pagar"
          value={`${moeda(resumo?.a_receber ?? 0)}`}
          icon={TriangleAlert}
          tom={(resumo?.a_pagar ?? 0) > 0 ? 'warn' : 'info'}
          foot={`A pagar ${moeda(resumo?.a_pagar ?? 0)} neste mês`}
        />
      </div>

      {secao === 'movimento' && (
        <>
          {(resumo?.por_filial?.length ?? 0) > 0 && (
            <Card>
              <CardHead title="Por unidade" subtitle="Entradas, saídas e saldo de cada unidade no mês" />
              <TableWrap>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Unidade</th>
                      <th className="num">Entradas</th>
                      <th className="num">Saídas</th>
                      <th className="num">Saldo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resumo.por_filial.map((f) => (
                      <tr key={f.filial_id ?? 'academia'}>
                        <td data-label="Unidade">
                          {f.filial_nome ?? <span className="dim">Academia (sem unidade)</span>}
                        </td>
                        <td data-label="Entradas" className="num">{moeda(f.entradas)}</td>
                        <td data-label="Saídas" className="num">{moeda(f.saidas)}</td>
                        <td data-label="Saldo" className="num">
                          <b style={{ color: Number(f.saldo) >= 0 ? 'var(--ok)' : 'var(--danger)' }}>
                            {moeda(f.saldo)}
                          </b>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Card>
          )}

          <Card>
            <CardHead title="Lançamentos do mês" subtitle={competencia(de)}>
              {podeGerir && (
                <>
                  <Button icon={Plus} onClick={() => setForm(vazio('ENTRADA', mes))}>Entrada</Button>
                  <Button variant="primary" icon={Plus} onClick={() => setForm(vazio('SAIDA', mes))}>Saída</Button>
                </>
              )}
            </CardHead>
            {lancamentos.length === 0 ? (
              <Empty icon={Wallet} title="Nenhum lançamento neste mês">
                {podeGerir
                  ? 'Lance as entradas e saídas do mês aqui. A saída que corresponde a um custo fixo cadastrado é ligada a ele no próprio modal — é assim que o realizado entra na projeção.'
                  : 'A direção ainda não lançou nada neste mês.'}
              </Empty>
            ) : (
              <TableWrap>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Descrição</th>
                      <th>Unidade</th>
                      <th>Categoria</th>
                      <th className="num">Valor</th>
                      <th>Situação</th>
                      {podeGerir && <th className="actions">Ações</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {lancamentos.map((l) => (
                      <tr key={l.id}>
                        <td data-label="Descrição">
                          <div className="person-name">{l.descricao}</div>
                          <div className="person-meta">
                            {l.origem === 'MENSALIDADE'
                              ? `Entrada · mensalidade de ${competencia(l.competencia)}`
                              : l.tipo === 'ENTRADA'
                                ? 'Entrada'
                                : `Saída · ${l.natureza === 'FIXO' ? 'fixo' : 'variável'}`}
                            {l.recorrente_id ? ' · recorrente' : ''}
                            {l.categoria === 'MATRICULA' && nomePorId.has(l.aluno_id) ? ` · ${nomePorId.get(l.aluno_id)}` : ''}
                          </div>
                        </td>
                        <td data-label="Unidade">
                          {l.filial?.nome ?? <span className="dim">Academia</span>}
                        </td>
                        <td data-label="Categoria">{rotuloCategoria(l.categoria)}</td>
                        <td data-label="Valor" className="num">
                          <b style={{ color: l.tipo === 'ENTRADA' ? 'var(--ok)' : 'var(--text)' }}>
                            {l.tipo === 'ENTRADA' ? '+' : '−'} {moeda(l.valor)}
                          </b>
                        </td>
                        <td data-label="Situação">
                          {l.pago_em ? (
                            <Badge tom="ok">
                              {l.tipo === 'ENTRADA' ? 'Recebido' : 'Pago'} {data(l.pago_em)}
                            </Badge>
                          ) : (
                            <Badge tom={l.vencimento && l.vencimento < hojeISO() ? 'danger' : undefined}>
                              {l.vencimento ? `vence ${data(l.vencimento)}` : 'em aberto'}
                            </Badge>
                          )}
                        </td>
                        {podeGerir && (
                          <td data-label="Ações" className="actions">
                            {/* a mensalidade se edita e se exclui como o resto
                                da lista — só por outro caminho: a edição refaz
                                o recebimento, a exclusão o desfaz. */}
                            <div className="row-tight" style={{ justifyContent: 'flex-end', gap: 6 }}>
                              {l.origem === 'MENSALIDADE' ? (
                                <>
                                  <Button size="sm" onClick={() => editarRecebimento(l)}>Editar</Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    icon={Trash2}
                                    onClick={() => excluirRecebimento(l)}
                                    style={{ color: '#fca5a5' }}
                                  />
                                </>
                              ) : (
                                <>
                                  {!l.pago_em && (
                                    <Button size="sm" icon={Check} onClick={() => baixar(l)}>Baixar</Button>
                                  )}
                                  <Button
                                    size="sm"
                                    onClick={() => setForm({
                                      ...l,
                                      valor: String(l.valor),
                                      filial_id: l.filial_id ?? '',
                                      vencimento: l.vencimento ?? '',
                                      pago_em: l.pago_em ?? '',
                                      forma_pagamento: l.forma_pagamento ?? 'PIX',
                                      observacao: l.observacao ?? '',
                                    })}
                                  >
                                    Editar
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    icon={Trash2}
                                    onClick={() => excluirLancamento(l)}
                                    style={{ color: '#fca5a5' }}
                                  />
                                </>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Card>

          {(resumo?.por_categoria?.length ?? 0) > 0 && (
            <Card>
              <CardHead title="Por categoria" subtitle="Para onde o dinheiro foi no mês" />
              <div className="card-body col" style={{ gap: 8 }}>
                {resumo.por_categoria.map((c) => (
                  <div key={`${c.tipo}-${c.categoria}`} className="row-tight" style={{ gap: 10 }}>
                    <Badge tom={c.tipo === 'ENTRADA' ? 'ok' : undefined}>{c.tipo === 'ENTRADA' ? 'Entrada' : 'Saída'}</Badge>
                    <span className="small" style={{ flex: 1, minWidth: 0 }}>{rotuloCategoria(c.categoria)}</span>
                    <b className="small">{moeda(c.total)}</b>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}

      {secao === 'fixos' && (
        <Card>
          <CardHead
            title="Custos fixos"
            subtitle={`${moeda(fixoMensal)} por mês em custos ativos`}
          >
            {podeGerir && (
              <Button variant="primary" icon={Plus} onClick={() => setModalFixo(fixoVazio())}>Novo custo fixo</Button>
            )}
          </CardHead>
          {fixos.length === 0 ? (
            <Empty icon={Repeat} title="Nenhum custo fixo cadastrado">
              Aluguel, folha, energia, internet, contador. Cadastre uma vez e lance todo mês com um clique.
            </Empty>
          ) : (
            <TableWrap>
              <table className="table">
                <thead>
                  <tr>
                    <th>Custo</th>
                    <th>Unidade</th>
                    <th className="num">Valor</th>
                    <th>Vence</th>
                    <th>Situação</th>
                    {podeGerir && <th className="actions">Ações</th>}
                  </tr>
                </thead>
                <tbody>
                  {fixos.map((f) => (
                    <tr key={f.id}>
                      <td data-label="Custo">
                        <div className="person-name">{f.descricao}</div>
                        <div className="person-meta">
                          {rotuloCategoria(f.categoria)} · {f.tipo === 'ENTRADA' ? 'entrada' : f.natureza === 'FIXO' ? 'custo fixo' : 'custo variável'}
                        </div>
                      </td>
                      <td data-label="Unidade">{f.filial?.nome ?? <span className="dim">Academia</span>}</td>
                      <td data-label="Valor" className="num">
                        {moeda(f.valor)}
                        {/* o que já foi lançado no mês aberto: é este valor que
                            vale na projeção, no lugar da estimativa acima */}
                        {lancamentoDoFixo(f.id) && (
                          <div className="person-meta">
                            realizado {moeda(lancamentoDoFixo(f.id).valor)}
                          </div>
                        )}
                      </td>
                      <td data-label="Vence">dia {f.dia_vencimento}</td>
                      <td data-label="Situação">
                        {f.ativo ? <Badge tom="ok">Ativo</Badge> : <Badge>Desligado</Badge>}
                        {f.fim && <div className="person-meta">até {data(f.fim)}</div>}
                      </td>
                      {podeGerir && (
                        <td data-label="Ações" className="actions">
                          <div className="row-tight" style={{ justifyContent: 'flex-end', gap: 6 }}>
                            <Button
                              size="sm"
                              onClick={() => setModalFixo({
                                ...f,
                                valor: String(f.valor),
                                filial_id: f.filial_id ?? '',
                                fim: f.fim ?? '',
                              })}
                            >
                              Editar
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={Trash2}
                              onClick={() => excluirFixo(f)}
                              style={{ color: '#fca5a5' }}
                            />
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      )}

      {secao === 'projecao' && (
        <Card>
          <CardHead
            title="Projeção dos próximos 6 meses"
            subtitle="Receita dos contratos ativos no ritmo de cada plano, menos os custos"
          />
          {projecao.length === 0 ? (
            <Empty icon={TrendingUp} title="Sem contratos ativos para projetar">
              A projeção usa os contratos ativos: crie um contrato para cada aluno pagante.
            </Empty>
          ) : (
            <>
              <TableWrap>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Mês</th>
                      <th className="num">Cobranças</th>
                      <th className="num">Receita prevista</th>
                      <th className="num">Custo fixo</th>
                      <th className="num">Variável (média)</th>
                      <th className="num">Saldo previsto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {projecao.map((p) => (
                      <tr key={p.mes}>
                        <td data-label="Mês" style={{ textTransform: 'capitalize' }}>{competencia(p.mes)}</td>
                        <td data-label="Cobranças" className="num">{numero(p.contratos)}</td>
                        <td data-label="Receita prevista" className="num">{moeda(p.receita_prevista)}</td>
                        <td data-label="Custo fixo" className="num">{moeda(p.custo_fixo)}</td>
                        <td data-label="Variável (média)" className="num">{moeda(p.custo_variavel)}</td>
                        <td data-label="Saldo previsto" className="num">
                          <b style={{ color: Number(p.saldo_previsto) >= 0 ? 'var(--ok)' : 'var(--danger)' }}>
                            {moeda(p.saldo_previsto)}
                          </b>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
              <div className="card-body">
                <Alert tom="info" icon={TrendingUp}>
                  O trimestral, o semestral e o anual entram no mês em que a cobrança cai, e não
                  divididos — por isso alguns meses vêm bem maiores. O bolsista entra pelo valor que
                  ele realmente paga. O <b>variável é uma estimativa</b>: a média dos últimos três meses.
                </Alert>
              </div>
            </>
          )}
        </Card>
      )}

      {/* ----------------------- Modal lançamento ------------------------ */}
      <Modal
        open={Boolean(form)}
        onClose={() => setForm(null)}
        title={
          form?.id || form?.substitui
            ? 'Editar lançamento'
            : form?.tipo === 'ENTRADA'
              ? 'Nova entrada'
              : 'Nova saída'
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>Cancelar</Button>
            <Button variant="primary" loading={salvando} onClick={salvarLancamento}>Salvar</Button>
          </>
        }
      >
        {form && (
          <form className="modal-body" onSubmit={salvarLancamento}>
            <div className="form-grid">
              {form.tipo === 'SAIDA' && fixosSaida.length > 0 && (
                <Select
                  label="É um custo fixo cadastrado?"
                  span2
                  value={form.recorrente_id ?? ''}
                  hint="Ligando ao cadastro, o valor lançado aqui substitui a estimativa na Projeção."
                  onChange={(e) => escolherFixo(e.target.value)}
                >
                  <option value="">Não — saída avulsa</option>
                  {fixosSaida.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.descricao} — {moeda(f.valor)}/mês
                      {lancamentoDoFixo(f.id) ? ' · já lançado neste mês' : ''}
                    </option>
                  ))}
                </Select>
              )}
              {/* a categoria vem primeiro: é ela que decide o resto do formulário */}
              <Select
                label="Categoria"
                span2={ehMensalidade || ehMatricula}
                value={form.categoria}
                onChange={(e) => setForm({ ...form, categoria: e.target.value })}
              >
                {categorias.map((c) => <option key={c} value={c}>{rotuloCategoria(c)}</option>)}
              </Select>

              {(ehMensalidade || ehMatricula) && (
                <>
                  {/* `buscavel` explícito, e não só o automático do SelectMenu
                      (que liga acima de 7 opções): numa academia pequena a
                      busca some, e quem usa a tela todo dia não deveria
                      descobrir que ela existe só depois do oitavo aluno.
                      Com `options` + `placeholder` em vez da opção vazia, o
                      campo vazio já convida a digitar — é o mesmo idioma do
                      seletor de usuário em Assinaturas. */}
                  <Select
                    label="De quem é"
                    span2
                    buscavel
                    value={form.aluno_id}
                    placeholder={membros.length ? 'Busque pelo nome…' : 'Carregando integrantes…'}
                    options={opcoesPessoas}
                    onChange={(e) => setForm({
                      ...form,
                      aluno_id: e.target.value,
                      // sem o nome da pessoa no texto: quem diz de quem é, é o
                      // vínculo — e ele some junto se ela excluir a conta
                      descricao: ehMatricula && !form.descricao?.trim() ? 'Taxa de matrícula' : form.descricao,
                    })}
                  />
                </>
              )}

              {ehMensalidade && (
                <>
                  <Select
                    label="Plano"
                    span2
                    value={form.plano_id}
                    hint="A periodicidade do plano diz quantos meses este pagamento cobre."
                    onChange={(e) => escolherPlano(e.target.value)}
                  >
                    <option value="">Escolha o plano</option>
                    {planos.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nome} — {moeda(p.valor)} · {String(p.periodicidade).toLowerCase()}
                      </option>
                    ))}
                  </Select>
                  <Input
                    label="Início da vigência"
                    type="month"
                    required
                    hint="O mês que está sendo pago — pode ser adiantado ou atrasado."
                    value={form.vigencia}
                    onChange={(e) => setForm({ ...form, vigencia: e.target.value })}
                  />
                </>
              )}

              {!ehMensalidade && (
                <Input
                  label="Descrição"
                  span2
                  required
                  maxLength={120}
                  placeholder={form.tipo === 'ENTRADA' ? 'Ex.: taxa de matrícula' : 'Ex.: aluguel de setembro'}
                  value={form.descricao}
                  onChange={(e) => setForm({ ...form, descricao: e.target.value })}
                />
              )}

              <Input
                label={ehMensalidade ? 'Valor recebido (R$)' : 'Valor (R$)'}
                type="number"
                step="0.01"
                /* na mensalidade o zero é legítimo — o bolsista integral paga
                   R$ 0,00 e o mês dele precisa constar como pago do mesmo
                   jeito. Numa saída ou entrada avulsa, zero não é lançamento. */
                min={ehMensalidade ? '0' : '0.01'}
                required
                hint={ehMensalidade ? 'Bolsista integral: informe 0 — o mês entra pago assim mesmo.' : undefined}
                value={form.valor}
                onChange={(e) => setForm({ ...form, valor: e.target.value })}
              />

              {/* na mensalidade a unidade vem do contrato (ou do vínculo): quem
                  resolve é o banco, e perguntar aqui só daria margem a erro */}
              {!ehMensalidade && (
                <Select
                  label="Unidade"
                  value={form.filial_id}
                  hint="Sem unidade, o custo é da academia inteira."
                  onChange={(e) => setForm({ ...form, filial_id: e.target.value })}
                >
                  <option value="">Academia (sem unidade)</option>
                  {filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                </Select>
              )}
              {form.tipo === 'SAIDA' && (
                <Select
                  label="Natureza"
                  value={form.natureza}
                  hint="Fixo não muda com o número de alunos."
                  onChange={(e) => setForm({ ...form, natureza: e.target.value })}
                >
                  <option value="FIXO">Custo fixo</option>
                  <option value="VARIAVEL">Custo variável</option>
                </Select>
              )}
              {!ehMensalidade && (
                <Input
                  label="Vencimento"
                  type="date"
                  value={form.vencimento ?? ''}
                  onChange={(e) => setForm({ ...form, vencimento: e.target.value })}
                />
              )}
              <Input
                label={form.tipo === 'ENTRADA' ? 'Recebido em' : 'Pago em'}
                type="date"
                required={ehMensalidade}
                hint={
                  ehMensalidade
                    ? 'Quando o dinheiro entrou — o mês pago é o da vigência.'
                    : 'Em branco = ainda em aberto.'
                }
                value={form.pago_em ?? ''}
                onChange={(e) => setForm({ ...form, pago_em: e.target.value })}
              />
              {form.pago_em && (
                <Select
                  label="Forma de pagamento"
                  value={form.forma_pagamento}
                  onChange={(e) => setForm({ ...form, forma_pagamento: e.target.value })}
                >
                  {FORMAS_PAGAMENTO.map((f) => <option key={f} value={f}>{FORMA_PAGAMENTO_LABEL[f]}</option>)}
                </Select>
              )}
              <Textarea
                label="Observação"
                span2
                rows={2}
                value={form.observacao ?? ''}
                onChange={(e) => setForm({ ...form, observacao: e.target.value })}
              />
            </div>
            {ehMensalidade && (
              <Alert tom={planoEscolhido && mesesCobertos === 1 ? 'warn' : 'info'} icon={Repeat}>
                {mesesCobertos > 1 ? (
                  <>
                    O plano <b>{planoEscolhido.nome}</b> é{' '}
                    <b>{String(planoEscolhido.periodicidade).toLowerCase()}</b>: este pagamento
                    deixa pagos <b>{listar(cobertura.map(competencia))}</b>. O primeiro mês fica
                    com o valor recebido e os demais entram <b>zerados e já pagos</b> — o dinheiro
                    entrou uma vez só, e o aluno fica liberado até o fim da cobertura.
                  </>
                ) : planoEscolhido ? (
                  <>
                    O plano <b>{planoEscolhido.nome}</b> está cadastrado como{' '}
                    <b>{String(planoEscolhido.periodicidade).toLowerCase()}</b>, então este
                    pagamento deixa pago <b>só {competencia(cobertura[0])}</b>. Se ele deveria
                    cobrir mais meses, corrija a periodicidade em <b>Financeiro → Planos</b>: é ela
                    que decide a cobertura, não o nome do plano.
                  </>
                ) : (
                  <>
                    Esta entrada <b>não vira um lançamento avulso</b>: ela é a mensalidade do mês.
                    É assim que o controle de mensalidades fica automático — e é ele que libera o
                    aluno para marcar presença.
                  </>
                )}
              </Alert>
            )}
            {form.recorrente_id && (
              <Alert tom="info" icon={Repeat}>
                Esta saída é o <b>realizado</b> deste custo fixo em {competencia(form.competencia)}.
                Na Projeção, o valor lançado aqui <b>substitui a estimativa</b> do cadastro — é
                assim que o mês fecha com o que de fato foi pago, e não com o que se previa.
              </Alert>
            )}
          </form>
        )}
      </Modal>

      {/* ----------------------- Modal custo fixo ------------------------ */}
      <Modal
        open={Boolean(modalFixo)}
        onClose={() => setModalFixo(null)}
        title={modalFixo?.id ? 'Editar custo fixo' : 'Novo custo fixo'}
        subtitle="Cadastre uma vez; todo mês ele vira um lançamento com um clique."
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalFixo(null)}>Cancelar</Button>
            <Button variant="primary" loading={salvando} onClick={salvarFixo}>Salvar</Button>
          </>
        }
      >
        {modalFixo && (
          <form className="modal-body" onSubmit={salvarFixo}>
            <div className="form-grid">
              <Input
                label="Descrição"
                span2
                required
                maxLength={120}
                placeholder="Ex.: aluguel da unidade Centro"
                value={modalFixo.descricao}
                onChange={(e) => setModalFixo({ ...modalFixo, descricao: e.target.value })}
              />
              <Input
                label="Valor por mês (R$)"
                type="number"
                step="0.01"
                min="0.01"
                required
                value={modalFixo.valor}
                onChange={(e) => setModalFixo({ ...modalFixo, valor: e.target.value })}
              />
              <Input
                label="Vence todo dia"
                type="number"
                min="1"
                max="28"
                value={modalFixo.dia_vencimento}
                onChange={(e) => setModalFixo({ ...modalFixo, dia_vencimento: e.target.value })}
              />
              <Select
                label="Tipo"
                value={modalFixo.tipo}
                onChange={(e) => setModalFixo({
                  ...modalFixo,
                  tipo: e.target.value,
                  categoria: e.target.value === 'ENTRADA' ? 'ALUGUEL_ESPACO' : 'ALUGUEL',
                })}
              >
                <option value="SAIDA">Saída (custo)</option>
                <option value="ENTRADA">Entrada recorrente</option>
              </Select>
              <Select
                label="Categoria"
                value={modalFixo.categoria}
                onChange={(e) => setModalFixo({ ...modalFixo, categoria: e.target.value })}
              >
                {categoriasFixo.map((c) => <option key={c} value={c}>{rotuloCategoria(c)}</option>)}
              </Select>
              <Select
                label="Unidade"
                span2
                value={modalFixo.filial_id}
                hint="Sem unidade, é um custo da academia inteira."
                onChange={(e) => setModalFixo({ ...modalFixo, filial_id: e.target.value })}
              >
                <option value="">Academia (sem unidade)</option>
                {filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
              </Select>
              <Input
                label="Começa em"
                type="date"
                value={modalFixo.inicio}
                onChange={(e) => setModalFixo({ ...modalFixo, inicio: e.target.value })}
              />
              <Input
                label="Termina em (opcional)"
                type="date"
                min={modalFixo.inicio}
                value={modalFixo.fim}
                onChange={(e) => setModalFixo({ ...modalFixo, fim: e.target.value })}
              />
            </div>
            <Switch
              label="Ativo (entra nos lançamentos do mês e na projeção)"
              checked={modalFixo.ativo}
              onChange={(e) => setModalFixo({ ...modalFixo, ativo: e.target.checked })}
            />
          </form>
        )}
      </Modal>
    </div>
  )
}
