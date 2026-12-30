import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  BadgeDollarSign,
  Check,
  ClipboardCheck,
  Clock,
  History,
  Receipt,
  Trash2,
  TriangleAlert,
  Wallet,
  X,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { FORMAS_PAGAMENTO, FORMA_PAGAMENTO_LABEL, MODALIDADE_MAP } from '../lib/constants'
import { competencia, data as fmtData, dataHora, hojeISO, moeda, numero } from '../lib/format'
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardHead,
  Empty,
  Input,
  Loading,
  Modal,
  Select,
  Stat,
  TableWrap,
  Textarea,
} from '../components/ui'

/*
 * CHECK-IN CLASS — a aula DADA, para ser paga.
 *
 * O espelho do check-in do aluno: ele marca que treinou, quem dá aula marca
 * que deu. Cada registro nasce PENDENTE com o valor combinado, e o Mestre ADM
 * aprova ou recusa. O que está aprovado vira a folha do mês e, quando pago,
 * uma saída no caixa (categoria Professores).
 *
 * A janela é a mesma: da hora de início do treino até 24 horas depois.
 */

const MES_ATUAL = () => hojeISO().slice(0, 7)

function periodoDoMes(mes) {
  const [ano, m] = mes.split('-').map(Number)
  const ultimo = new Date(ano, m, 0).getDate()
  return { de: `${mes}-01`, ate: `${mes}-${String(ultimo).padStart(2, '0')}` }
}

const SITUACAO = {
  PENDENTE: { label: 'Aguardando aprovação', tom: undefined },
  APROVADA: { label: 'Aprovada', tom: 'ok' },
  RECUSADA: { label: 'Recusada', tom: 'danger' },
}

export default function CheckinClass() {
  const { profile } = useAuth()
  const { academiaId, academia, pode } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const podeAprovar = pode('aprovarAulaDada')
  const podeValores = pode('gerenciarValorAula')

  // o submenu: /checkin-class, /checkin-class/aprovar e /checkin-class/folha. Quem
  // não tem a permissão e digita o endereço cai nas próprias aulas.
  const { secao } = useParams()
  const aba =
    secao === 'aprovar' && podeAprovar ? 'aprovar' : secao === 'folha' && podeValores ? 'folha' : 'registrar'
  const [mes, setMes] = useState(MES_ATUAL)
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)

  const [paraRegistrar, setParaRegistrar] = useState([])
  const [minhas, setMinhas] = useState([])
  const [pendentes, setPendentes] = useState([])
  // aprovadas e ainda não pagas: o valor delas ainda pode ser ajustado
  const [aprovadas, setAprovadas] = useState([])
  const [marcadas, setMarcadas] = useState(() => new Set())
  const [folha, setFolha] = useState([])
  const [professores, setProfessores] = useState([])
  const [valores, setValores] = useState({})
  const [modalValor, setModalValor] = useState(null)
  const [histValor, setHistValor] = useState([])
  const [editHist, setEditHist] = useState(null)
  // muda a cada correção/exclusão e faz o histórico ser lido de novo
  const [histVersao, setHistVersao] = useState(0)
  const [modalPagar, setModalPagar] = useState(null)
  // o demonstrativo: as aulas, uma a uma, que formam o total do professor
  const [modalDemo, setModalDemo] = useState(null)
  const [demoAulas, setDemoAulas] = useState([])
  const [demoCarregando, setDemoCarregando] = useState(false)
  // o valor de UMA aula: bônus do dia ou correção, do Mestre ADM
  const [modalAula, setModalAula] = useState(null)
  const [modalRecusa, setModalRecusa] = useState(null)

  const { de, ate } = useMemo(() => periodoDoMes(mes), [mes])

  /*
   * Com Judô e Jiu-Jitsu às 19h na mesma unidade, dois treinos aparecem com a
   * mesma hora e o mesmo nome: o selo da modalidade é o que diz qual deles o
   * professor está registrando. Com uma modalidade só, ele seria ruído.
   */
  const variasModalidades = useMemo(
    () =>
      new Set(
        [...paraRegistrar, ...minhas, ...pendentes, ...aprovadas]
          .map((x) => x.modalidade)
          // banco ainda sem a coluna devolve indefinido: fora da conta, senão
          // um selo "undefined" apareceria ao lado dos de verdade
          .filter(Boolean),
      ).size > 1,
    [paraRegistrar, minhas, pendentes, aprovadas],
  )

  const buscar = useCallback(async (vale) => {
    const consultas = [
      supabase.rpc('minhas_aulas_para_registrar'),
      supabase
        .from('aulas_ministradas')
        .select('*, filial:filiais(nome), academia:academias(nome)')
        .eq('professor_id', profile?.id ?? '')
        .gte('data', de)
        .lte('data', ate)
        .order('data', { ascending: false })
        .order('hora_inicio', { ascending: false }),
    ]

    if (academiaId && podeAprovar) {
      consultas.push(
        supabase
          .from('aulas_ministradas')
          .select('*, professor:profiles!aulas_ministradas_professor_id_fkey(nome, avatar_url), filial:filiais(nome)')
          .eq('academia_id', academiaId)
          .eq('status', 'PENDENTE')
          .order('data', { ascending: false })
          .order('hora_inicio'),
        // já aprovadas e ainda não pagas: saíram da lista de aprovação, mas o
        // valor delas ainda pode mudar — é o bônus dado depois da aprovação.
        // Paga (lancamento_id preenchido) fica fora: o banco recusaria.
        supabase
          .from('aulas_ministradas')
          .select('*, professor:profiles!aulas_ministradas_professor_id_fkey(nome, avatar_url), filial:filiais(nome)')
          .eq('academia_id', academiaId)
          .eq('status', 'APROVADA')
          .is('lancamento_id', null)
          .gte('data', de)
          .lte('data', ate)
          .order('data', { ascending: false })
          .order('hora_inicio'),
      )
    }

    if (academiaId && podeValores) {
      consultas.push(
        supabase.rpc('resumo_aulas_professores', { p_academia: academiaId, p_de: de, p_ate: ate }),
        supabase
          .from('vw_membros_academia')
          .select('user_id, nome, avatar_url, role')
          .eq('academia_id', academiaId)
          .in('role', ['MESTRE_ADM', 'MESTRE', 'PROFESSOR'])
          .order('nome'),
        supabase.from('professor_valores').select('*').eq('academia_id', academiaId),
      )
    }

    const r = await Promise.all(consultas)
    if (!vale(...r)) return
    let i = 0

    const lista = r[i++]
    if (lista.error) toastErro(traduzErro(lista.error))
    setParaRegistrar(lista.data ?? [])
    setMinhas(r[i++].data ?? [])

    if (academiaId && podeAprovar) {
      const paraAprovar = r[i++].data ?? []
      setPendentes(paraAprovar)
      // o que continua na lista continua marcado
      setMarcadas((m) => new Set(paraAprovar.map((x) => x.id).filter((id) => m.has(id))))
      setAprovadas(r[i++].data ?? [])
    } else {
      setPendentes([])
      setMarcadas(new Set())
      setAprovadas([])
    }

    if (academiaId && podeValores) {
      setFolha(r[i++].data ?? [])
      setProfessores(r[i++].data ?? [])
      setValores(Object.fromEntries((r[i++].data ?? []).map((v) => [v.professor_id, v])))
    }

    setCarregando(false)
  }, [academiaId, profile?.id, de, ate, podeAprovar, podeValores, toastErro])

  const carregar = useCarga(buscar, ['aulas_ministradas', 'professor_valores', 'horarios', 'horario_professores', 'presencas', 'academia_membros'], setCarregando)

  /*
   * O histórico do combinado, carregado quando o modal de valor abre.
   *
   * Fica fora do `carregar()` de propósito: é a conversa de UM professor, e
   * puxar o de todos a cada abertura da tela seria peso sem uso. `cancelado`
   * evita gravar a resposta de um modal que já foi fechado.
   */
  useEffect(() => {
    const professor = modalValor?.professor_id
    setEditHist(null)
    if (!professor || !academiaId) {
      setHistValor([])
      return
    }

    let cancelado = false
    supabase
      .from('professor_valores_hist')
      .select('*, autor:profiles!professor_valores_hist_alterado_por_fkey(nome)')
      .eq('academia_id', academiaId)
      .eq('professor_id', professor)
      .order('alterado_em', { ascending: false })
      .limit(10)
      .then(({ data: linhas }) => {
        if (!cancelado) setHistValor(linhas ?? [])
      })

    return () => { cancelado = true }
  }, [modalValor?.professor_id, academiaId, histVersao])

  /*
   * O demonstrativo: as aulas que formam o total de UM professor no mês.
   *
   * A linha da folha vem somada pela `resumo_aulas_professores`; aqui as mesmas
   * aulas são lidas uma a uma, com os MESMOS filtros (academia, professor, e a
   * data dentro do mês escolhido). É o que faz o rodapé do modal bater com a
   * linha da tabela — se um dia não bater, é sinal de defeito, não de arredondamento.
   *
   * Vai direto na tabela, sem função nova: a policy de leitura de
   * `aulas_ministradas` já libera quem pode gerir a academia, que é exatamente
   * quem enxerga esta aba.
   */
  useEffect(() => {
    const professor = modalDemo?.professor_id
    if (!professor || !academiaId) {
      setDemoAulas([])
      return
    }

    let cancelado = false
    setDemoCarregando(true)
    supabase
      .from('aulas_ministradas')
      .select('id, data, hora_inicio, minutos, valor, status, motivo, modalidade, lancamento_id, filial:filiais(nome)')
      .eq('academia_id', academiaId)
      .eq('professor_id', professor)
      .gte('data', de)
      .lte('data', ate)
      .order('data')
      .order('hora_inicio')
      .then(({ data: linhas, error }) => {
        if (cancelado) return
        setDemoCarregando(false)
        if (error) return toastErro(traduzErro(error))
        setDemoAulas(linhas ?? [])
      })

    return () => { cancelado = true }
  }, [modalDemo?.professor_id, academiaId, de, ate, toastErro])

  /*
   * As mesmas contas da `resumo_aulas_professores`, refeitas sobre as linhas à
   * vista — inclusive as manhas dela: a RECUSADA não conta como aula (tem
   * número próprio), APROVADO inclui o que já foi pago, e A PAGAR é só o
   * aprovado que ainda não tem lançamento.
   */
  const demoTotais = useMemo(() => {
    const t = { aulas: 0, minutos: 0, pendente: 0, aprovado: 0, pago: 0, a_pagar: 0, recusadas: 0 }
    const mods = new Set()

    for (const a of demoAulas) {
      const v = Number(a.valor) || 0
      if (a.modalidade) mods.add(a.modalidade)

      if (a.status === 'RECUSADA') {
        t.recusadas += 1
        continue
      }
      t.aulas += 1
      t.minutos += Number(a.minutos) || 0
      if (a.status === 'PENDENTE') t.pendente += v
      if (a.status === 'APROVADA') t.aprovado += v
      if (a.lancamento_id) t.pago += v
      if (a.status === 'APROVADA' && !a.lancamento_id) t.a_pagar += v
    }

    return { ...t, variasModalidades: mods.size > 1 }
  }, [demoAulas])

  /* ------------------------------- ações ------------------------------- */

  async function registrar(h) {
    setSalvando(true)
    const { data: r, error } = await supabase.rpc('registrar_aula_ministrada', {
      p_horario: h.horario_id,
      p_data: h.data_treino,
    })
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    const verbo = r?.reenviada ? 'Aula reenviada' : 'Aula registrada'
    sucesso(
      Number(r?.valor) > 0
        ? `${verbo}: ${moeda(r.valor)}, aguardando aprovação.`
        : `${verbo}, aguardando aprovação. O valor por aula ainda não foi combinado com a direção.`,
    )
    carregar()
  }

  async function desfazer(a) {
    const ok = await confirmar({
      titulo: 'Desfazer o registro desta aula?',
      item: `${fmtData(a.data)} · ${String(a.hora_inicio).slice(0, 5)}`,
      mensagem: 'Enquanto a direção não aprovou, o registro é seu. Depois de aprovado, só a direção altera.',
      confirmar: 'Desfazer',
    })
    if (!ok) return

    const { error } = await supabase.from('aulas_ministradas').delete().eq('id', a.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Registro desfeito.')
    carregar()
  }

  async function decidir(ids, aprovar, motivo) {
    if (!ids.length) return
    setSalvando(true)
    const { data: n, error } = await supabase.rpc('decidir_aulas_ministradas', {
      p_ids: ids,
      p_aprovar: aprovar,
      p_motivo: motivo || null,
    })
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso(`${numero(n)} aula(s) ${aprovar ? 'aprovada(s)' : 'recusada(s)'}.`)
    setModalRecusa(null)
    carregar()
  }

  /*
   * O valor de UMA aula — do Mestre ADM (a policy de UPDATE já é só dele).
   *
   * Serve para o bônus do dia e para corrigir um registro. Não mexe no
   * combinado do professor nem nas outras aulas. Aula já paga o banco recusa
   * (tg_aula_ministrada_paga): ali o dinheiro já saiu, e a correção é no caixa.
   */
  async function salvarValorAula() {
    setSalvando(true)
    // o `.select()` não é enfeite: sem ele, uma escrita barrada pela RLS
    // volta SEM erro e com zero linhas, e a tela anunciaria "atualizado" com
    // o valor intacto. Com ele, dá para saber que nada foi gravado e dizer
    // por quê.
    const { data: salvas, error } = await supabase
      .from('aulas_ministradas')
      .update({ valor: Number(modalAula.valor) || 0 })
      .eq('id', modalAula.id)
      .select('id, valor')
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))
    if (!salvas?.length) {
      return toastErro(
        'O banco não gravou esta alteração. Ajustar o valor de uma aula é do Mestre ADM (dono da rede) — confira o seu perfil nesta academia, e se o schema mais recente já foi executado.',
      )
    }

    sucesso('Valor desta aula atualizado.')
    setModalAula(null)
    carregar()
  }

  async function pagar() {
    setSalvando(true)
    const { data: r, error } = await supabase.rpc('pagar_aulas_ministradas', {
      p_academia: academiaId,
      p_professor: modalPagar.professor_id,
      p_de: de,
      p_ate: ate,
      p_forma: modalPagar.forma,
    })
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    // o pagamento sai dividido por unidade: cada uma carrega o próprio custo
    const unidades = Number(r?.unidades) || 1
    sucesso(
      `${numero(r?.aulas)} aula(s) paga(s): ${moeda(r?.valor)}. ` +
        (unidades > 1
          ? `A saída entrou no caixa dividida em ${numero(unidades)} unidades.`
          : 'A saída já está no caixa.'),
    )
    setModalPagar(null)
    carregar()
  }

  async function salvarValor(e) {
    e.preventDefault()
    setSalvando(true)
    const { error } = await supabase.from('professor_valores').upsert({
      academia_id: academiaId,
      professor_id: modalValor.professor_id,
      tipo: modalValor.tipo,
      valor: Number(modalValor.valor) || 0,
      observacao: modalValor.observacao?.trim() || null,
      atualizado_por: profile?.id,
    })
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso('Valor combinado atualizado. Ele vale para as próximas aulas registradas.')
    setModalValor(null)
    carregar()
  }

  /*
   * Corrigir e remover uma linha do histórico — do Mestre ADM (a RLS repete).
   *
   * Mexer aqui NÃO altera o valor que vale hoje (esse é o campo do alto do
   * modal) e NÃO reescreve aula já registrada: cada aula guardou o valor do
   * dia em que foi registrada.
   */
  async function salvarHist() {
    setSalvando(true)
    const { error } = await supabase
      .from('professor_valores_hist')
      .update({
        tipo: editHist.tipo,
        valor: Number(editHist.valor) || 0,
        observacao: editHist.observacao?.trim() || null,
      })
      .eq('id', editHist.id)
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso('Linha do histórico corrigida. O valor que vale hoje continua sendo o do campo acima.')
    setEditHist(null)
    setHistVersao((v) => v + 1)
  }

  async function excluirHist(h) {
    const ok = await confirmar({
      titulo: 'Excluir esta linha do histórico?',
      item: `${moeda(h.valor)} · ${dataHora(h.alterado_em)}`,
      mensagem:
        'A linha some do histórico de alterações. As aulas já registradas não mudam — cada uma guarda o valor do dia em que foi registrada.',
      confirmar: 'Excluir',
    })
    if (!ok) return

    const { error } = await supabase.from('professor_valores_hist').delete().eq('id', h.id)
    if (error) return toastErro(traduzErro(error))

    sucesso('Linha removida do histórico.')
    setHistVersao((v) => v + 1)
  }

  /* ------------------------------ leitura ------------------------------ */

  const meuResumo = useMemo(() => {
    const soma = (f) => minhas.filter(f).reduce((s, a) => s + Number(a.valor), 0)
    return {
      // a recusada não entra na conta: não vale dinheiro nem conta como aula
      // dada. Ela continua na tabela abaixo, com o motivo, e pode ser reenviada
      aulas: minhas.filter((a) => a.status !== 'RECUSADA').length,
      pendente: soma((a) => a.status === 'PENDENTE'),
      aprovado: soma((a) => a.status === 'APROVADA'),
      pago: soma((a) => a.lancamento_id),
    }
  }, [minhas])

  const alternar = (id) =>
    setMarcadas((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-actions">
          <Input
            type="month"
            aria-label="Mês"
            value={mes}
            onChange={(e) => setMes(e.target.value || MES_ATUAL())}
            style={{ maxWidth: 170 }}
          />
        </div>
      </div>

      {!academiaId && paraRegistrar.length === 0 && (
        <EscolhaAcademia acao="registrar as aulas dadas" />
      )}

      <div className="grid grid-stats">
        <Stat label="Minhas aulas no mês" value={numero(meuResumo.aulas)} icon={ClipboardCheck} tom="accent" foot={competencia(de)} />
        <Stat label="Aguardando aprovação" value={moeda(meuResumo.pendente)} icon={Clock} tom="warn" />
        <Stat label="Aprovado" value={moeda(meuResumo.aprovado)} icon={Check} tom="ok" foot="O que a academia tem a pagar" />
        <Stat label="Já pago" value={moeda(meuResumo.pago)} icon={Wallet} tom="info" />
      </div>

      {carregando ? (
        <Loading texto="Carregando as aulas…" />
      ) : aba === 'registrar' ? (
        <>
          <Card>
            <CardHead
              title="Aulas para registrar"
              subtitle="Os treinos de hoje e de ontem, enquanto a janela de 24 horas estiver aberta"
            />
            {paraRegistrar.length === 0 ? (
              <Empty icon={Clock} title="Nenhum treino aberto agora">
                O registro abre na hora de início do treino e fica disponível por 24 horas.
              </Empty>
            ) : (
              <div className="list">
                {paraRegistrar.map((h) => (
                  <div className="list-item list-item-quebra" key={`${h.horario_id}-${h.data_treino}`}>
                    <div className="list-item-texto">
                      {/* o texto trunca; os selos ficam FORA dele. No celular,
                          com nome de unidade comprido, a reticência engolia
                          justamente a modalidade e o "Seu treino" — e a
                          modalidade é o que separa o Judô das 19h do
                          Jiu-Jitsu das 19h */}
                      <div className="person-name truncate">
                        {String(h.hora_inicio).slice(0, 5)}
                        {h.hora_fim ? `–${String(h.hora_fim).slice(0, 5)}` : ''} · {h.filial_nome}
                      </div>
                      {(variasModalidades || h.sou_professor) && (
                        <div className="row-tight" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                          {variasModalidades && (
                            <Badge tom={MODALIDADE_MAP[h.modalidade]?.tom}>
                              {MODALIDADE_MAP[h.modalidade]?.label ?? h.modalidade}
                            </Badge>
                          )}
                          {h.sou_professor && <Badge tom="info">Seu treino</Badge>}
                        </div>
                      )}
                      <div className="person-meta truncate">
                        {h.hoje ? 'Hoje' : 'Ontem'}, {fmtData(h.data_treino)} · {h.academia_nome}
                        {Number(h.valor) > 0 ? ` · ${moeda(h.valor)}` : ' · sem valor combinado'}
                      </div>
                    </div>
                    {h.registrada ? (
                      <Badge tom={SITUACAO[h.status]?.tom}>{SITUACAO[h.status]?.label ?? h.status}</Badge>
                    ) : (
                      <div className="row-tight">
                        {/* a recusa pode ter sido equivocada: o treino continua
                            na lista, com o selo à vista, e o botão reenvia
                            para a direção olhar de novo */}
                        {h.status === 'RECUSADA' && <Badge tom="danger">Recusada</Badge>}
                        <Button
                          variant="primary"
                          icon={ClipboardCheck}
                          loading={salvando}
                          onClick={() => registrar(h)}
                        >
                          {h.status === 'RECUSADA' ? 'Registrar de novo' : 'Registrar aula'}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <CardHead title="O que registrei no mês" subtitle={competencia(de)} />
            {minhas.length === 0 ? (
              <Empty icon={ClipboardCheck} title="Nenhuma aula registrada neste mês" />
            ) : (
              <TableWrap>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Aula</th>
                      <th>Unidade</th>
                      <th className="num">Valor</th>
                      <th>Situação</th>
                      <th className="actions">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {minhas.map((a) => (
                      <tr key={a.id}>
                        <td data-label="Aula">
                          <div className="person-name">
                            {fmtData(a.data)} · {String(a.hora_inicio).slice(0, 5)}
                            {variasModalidades && a.modalidade && (
                              <Badge tom={MODALIDADE_MAP[a.modalidade]?.tom} style={{ marginLeft: 8 }}>
                                {MODALIDADE_MAP[a.modalidade]?.label ?? a.modalidade}
                              </Badge>
                            )}
                          </div>
                          <div className="person-meta">
                            {a.minutos ? `${numero(a.minutos)} min` : ''}
                            {a.motivo ? ` · ${a.motivo}` : ''}
                          </div>
                        </td>
                        <td data-label="Unidade">{a.filial?.nome}</td>
                        <td data-label="Valor" className="num">{moeda(a.valor)}</td>
                        <td data-label="Situação">
                          <Badge tom={a.lancamento_id ? 'info' : SITUACAO[a.status]?.tom}>
                            {a.lancamento_id ? 'Paga' : SITUACAO[a.status]?.label ?? a.status}
                          </Badge>
                        </td>
                        <td data-label="Ações" className="actions">
                          {a.status === 'PENDENTE' && !a.lancamento_id && (
                            <Button size="sm" variant="ghost" icon={Trash2} onClick={() => desfazer(a)} style={{ color: '#fca5a5' }}>
                              Desfazer
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Card>
        </>
      ) : aba === 'aprovar' ? (
        <>
        <Card>
          <CardHead title="Aulas aguardando aprovação" subtitle={academia?.nome}>
            {marcadas.size > 0 && (
              <>
                <Button variant="ghost" icon={X} onClick={() => setModalRecusa({ ids: [...marcadas], motivo: '' })}>
                  Recusar ({marcadas.size})
                </Button>
                <Button variant="primary" icon={Check} loading={salvando} onClick={() => decidir([...marcadas], true)}>
                  Aprovar ({marcadas.size})
                </Button>
              </>
            )}
          </CardHead>
          {pendentes.length === 0 ? (
            <Empty icon={Check} title="Nada para aprovar">
              Quando um professor registrar uma aula, ela aparece aqui.
            </Empty>
          ) : (
            <TableWrap larga>
              <table className="table">
                <thead>
                  <tr>
                    {/* a seleção mora na coluna do professor, e não numa coluna
                        estreita própria: no celular a primeira coluna vira o
                        título do cartão, e um checkbox sozinho ali fica solto */}
                    <th>
                      <label className="row-tight" style={{ gap: 8 }}>
                        <input
                          type="checkbox"
                          aria-label="Marcar todas"
                          checked={marcadas.size === pendentes.length && pendentes.length > 0}
                          onChange={(e) => setMarcadas(e.target.checked ? new Set(pendentes.map((p) => p.id)) : new Set())}
                        />
                        Professor
                      </label>
                    </th>
                    <th>Aula</th>
                    <th>Unidade</th>
                    <th className="num">Valor</th>
                    <th className="actions">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {pendentes.map((a) => (
                    <tr key={a.id}>
                      <td data-label="Professor">
                        <label className="person" style={{ cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            aria-label={`Marcar aula de ${a.professor?.nome}`}
                            checked={marcadas.has(a.id)}
                            onChange={() => alternar(a.id)}
                          />
                          <Avatar nome={a.professor?.nome} url={a.professor?.avatar_url} size="sm" />
                          <div className="person-name truncate">{a.professor?.nome}</div>
                        </label>
                      </td>
                      <td data-label="Aula">
                        {fmtData(a.data)} · {String(a.hora_inicio).slice(0, 5)}
                        {variasModalidades && a.modalidade && (
                          <Badge tom={MODALIDADE_MAP[a.modalidade]?.tom} style={{ marginLeft: 8 }}>
                            {MODALIDADE_MAP[a.modalidade]?.label ?? a.modalidade}
                          </Badge>
                        )}
                        {a.observacao && <div className="person-meta truncate">{a.observacao}</div>}
                      </td>
                      <td data-label="Unidade">{a.filial?.nome}</td>
                      {/* o valor abre para edição: é onde o Mestre ADM dá um
                          bônus pelo dia ou corrige o que foi registrado */}
                      <td data-label="Valor" className="num">
                        <button
                          type="button"
                          className="link-btn"
                          title="Ajustar o valor desta aula (bônus do dia ou correção)"
                          onClick={() =>
                            setModalAula({
                              id: a.id,
                              nome: a.professor?.nome,
                              quando: `${fmtData(a.data)} · ${String(a.hora_inicio).slice(0, 5)}`,
                              valor: String(a.valor ?? ''),
                            })
                          }
                        >
                          {moeda(a.valor)}
                        </button>
                      </td>
                      <td data-label="Ações" className="actions">
                        <div className="row-tight" style={{ justifyContent: 'flex-end', gap: 6 }}>
                          <Button size="sm" icon={Check} onClick={() => decidir([a.id], true)}>Aprovar</Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={X}
                            style={{ color: '#fca5a5' }}
                            onClick={() => setModalRecusa({ ids: [a.id], motivo: '' })}
                          >
                            Recusar
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>

        {/* A aprovação tira a aula da lista de cima, e o bônus costuma vir
            depois dela. Sem este bloco, aprovou = valor congelado, e a única
            saída seria recusar a aula só para poder corrigir o valor. */}
        {aprovadas.length > 0 && (
          <Card>
            <CardHead
              title="Aprovadas, ainda não pagas"
              subtitle={`${competencia(de)} · dá para ajustar o valor até o pagamento`}
            />
            <TableWrap larga>
              <table className="table">
                <thead>
                  <tr>
                    <th>Professor</th>
                    <th>Aula</th>
                    <th>Unidade</th>
                    <th className="num">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {aprovadas.map((a) => (
                    <tr key={a.id}>
                      <td data-label="Professor">
                        <div className="person">
                          <Avatar nome={a.professor?.nome} url={a.professor?.avatar_url} size="sm" />
                          <div className="person-name truncate">{a.professor?.nome}</div>
                        </div>
                      </td>
                      <td data-label="Aula">
                        {fmtData(a.data)} · {String(a.hora_inicio).slice(0, 5)}
                        {variasModalidades && a.modalidade && (
                          <Badge tom={MODALIDADE_MAP[a.modalidade]?.tom} style={{ marginLeft: 8 }}>
                            {MODALIDADE_MAP[a.modalidade]?.label ?? a.modalidade}
                          </Badge>
                        )}
                        {a.observacao && <div className="person-meta truncate">{a.observacao}</div>}
                      </td>
                      <td data-label="Unidade">{a.filial?.nome}</td>
                      <td data-label="Valor" className="num">
                        <button
                          type="button"
                          className="link-btn"
                          title="Ajustar o valor desta aula (bônus do dia ou correção)"
                          onClick={() =>
                            setModalAula({
                              id: a.id,
                              nome: a.professor?.nome,
                              quando: `${fmtData(a.data)} · ${String(a.hora_inicio).slice(0, 5)}`,
                              valor: String(a.valor ?? ''),
                            })
                          }
                        >
                          {moeda(a.valor)}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Card>
        )}
        </>
      ) : (
        <>
          <Card>
            <CardHead title="Folha do mês" subtitle={`${competencia(de)} · ${academia?.nome ?? ''}`} />
            {folha.length === 0 ? (
              <Empty icon={BadgeDollarSign} title="Nenhuma aula registrada neste mês" />
            ) : (
              <TableWrap larga>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Professor</th>
                      <th className="num">Aulas</th>
                      <th className="num">Pendente</th>
                      <th className="num">Aprovado</th>
                      <th className="num">Pago</th>
                      <th className="num">A pagar</th>
                      <th className="actions">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {folha.map((f) => (
                      <tr key={f.professor_id}>
                        <td data-label="Professor">
                          <div className="person">
                            <Avatar nome={f.nome} url={f.avatar_url} size="sm" />
                            <div style={{ minWidth: 0 }}>
                              <div className="person-name truncate">{f.nome}</div>
                              <div className="person-meta">
                                {valores[f.professor_id]
                                  ? `${moeda(valores[f.professor_id].valor)} por ${valores[f.professor_id].tipo === 'HORA' ? 'hora' : 'aula'}`
                                  : 'sem valor combinado'}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td data-label="Aulas" className="num">
                          {numero(f.aulas)}
                          {Number(f.pendentes) > 0 && (
                            <div className="person-meta">{numero(f.pendentes)} a aprovar</div>
                          )}
                        </td>
                        <td data-label="Pendente" className="num">{moeda(f.valor_pendente)}</td>
                        <td data-label="Aprovado" className="num">{moeda(f.valor_aprovado)}</td>
                        <td data-label="Pago" className="num">{moeda(f.valor_pago)}</td>
                        <td data-label="A pagar" className="num">
                          <b style={{ color: Number(f.a_pagar) > 0 ? 'var(--ok)' : 'inherit' }}>{moeda(f.a_pagar)}</b>
                        </td>
                        <td data-label="Ações" className="actions">
                          {/* Um botão só. Pagar é DENTRO do demonstrativo, com
                              o que está sendo pago à vista — ninguém paga sem
                              ver o que compõe. E o combinado do professor é o
                              card "Valor por professor", logo abaixo: dois
                              caminhos para a mesma coisa só inchavam a coluna. */}
                          <Button
                            size="sm"
                            variant="primary"
                            icon={Receipt}
                            title="Ver as aulas que formam este total e pagar"
                            onClick={() => setModalDemo(f)}
                          >
                            Demonstrativo
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Card>

          <Card>
            <CardHead
              title="Valor por professor"
              subtitle="O combinado com cada um: por aula ou por hora de treino"
            />
            {professores.length === 0 ? (
              <Empty icon={BadgeDollarSign} title="Nenhum professor nesta academia" />
            ) : (
              <div className="list">
                {/* sem `list-item-quebra`: aqui o avatar é irmão do texto, e
                    mandar o texto para a linha de baixo deixaria a foto
                    sozinha numa linha só dela */}
                {professores.map((p) => (
                  <div className="list-item" key={p.user_id}>
                    <Avatar nome={p.nome} url={p.avatar_url} size="sm" />
                    <div className="list-item-texto">
                      <div className="person-name truncate">{p.nome}</div>
                      <div className="person-meta">
                        {valores[p.user_id]
                          ? `${moeda(valores[p.user_id].valor)} por ${valores[p.user_id].tipo === 'HORA' ? 'hora' : 'aula'}`
                          : 'sem valor combinado — as aulas entram valendo zero'}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      onClick={() =>
                        setModalValor({
                          professor_id: p.user_id,
                          nome: p.nome,
                          tipo: valores[p.user_id]?.tipo ?? 'AULA',
                          valor: String(valores[p.user_id]?.valor ?? ''),
                          observacao: valores[p.user_id]?.observacao ?? '',
                        })
                      }
                    >
                      {valores[p.user_id] ? 'Alterar' : 'Definir valor'}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </>
      )}

      {/* --------------------------- Modal valor --------------------------- */}
      <Modal
        open={Boolean(modalValor)}
        onClose={() => setModalValor(null)}
        title="Valor da aula"
        subtitle={modalValor?.nome}
        largura={480}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalValor(null)}>Cancelar</Button>
            <Button variant="primary" loading={salvando} onClick={salvarValor}>Salvar</Button>
          </>
        }
      >
        {modalValor && (
          <form className="modal-body" onSubmit={salvarValor}>
            <div className="form-grid">
              <Select
                label="Como é combinado"
                value={modalValor.tipo}
                onChange={(e) => setModalValor({ ...modalValor, tipo: e.target.value })}
              >
                <option value="AULA">Valor por aula</option>
                <option value="HORA">Valor por hora</option>
              </Select>
              <Input
                label={modalValor.tipo === 'HORA' ? 'Valor da hora (R$)' : 'Valor da aula (R$)'}
                type="number"
                step="0.01"
                min="0"
                value={modalValor.valor}
                onChange={(e) => setModalValor({ ...modalValor, valor: e.target.value })}
              />
              <Textarea
                label="Observação"
                span2
                rows={2}
                value={modalValor.observacao}
                onChange={(e) => setModalValor({ ...modalValor, observacao: e.target.value })}
              />
            </div>
            <Alert tom="info" icon={BadgeDollarSign}>
              Por hora, o valor é proporcional à duração do treino: uma aula de 90 minutos vale uma
              vez e meia. O valor é gravado em cada aula no dia do registro — mudar aqui <b>não
              reescreve</b> o que já foi registrado.
            </Alert>

            {histValor.length > 0 && (
              <div className="col" style={{ gap: 8 }}>
                <div className="row-tight small muted" style={{ gap: 6 }}>
                  <History size={14} /> Histórico de alterações
                </div>
                <div className="list">
                  {histValor.map((h) => (
                    <div
                      className={`list-item list-item-quebra${editHist?.id === h.id ? ' em-edicao' : ''}`}
                      key={h.id}
                    >
                      {editHist?.id === h.id ? (
                        <div className="list-item-texto col" style={{ gap: 8 }}>
                          <div className="form-grid">
                            <Select
                              label="Como era combinado"
                              value={editHist.tipo}
                              onChange={(e) => setEditHist({ ...editHist, tipo: e.target.value })}
                            >
                              <option value="AULA">Valor por aula</option>
                              <option value="HORA">Valor por hora</option>
                            </Select>
                            <Input
                              label="Valor (R$)"
                              type="number"
                              step="0.01"
                              min="0"
                              value={editHist.valor}
                              onChange={(e) => setEditHist({ ...editHist, valor: e.target.value })}
                            />
                          </div>
                          <div className="row-tight">
                            <Button size="sm" variant="primary" loading={salvando} onClick={salvarHist}>
                              Salvar
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setEditHist(null)}>
                              Cancelar
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="list-item-texto">
                            <div className="person-name">
                              {moeda(h.valor)} por {h.tipo === 'HORA' ? 'hora' : 'aula'}
                              {h.valor_anterior != null && (
                                <span className="dim">
                                  {' '}· antes {moeda(h.valor_anterior)} por{' '}
                                  {h.tipo_anterior === 'HORA' ? 'hora' : 'aula'}
                                </span>
                              )}
                            </div>
                            <div className="person-meta">
                              {h.valor_anterior == null ? 'Combinado definido' : 'Alterado'} em{' '}
                              {dataHora(h.alterado_em)}
                              {h.autor?.nome ? ` · ${h.autor.nome}` : ''}
                            </div>
                          </div>
                          {/* corrigir e remover é do Mestre ADM; a RLS repete */}
                          {podeAprovar && (
                            <div className="row-tight" style={{ gap: 4 }}>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setEditHist({
                                    id: h.id,
                                    tipo: h.tipo,
                                    valor: String(h.valor ?? ''),
                                    observacao: h.observacao ?? '',
                                  })
                                }
                              >
                                Editar
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                icon={Trash2}
                                aria-label="Excluir do histórico"
                                style={{ color: '#fca5a5' }}
                                onClick={() => excluirHist(h)}
                              />
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </form>
        )}
      </Modal>

      {/* ----------------------- Modal valor da aula ----------------------- */}
      <Modal
        open={Boolean(modalAula)}
        onClose={() => setModalAula(null)}
        title="Valor desta aula"
        subtitle={modalAula ? `${modalAula.nome ?? 'Professor'} · ${modalAula.quando}` : ''}
        largura={420}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalAula(null)}>Cancelar</Button>
            <Button variant="primary" loading={salvando} onClick={salvarValorAula}>Salvar</Button>
          </>
        }
      >
        {modalAula && (
          <form className="modal-body" onSubmit={(e) => { e.preventDefault(); salvarValorAula() }}>
            <Input
              label="Valor da aula (R$)"
              type="number"
              step="0.01"
              min="0"
              value={modalAula.valor}
              onChange={(e) => setModalAula({ ...modalAula, valor: e.target.value })}
            />
            <Alert tom="info" icon={BadgeDollarSign}>
              Vale só para <b>esta</b> aula — o bônus de um dia, ou a correção de um registro. O
              combinado do professor não muda, e as outras aulas continuam como estão.
            </Alert>
          </form>
        )}
      </Modal>

      {/* ----------------------- Modal demonstrativo ----------------------- */}
      <Modal
        open={Boolean(modalDemo)}
        onClose={() => setModalDemo(null)}
        title="Demonstrativo do mês"
        subtitle={modalDemo ? `${modalDemo.nome} · ${competencia(de)}` : ''}
        largura={760}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalDemo(null)}>Fechar</Button>
            <Button
              variant="primary"
              icon={Wallet}
              disabled={!(demoTotais.a_pagar > 0)}
              onClick={() => {
                // um modal de cada vez: o de pagar assume daqui
                setModalPagar({ ...modalDemo, forma: 'PIX' })
                setModalDemo(null)
              }}
            >
              Pagar {moeda(demoTotais.a_pagar)}
            </Button>
          </>
        }
      >
        {modalDemo && (
          <div className="modal-body">
            {demoCarregando ? (
              <Loading texto="Somando as aulas do mês…" altura={160} />
            ) : demoAulas.length === 0 ? (
              <Empty icon={Receipt} title="Nenhuma aula registrada neste mês">
                Sem aula registrada, não há o que compor: o professor registra a aula dada e a
                direção aprova.
              </Empty>
            ) : (
              <>
                <div className="list">
                  <div className="list-item">
                    <div className="list-item-texto">
                      <div className="person-name">Aguardando aprovação</div>
                      <div className="person-meta">Ainda não entra no pagamento</div>
                    </div>
                    <b>{moeda(demoTotais.pendente)}</b>
                  </div>
                  <div className="list-item">
                    <div className="list-item-texto">
                      <div className="person-name">Aprovado no mês</div>
                      <div className="person-meta">Tudo que a direção aprovou, pago ou não</div>
                    </div>
                    <b>{moeda(demoTotais.aprovado)}</b>
                  </div>
                  <div className="list-item">
                    <div className="list-item-texto">
                      <div className="person-name">Já pago</div>
                      <div className="person-meta">Saiu no caixa em pagamento anterior</div>
                    </div>
                    <b>{moeda(demoTotais.pago)}</b>
                  </div>
                  <div className="list-item">
                    <div className="list-item-texto">
                      <div className="person-name">A pagar agora</div>
                      <div className="person-meta">Aprovado e ainda sem pagamento</div>
                    </div>
                    <b style={{ color: demoTotais.a_pagar > 0 ? 'var(--ok)' : 'inherit' }}>
                      {moeda(demoTotais.a_pagar)}
                    </b>
                  </div>
                </div>

                <div className="small muted">
                  {numero(demoTotais.aulas)} aula(s) no mês
                  {demoTotais.minutos > 0 ? ` · ${numero(demoTotais.minutos)} min de treino` : ''}
                  {demoTotais.recusadas > 0
                    ? ` · ${numero(demoTotais.recusadas)} recusada(s), fora da conta`
                    : ''}
                </div>

                <TableWrap>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Aula</th>
                        <th>Unidade</th>
                        <th className="num">Valor</th>
                        <th>Situação</th>
                      </tr>
                    </thead>
                    <tbody>
                      {demoAulas.map((a) => (
                        <tr key={a.id}>
                          <td data-label="Aula">
                            <div className="person-name">
                              {fmtData(a.data)} · {String(a.hora_inicio).slice(0, 5)}
                              {demoTotais.variasModalidades && a.modalidade && (
                                <Badge tom={MODALIDADE_MAP[a.modalidade]?.tom} style={{ marginLeft: 8 }}>
                                  {MODALIDADE_MAP[a.modalidade]?.label ?? a.modalidade}
                                </Badge>
                              )}
                            </div>
                            <div className="person-meta">
                              {a.minutos ? `${numero(a.minutos)} min` : ''}
                              {a.motivo ? ` · ${a.motivo}` : ''}
                            </div>
                          </td>
                          <td data-label="Unidade">{a.filial?.nome}</td>
                          <td data-label="Valor" className="num">{moeda(a.valor)}</td>
                          <td data-label="Situação">
                            <Badge tom={a.lancamento_id ? 'info' : SITUACAO[a.status]?.tom}>
                              {a.lancamento_id ? 'Paga' : SITUACAO[a.status]?.label ?? a.status}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>

                <Alert tom="info" icon={Receipt}>
                  Entra no pagamento só o que está <b>aprovado e ainda não pago</b>. A aula
                  aguardando aprovação espera a direção decidir, a recusada não vale dinheiro, e a
                  que já foi paga saiu no caixa e não entra de novo. No caixa, a saída vai para a
                  <b> unidade em que a aula foi dada</b> — com aulas em mais de uma, o pagamento sai
                  dividido, uma saída por unidade.
                </Alert>
              </>
            )}
          </div>
        )}
      </Modal>

      {/* --------------------------- Modal pagar --------------------------- */}
      <Modal
        open={Boolean(modalPagar)}
        onClose={() => setModalPagar(null)}
        title="Pagar as aulas aprovadas"
        subtitle={modalPagar ? `${modalPagar.nome} · ${competencia(de)}` : ''}
        largura={480}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalPagar(null)}>Cancelar</Button>
            <Button variant="primary" icon={Wallet} loading={salvando} onClick={pagar}>
              Pagar {modalPagar ? moeda(modalPagar.a_pagar) : ''}
            </Button>
          </>
        }
      >
        {modalPagar && (
          <form className="modal-body" onSubmit={(e) => { e.preventDefault(); pagar() }}>
            <Select
              label="Forma de pagamento"
              value={modalPagar.forma}
              onChange={(e) => setModalPagar({ ...modalPagar, forma: e.target.value })}
            >
              {FORMAS_PAGAMENTO.map((f) => <option key={f} value={f}>{FORMA_PAGAMENTO_LABEL[f]}</option>)}
            </Select>
            <Alert tom="info" icon={Wallet}>
              As aulas aprovadas de {competencia(de)} viram <b>uma saída no caixa</b>, na categoria
              Professores, já marcada como paga hoje. Cada aula guarda esse pagamento e não entra
              de novo no mês que vem.
            </Alert>
          </form>
        )}
      </Modal>

      {/* -------------------------- Modal recusa --------------------------- */}
      <Modal
        open={Boolean(modalRecusa)}
        onClose={() => setModalRecusa(null)}
        title={modalRecusa?.ids.length > 1 ? `Recusar ${modalRecusa.ids.length} aulas` : 'Recusar a aula'}
        largura={480}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalRecusa(null)}>Voltar</Button>
            <Button
              variant="danger"
              icon={X}
              loading={salvando}
              onClick={() => decidir(modalRecusa.ids, false, modalRecusa.motivo)}
            >
              Recusar
            </Button>
          </>
        }
      >
        {modalRecusa && (
          <form className="modal-body" onSubmit={(e) => { e.preventDefault(); decidir(modalRecusa.ids, false, modalRecusa.motivo) }}>
            <Textarea
              label="Motivo (aparece para o professor)"
              rows={3}
              maxLength={300}
              placeholder="Ex.: a aula foi dada pelo instrutor, não por você"
              value={modalRecusa.motivo}
              onChange={(e) => setModalRecusa({ ...modalRecusa, motivo: e.target.value })}
            />
            <Alert tom="warn" icon={TriangleAlert}>
              A aula recusada não entra no total a pagar. O professor continua vendo o registro,
              com o motivo.
            </Alert>
          </form>
        )}
      </Modal>
    </div>
  )
}
