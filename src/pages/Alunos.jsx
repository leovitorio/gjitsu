import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Award,
  CalendarCheck,
  Check,
  GraduationCap,
  HeartPulse,
  MapPin,
  MessageSquare,
  Pencil,
  Search,
  Ticket,
  Trash2,
  TrendingUp,
  UserCog,
  Users,
  X,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import TempoDeTreino from '../components/TempoDeTreino'
import { ProgressoDoAluno } from '../components/ProgressoGraduacao'
import { useToast } from '../lib/toast'
import BaixarCertificado from '../components/BaixarCertificado'
import { useConfirm } from '../lib/confirm'
import { PAGINA, termoBusca, useDebounce, useListaInfinita } from '../lib/lista'
import { FAIXAS, FAIXA_MAP, maxGraus, ROLE_INFO, STATUS_GERAL } from '../lib/constants'
import { competencia, competenciaAtual, data, dataHora, duracao, numero, primeiroNome, telefone as fmtTel } from '../lib/format'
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
  SelectMenu,
  StatusBadge,
  Stat,
  TableWrap,
  Textarea,
} from '../components/ui'

/**
 * A situação da mensalidade de uma linha da vw_alunos, na ordem do que mais
 * importa para a recepção: trancada, em atraso, em dia, a vencer, sem
 * lançamento no mês, sem mensalidade nenhuma.
 *
 * "Em atraso" segue a mesma regra que barra o check-in (aluno_em_dia): mês
 * vencido em aberto. Já "sem lançamento no mês" NÃO é atraso para o sistema —
 * aparece em amarelo justamente para a direção lançar a cobrança.
 */
function SituacaoMensalidade({ a }) {
  const mesAtual = competenciaAtual()
  const pagoAte = a.pago_ate ? String(a.pago_ate).slice(0, 10) : null
  const nota = (t) => <div className="small dim" style={{ marginTop: 2 }}>{t}</div>

  if (a.matricula_trancada) return <Badge tom="info">Trancada</Badge>

  if (a.mensalidades_vencidas > 0) {
    return (
      <>
        <Badge tom="danger">Em atraso{a.mensalidades_vencidas > 1 ? ` · ${a.mensalidades_vencidas} meses` : ''}</Badge>
        {nota(`desde ${competencia(a.atraso_desde)}`)}
      </>
    )
  }

  if (a.mensalidade_mes === 'PAGA' || (pagoAte && pagoAte >= mesAtual)) {
    return (
      <>
        <Badge tom="ok">Em dia</Badge>
        {pagoAte && pagoAte > mesAtual && nota(`pago até ${competencia(pagoAte)}`)}
      </>
    )
  }

  if (a.mensalidade_mes === 'ISENTA') return <Badge tom="ok">Isenta</Badge>
  if (a.mensalidade_mes) return <Badge tom="warn">A vencer</Badge>

  if (pagoAte) {
    return (
      <>
        <Badge tom="warn">Sem lançamento no mês</Badge>
        {nota(`último pago: ${competencia(pagoAte)}`)}
      </>
    )
  }

  return <span className="dim">{a.role === 'ALUNO' ? 'Sem mensalidade' : '—'}</span>
}

export default function Alunos() {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()

  // `pode` do contexto: o papel que vale é o desta academia
  const { academiaId, academia, pode } = useAcademia()
  // a mensalidade é do financeiro: o instrutor não a vê (e a RLS zeraria as colunas)
  const verMensalidade = pode('verFinanceiro')
  const [busca, setBusca] = useState('')
  const [filtroFaixa, setFiltroFaixa] = useState('')
  const [filtroPapel, setFiltroPapel] = useState('')
  const [detalhe, setDetalhe] = useState(null)
  const [total, setTotal] = useState(null)

  const termo = useDebounce(busca)

  /**
   * Uma página de praticantes. A vw_alunos calcula presenças e pendências POR
   * LINHA, então o que limita o custo é o recorte: academia + filtros + `range`.
   */
  const buscarPagina = useCallback(
    async (offset) => {
      if (!academiaId) return []

      let consulta = supabase.from('vw_alunos').select('*').eq('academia_id', academiaId)
      if (filtroFaixa) consulta = consulta.eq('faixa', filtroFaixa)
      if (filtroPapel === 'ALUNO') consulta = consulta.eq('role', 'ALUNO')
      if (filtroPapel === 'EQUIPE') consulta = consulta.neq('role', 'ALUNO')

      const t = termoBusca(termo)
      if (t) consulta = consulta.or(`nome.ilike.%${t}%,email.ilike.%${t}%,telefone.ilike.%${t}%`)

      const { data, error } = await consulta.order('nome').range(offset, offset + PAGINA - 1)
      if (error) toastErro(traduzErro(error))
      return data ?? []
    },
    [academiaId, filtroFaixa, filtroPapel, termo, toastErro],
  )

  const { itens: filtrados, carregando, carregandoMais, temMais, sentinela, recarregar } =
    useListaInfinita(buscarPagina, [academiaId, filtroFaixa, filtroPapel, termo])

  // os totais dos cartões são do conjunto INTEIRO, não da página carregada
  useEffect(() => {
    if (!academiaId) return setTotal(null)
    let vivo = true

    const contar = (filtro) => {
      let q = supabase.from('vw_alunos').select('id', { count: 'exact', head: true }).eq('academia_id', academiaId)
      return filtro(q)
    }

    Promise.all([
      contar((q) => q),
      contar((q) => q.eq('role', 'ALUNO')),
      contar((q) => q.eq('faixa', 'PRETA')),
      contar((q) => q.gt('mensalidades_vencidas', 0)),
    ]).then(([t, a, p, i]) => {
      if (vivo) setTotal({ todos: t.count ?? 0, alunos: a.count ?? 0, pretas: p.count ?? 0, pendentes: i.count ?? 0 })
    })

    return () => { vivo = false }
  }, [academiaId])

  return (
    <div className="page">
      <div className="page-head">
        {pode('gerarConvite') && (
          <div className="page-actions">
            <Link to="/convites" className="btn btn-primary">
              <Ticket size={16} /> Convites
            </Link>
          </div>
        )}
      </div>

      {!academiaId && <EscolhaAcademia acao="acompanhar" />}

      {academiaId && (
      <>
      <div className="grid grid-stats">
        <Stat label="Praticantes" value={total ? numero(total.todos) : '—'} icon={Users} tom="accent" foot="Todo mundo que treina na academia" />
        <Stat label="Com papel de aluno" value={total ? numero(total.alunos) : '—'} icon={TrendingUp} tom="ok" />
        <Stat label="Faixas pretas" value={total ? numero(total.pretas) : '—'} icon={Award} tom="brand" />
        <Stat
          label="Com pendência"
          value={total ? numero(total.pendentes) : '—'}
          icon={CalendarCheck}
          tom={total?.pendentes ? 'danger' : 'ok'}
        />
      </div>

      <div className="row">
        <div className="input-icon" style={{ flex: 1, minWidth: 220, maxWidth: 360 }}>
          <Search size={16} />
          <input className="input" placeholder="Buscar por nome, e-mail ou filial…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <SelectMenu
          style={{ maxWidth: 200 }}
          value={filtroFaixa}
          onChange={(e) => setFiltroFaixa(e.target.value)}
          aria-label="Filtrar por faixa"
          options={[
            { value: '', label: 'Todas as faixas' },
            ...FAIXAS.map((f) => ({ value: f.valor, label: f.label })),
          ]}
        />
        <SelectMenu
          style={{ maxWidth: 190 }}
          value={filtroPapel}
          onChange={(e) => setFiltroPapel(e.target.value)}
          aria-label="Filtrar por papel na academia"
          options={[
            { value: '', label: 'Todos que treinam' },
            { value: 'ALUNO', label: 'Só alunos' },
            { value: 'EQUIPE', label: 'Só a equipe' },
          ]}
        />
        <Badge>
          {numero(filtrados.length)}
          {temMais ? '+' : ''} praticante(s)
        </Badge>
      </div>

      <Card>
        {carregando ? (
          <Loading texto="Carregando alunos…" />
        ) : filtrados.length === 0 ? (
          <Empty
            icon={GraduationCap}
            title={busca || filtroFaixa || filtroPapel ? 'Ninguém neste filtro' : 'Ninguém treinando ainda'}
            action={
              pode('gerarConvite') && !busca && !filtroFaixa && !filtroPapel ? (
                <Link to="/convites" className="btn btn-primary"><Ticket size={16} /> Criar link de convite</Link>
              ) : null
            }
          >
            {busca || filtroFaixa || filtroPapel
              ? 'Ajuste a busca ou os filtros.'
              : 'Compartilhe o link de convite da academia: quem abrir solicita participação e você aprova.'}
          </Empty>
        ) : (
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Praticante</th>
                  <th>Faixa</th>
                  <th>Filial</th>
                  <th className="num">Últimos 30d</th>
                  <th className="num">Presenças</th>
                  {verMensalidade && <th>Mensalidade</th>}
                  <th>Situação</th>
                  <th className="actions">Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map((a) => (
                  <tr key={a.id}>
                    <td data-label="Praticante">
                      <div className="person">
                        <Avatar nome={a.nome} url={a.avatar_url} size="sm" />
                        <div style={{ minWidth: 0 }}>
                          <div className="person-name truncate">{a.nome}</div>
                          {/* o papel fica na segunda linha: dentro do nome, o
                              selo era cortado junto com o texto no celular */}
                          <div className="person-meta row-tight">
                            {a.role !== 'ALUNO' && (
                              <Badge className={ROLE_INFO[a.role]?.cor}>
                                {ROLE_INFO[a.role]?.curto ?? ROLE_INFO[a.role]?.label ?? a.role}
                              </Badge>
                            )}
                            <span className="truncate">{a.email || fmtTel(a.telefone)}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td data-label="Faixa"><Belt faixa={a.faixa} graus={a.graus} /></td>
                    <td data-label="Filial">{a.filial_nome || '—'}</td>
                    <td data-label="Últimos 30d" className="num">{numero(a.presencas_30d)}</td>
                    <td data-label="Presenças" className="num">{numero(a.total_presencas)}</td>
                    {verMensalidade && (
                      <td data-label="Mensalidade"><SituacaoMensalidade a={a} /></td>
                    )}
                    <td data-label="Situação"><StatusBadge status={a.status} /></td>
                    <td data-label="Ações" className="actions">
                      <Button size="sm" icon={UserCog} onClick={() => setDetalhe(a)}>Abrir</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      {/* a sentinela dispara a próxima página antes de o fim aparecer */}
      {!carregando && temMais && (
        <div ref={sentinela} className="lista-fim">
          {carregandoMais ? <span className="spinner spinner-sm" /> : null}
          <span className="small dim">Carregando mais alunos…</span>
        </div>
      )}
      </>
      )}

      {detalhe && (
        <DetalheAluno
          aluno={detalhe}
          onClose={() => setDetalhe(null)}
          onSalvo={() => { setDetalhe(null); recarregar() }}
        />
      )}

    </div>
  )
}

/* ------------------------------- Feedback -------------------------------- */
/*
 * O tipo é só o TOM do recado — o conteúdo é o texto. Serve para o aluno saber,
 * antes de ler, se é elogio ou puxão de orelha; e para a lista dele não virar
 * um bloco uniforme de parágrafos. Os valores repetem o check da tabela
 * (feedbacks_tipo_check, seção 03.30 do schema).
 */
const TIPOS_FEEDBACK = [
  { valor: 'DESEMPENHO', label: 'Desempenho' },
  { valor: 'COMPORTAMENTO', label: 'Comportamento' },
  { valor: 'ELOGIO', label: 'Elogio' },
  { valor: 'ATENCAO', label: 'Ponto de atenção' },
]

const TOM_FEEDBACK = { ELOGIO: 'ok', ATENCAO: 'warn', COMPORTAMENTO: 'info', DESEMPENHO: 'brand' }
const ROTULO_FEEDBACK = Object.fromEntries(TIPOS_FEEDBACK.map((t) => [t.valor, t.label]))

/* ============================ Detalhe do aluno =========================== */
function DetalheAluno({ aluno, onClose, onSalvo }) {
  const { profile, recarregarPerfil } = useAuth()
  // graduar depende do papel na academia do aluno, não do papel global
  const { pode, papel: role, recarregar: recarregarAcademias } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const [aba, setAba] = useState('dados')
  const [graduacoes, setGraduacoes] = useState([])
  const [presencas, setPresencas] = useState([])
  // presenca_id → { minutos, nomes[] } do que foi treinado naquela aula
  const [conteudo, setConteudo] = useState({})
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  // a ficha sensível não vem junto com o resto: é pedida, e o pedido é
  // registrado no nome de quem pediu (LGPD, art. 37)
  const [sensivel, setSensivel] = useState(null)
  const [abrindoFicha, setAbrindoFicha] = useState(false)
  // o que a direção gerencia: a situação e a unidade. O cadastro pessoal não.
  const [form, setForm] = useState({
    status: aluno.status ?? 'ATIVO',
    filial_id: aluno.filial_id ?? '',
  })
  const [filiais, setFiliais] = useState([])
  const [novaGrad, setNovaGrad] = useState({
    faixa: aluno.faixa ?? 'BRANCA',
    graus: aluno.graus ?? 0,
    data: new Date().toISOString().slice(0, 10),
    observacao: '',
  })
  // graduação aberta para correção, em modal próprio
  const [editGrad, setEditGrad] = useState(null)

  /**
   * Abre a ficha de saúde e emergência.
   *
   * A função do banco decide se quem pediu tem direito e, no caminho, grava a
   * leitura em acessos_dados. Fechar e reabrir a janela pede de novo — e
   * registra de novo, que é o comportamento certo: cada consulta é uma
   * consulta.
   */
  async function abrirFichaSensivel() {
    setAbrindoFicha(true)
    const { data: ficha, error } = await supabase.rpc('ficha_sensivel', { p_pessoa: aluno.id })
    setAbrindoFicha(false)
    if (error) return toastErro(traduzErro(error))
    setSensivel(ficha)
  }

  /* ---- Feedback (03.30): o retorno do professor para este aluno ---- */
  const [feedbacks, setFeedbacks] = useState([])
  const [novoFb, setNovoFb] = useState({ tipo: 'DESEMPENHO', mensagem: '' })
  // corrigido no lugar, sem modal: o texto é o conteúdo da linha, e tirá-lo da
  // lista para uma janela separada esconderia o que veio antes e depois
  const [editFb, setEditFb] = useState(null)
  const [salvandoFb, setSalvandoFb] = useState(false)

  const recarregarFeedbacks = useCallback(async () => {
    const { data: linhas } = await supabase
      .from('feedbacks')
      .select('id, tipo, mensagem, lido_em, created_at, autor_id, autor:profiles!feedbacks_autor_id_fkey(nome)')
      .eq('aluno_id', aluno.id)
      .order('created_at', { ascending: false })
    setFeedbacks(linhas ?? [])
  }, [aluno.id])

  async function salvarFeedback(e) {
    e.preventDefault()
    const texto = novoFb.mensagem.trim()
    if (texto.length < 3) return toastErro('Escreva o feedback antes de enviar.')

    setSalvandoFb(true)
    const { error } = await supabase.from('feedbacks').insert({
      academia_id: aluno.academia_id,
      aluno_id: aluno.id,
      autor_id: profile.id,
      tipo: novoFb.tipo,
      mensagem: texto,
    })
    setSalvandoFb(false)
    if (error) return toastErro(traduzErro(error))

    setNovoFb({ tipo: 'DESEMPENHO', mensagem: '' })
    await recarregarFeedbacks()
    sucesso(`Feedback enviado para ${primeiroNome(aluno.nome)}.`)
  }

  /*
   * `.select()` no fim, como em TreinoLivre: um UPDATE ou DELETE barrado pela
   * RLS volta SEM erro e SEM linha, e a tela diria "corrigido" sem nada ter
   * mudado. Aqui isso é real: o professor só mexe no que ELE escreveu.
   */
  async function salvarEdicaoFeedback() {
    const texto = (editFb?.mensagem ?? '').trim()
    if (texto.length < 3) return toastErro('O feedback não pode ficar vazio.')

    setSalvandoFb(true)
    const { data: linhas, error } = await supabase
      .from('feedbacks')
      .update({ tipo: editFb.tipo, mensagem: texto })
      .eq('id', editFb.id)
      .select('id')
    setSalvandoFb(false)
    if (error) return toastErro(traduzErro(error))
    if (!linhas?.length) {
      return toastErro('O banco recusou: você corrige o feedback que escreveu; a direção corrige qualquer um.')
    }

    setEditFb(null)
    await recarregarFeedbacks()
    // o banco zera a leitura quando o texto muda (tg_feedback_editado): a
    // linha volta para "Não lido" sozinha, e o aluno é avisado de novo
    sucesso(`Feedback corrigido. ${primeiroNome(aluno.nome)} será avisado outra vez.`)
  }

  async function removerFeedback(f) {
    const ok = await confirmar({
      titulo: 'Excluir este feedback?',
      item: f.mensagem.length > 80 ? `${f.mensagem.slice(0, 80)}…` : f.mensagem,
      mensagem: f.lido_em
        ? 'O aluno já leu este feedback. Excluir apaga o registro, mas não desfaz a leitura.'
        : 'O aluno ainda NÃO leu. Excluir agora faz o feedback desaparecer sem nunca ter sido visto.',
      confirmar: 'Excluir feedback',
    })
    if (!ok) return

    const { data: linhas, error } = await supabase
      .from('feedbacks')
      .delete()
      .eq('id', f.id)
      .select('id')
    if (error) return toastErro(traduzErro(error))
    if (!linhas?.length) {
      return toastErro('O banco recusou: apagar é de quem escreveu ou da direção da academia.')
    }

    await recarregarFeedbacks()
    sucesso('Feedback excluído.')
  }

  useEffect(() => {
    let vivo = true

    // uma consulta que falhe não pode impedir as outras de chegar — nem deixar
    // a aba presa no "carregando"
    const seguro = (consulta) => Promise.resolve(consulta).then((r) => r, (e) => ({ data: null, error: e }))

    Promise.all([
      seguro(supabase.from('graduacoes').select('*, concedida:profiles!graduacoes_concedida_por_fkey(nome)').eq('aluno_id', aluno.id).order('data', { ascending: false })),
      seguro(
        supabase
          .from('presencas')
          .select('id, presente, checkin_em, aula:aulas(data, titulo, hora_inicio, filial:filiais(nome))')
          .eq('aluno_id', aluno.id)
          .order('checkin_em', { ascending: false })
          .limit(20),
      ),
      // o conteúdo treinado nas últimas presenças, para a aba de frequência.
      // Enquanto o schema novo não for aplicado, esta consulta falha — e é só
      // este bloco que fica sem dado.
      seguro(
        supabase
          .from('presenca_tecnicas')
          .select('presenca_id, nome, etapa, minutos')
          .eq('aluno_id', aluno.id)
          .order('data', { ascending: false })
          .limit(300),
      ),
      // as unidades da academia: é a direção que lota o aluno numa delas
      seguro(
        supabase
          .from('filiais')
          .select('id, nome, is_matriz, bairro, cidade, uf')
          .eq('academia_id', aluno.academia_id)
          .eq('status', 'ATIVO')
          .order('is_matriz', { ascending: false })
          .order('nome'),
      ),
      // o retorno já escrito para este aluno. Enquanto o schema novo não for
      // aplicado, a tabela não existe e só esta aba fica vazia.
      seguro(
        supabase
          .from('feedbacks')
          .select('id, tipo, mensagem, lido_em, created_at, autor_id, autor:profiles!feedbacks_autor_id_fkey(nome)')
          .eq('aluno_id', aluno.id)
          .order('created_at', { ascending: false }),
      ),
    ]).then(([g, p, t, f, fb]) => {
      if (!vivo) return
      try {
        setGraduacoes(g.data ?? [])
        setPresencas(p.data ?? [])
        setFiliais(f.data ?? [])
        setFeedbacks(fb.data ?? [])

        const porPresenca = {}
        for (const linha of t.data ?? []) {
          const atual = porPresenca[linha.presenca_id] ?? { minutos: 0, nomes: [] }
          atual.minutos += Number(linha.minutos || 0)
          atual.nomes.push(linha.nome)
          porPresenca[linha.presenca_id] = atual
        }
        setConteudo(porPresenca)
      } finally {
        setCarregando(false)
      }
    })
    return () => { vivo = false }
  }, [aluno.id, aluno.academia_id])

  /*
   * O que a direção altera aqui é a SITUAÇÃO — e ela é do vínculo com esta
   * academia, não da pessoa: alguém pode estar inativo aqui e treinando em
   * outra.
   *
   * Nome, telefone e o resto do cadastro são dados pessoais: só a própria
   * pessoa edita (ou o responsável, se for dependente). A RLS recusaria de
   * qualquer forma — a tela não oferece para não prometer o que não cumpre.
   */
  async function salvarDados() {
    setSalvando(true)

    /*
     * `.select()` no fim não é enfeite: sem ele, um UPDATE barrado pela RLS
     * volta SEM erro e SEM linha — a tela diria "salvo" e nada teria mudado.
     * Com a linha de volta, o silêncio vira uma mensagem honesta.
     */
    const { data: gravado, error } = await supabase
      .from('academia_membros')
      .update({ status: form.status, filial_id: form.filial_id || null })
      .eq('user_id', aluno.id)
      .eq('academia_id', aluno.academia_id)
      .select('id, filial_id, status')

    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    if (!gravado?.length) {
      return toastErro(
        'O banco recusou a alteração: só a direção da academia (Mestre ADM ou Mestre) muda a situação e a unidade de quem treina nela.',
      )
    }

    /*
     * O vínculo mudou; o contexto do aplicativo ainda tem o valor antigo.
     * O perfil e a lista de academias são carregados uma vez, na entrada —
     * sem recarregar aqui, a unidade nova só apareceria no próximo login.
     */
    if (aluno.id === profile?.id) {
      await recarregarPerfil()
      await recarregarAcademias()
    }

    sucesso('Vínculo atualizado.')
    onSalvo()
  }

  /** 'AZUL' + 2 → 'Azul · 2º grau' */
  function descreverFaixa(faixa, graus) {
    const nome = FAIXA_MAP[faixa]?.label ?? faixa
    return Number(graus) > 0 ? `${nome} · ${graus}º grau` : nome
  }

  /**
   * Da preta para cima é do mestre — a mesma lista de public.pode_graduar.
   * Vale tanto para conceder quanto para corrigir.
   */
  function podeConceder(faixa) {
    const faixasAltas = ['PRETA', 'CORAL_PRETA', 'CORAL_BRANCA', 'VERMELHA']
    if (!faixasAltas.includes(faixa) || pode('graduarFaixaPreta')) return true
    toastErro('Somente o mestre ou o administrador pode conceder faixa preta ou acima.')
    return false
  }

  async function graduar(e) {
    e.preventDefault()
    if (!podeConceder(novaGrad.faixa)) return

    /*
     * Graduar não se desfaz com um clique: a faixa passa a valer em todo o
     * sistema e a concessão fica registrada no nome de quem concedeu. A
     * confirmação mostra o antes e o depois.
     */
    const ok = await confirmar({
      titulo: 'Registrar esta graduação?',
      item: descreverFaixa(novaGrad.faixa, novaGrad.graus),
      mensagem: `${aluno.nome} passa a constar com esta faixa em todo o sistema, e a graduação entra no histórico com o seu nome.`,
      consequencias: [
        aluno.faixa
          ? `Faixa atual: ${descreverFaixa(aluno.faixa, aluno.graus)}`
          : 'Ainda não tinha faixa registrada',
        `Data da graduação: ${data(novaGrad.data)}`,
      ],
      tom: 'ok',
      icone: Award,
      confirmar: 'Registrar graduação',
    })
    if (!ok) return

    setSalvando(true)
    const { error } = await supabase.from('graduacoes').insert({
      aluno_id: aluno.id,
      academia_id: aluno.academia_id ?? profile.academia_id,
      faixa: novaGrad.faixa,
      graus: Number(novaGrad.graus),
      data: novaGrad.data,
      concedida_por: profile.id,
      observacao: novaGrad.observacao || null,
    })

    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso(`Graduação registrada: ${descreverFaixa(novaGrad.faixa, novaGrad.graus).toLowerCase()}.`)
    onSalvo()
  }

  /**
   * Corrigir uma graduação já registrada: abre em modal próprio.
   *
   * Reaproveitar o formulário de cima confundiria as duas ações — o mestre
   * ficaria olhando um formulário de "nova graduação" que na verdade edita
   * uma antiga.
   */
  async function salvarCorrecao(e) {
    e.preventDefault()
    if (!podeConceder(editGrad.faixa)) return

    const ok = await confirmar({
      titulo: 'Salvar a correção desta graduação?',
      item: descreverFaixa(editGrad.faixa, editGrad.graus),
      mensagem: `A graduação de ${aluno.nome} passa a constar assim no histórico. Se for a mais recente, a faixa atual dele muda junto.`,
      consequencias: [
        `Como estava: ${descreverFaixa(editGrad.faixa_original, editGrad.graus_original)}`,
        `Data da graduação: ${data(editGrad.data)}`,
      ],
      tom: 'warn',
      icone: Pencil,
      confirmar: 'Salvar correção',
    })
    if (!ok) return

    setSalvando(true)
    const { error } = await supabase
      .from('graduacoes')
      .update({
        faixa: editGrad.faixa,
        graus: Number(editGrad.graus),
        data: editGrad.data,
        observacao: editGrad.observacao || null,
      })
      .eq('id', editGrad.id)

    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso('Graduação corrigida.')
    setEditGrad(null)
    onSalvo()
  }

  /**
   * Excluir uma graduação registrada por engano.
   *
   * Se ela for a mais recente, a faixa do aluno volta para a anterior — quem
   * recalcula é o trigger no banco, não a tela.
   */
  async function removerGraduacao(g) {
    const ok = await confirmar({
      titulo: 'Excluir esta graduação?',
      item: descreverFaixa(g.faixa, g.graus),
      mensagem: `Registrada em ${data(g.data)}. A exclusão é definitiva.`,
      consequencias: [
        'Se for a graduação mais recente, a faixa do aluno volta para a anterior',
        'O histórico deixa de mostrar esta concessão',
      ],
      confirmar: 'Excluir graduação',
    })
    if (!ok) return

    setSalvando(true)
    const { error } = await supabase.from('graduacoes').delete().eq('id', g.id)
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso('Graduação excluída.')
    onSalvo()
  }

  /**
   * Trocar a faixa reajusta o grau: a coral aceita 1 e a preta 6, então o
   * "5º grau" escolhido numa faixa não pode sobreviver à troca para outra.
   */
  function escolherFaixa(faixa) {
    setNovaGrad((g) => ({ ...g, faixa, graus: Math.min(Number(g.graus) || 0, maxGraus(faixa)) }))
  }

  const totalPresente = presencas.filter((p) => p.presente).length

  return (
    <Modal
      open
      onClose={onClose}
      title={aluno.nome}
      subtitle={`${aluno.filial_nome || 'Sem filial'} · ${aluno.email || '—'}`}
      largura={760}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Fechar</Button>
          {/* as duas abas gravam o MESMO vínculo (situação + unidade); só o
              rótulo muda, para dizer o que a aba está mexendo */}
          {(aba === 'dados' || aba === 'filial') && pode('gerenciarAlunos') && (
            <Button variant="primary" onClick={salvarDados} loading={salvando}>
              {aba === 'filial' ? 'Salvar unidade' : 'Salvar situação'}
            </Button>
          )}
        </>
      }
    >
      <div className="modal-body">
        <div className="hero" style={{ padding: 16 }}>
          <Avatar nome={aluno.nome} url={aluno.avatar_url} size="lg" />
          <div style={{ flex: 1, minWidth: 180 }}>
            <Belt faixa={aluno.faixa} graus={aluno.graus} tamanho="m" />
            <div className="small dim" style={{ marginTop: 4 }}>
              {numero(aluno.presencas_30d)} presença(s) em 30 dias · {numero(aluno.total_presencas)} no total ·
              último check-in {aluno.ultimo_checkin ? dataHora(aluno.ultimo_checkin) : '—'}
            </div>
          </div>
          <StatusBadge status={aluno.status} />
        </div>

        <div className="segmented" style={{ alignSelf: 'flex-start' }}>
          <button className={aba === 'dados' ? 'active' : ''} onClick={() => setAba('dados')}>Dados</button>
          <button className={aba === 'filial' ? 'active' : ''} onClick={() => setAba('filial')}>Filial</button>
          <button className={aba === 'graduacao' ? 'active' : ''} onClick={() => setAba('graduacao')}>Graduação</button>
          <button className={aba === 'presencas' ? 'active' : ''} onClick={() => setAba('presencas')}>Frequência</button>
          <button className={aba === 'feedback' ? 'active' : ''} onClick={() => setAba('feedback')}>Feedback</button>
        </div>

        {/* a aba Graduação não espera consulta nenhuma: o formulário de graduar
            só depende do aluno, e precisa aparecer mesmo que o histórico falhe */}
        {carregando && aba !== 'graduacao' ? (
          <Loading altura={160} />
        ) : aba === 'dados' ? (
          <>
            {/* o cadastro é da pessoa; a academia gerencia a situação dela */}
            <div className="form-grid">
              <Input label="Nome" span2 value={aluno.nome ?? ''} disabled />
              <Input label="Telefone" value={fmtTel(aluno.telefone)} disabled />
              <Select
                label="Situação nesta academia"
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                disabled={!pode('gerenciarAlunos')}
              >
                {STATUS_GERAL.map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
              <div className="span-2 small dim">
                E-mail: {aluno.email || '—'} · Academia: {aluno.academia_nome || '—'} ·
                Unidade: {aluno.filial_nome || 'não definida'}
              </div>
            </div>

            <Alert tom="info" icon={UserCog}>
              Nome, telefone e o restante do cadastro são <b>dados pessoais</b>: só a própria
              pessoa altera, em <b>Meu perfil</b> — ou o responsável, se for um dependente. Aqui
              a academia gerencia a <b>situação</b>, a <b>unidade</b> e a graduação.
            </Alert>

            {/* ----------------------------------------------------------
                Saúde e emergência: o que o professor precisa saber ANTES do
                treino — e que por isso mesmo não fica aberto na tela.
                Pedir é um ato, fica registrado, e o aluno vê quem pediu.
            ----------------------------------------------------------- */}
            {pode('verFichaSensivel') && (
              <div className="col" style={{ gap: 8 }}>
                {!sensivel ? (
                  <>
                    <Button
                      icon={HeartPulse}
                      loading={abrindoFicha}
                      onClick={abrirFichaSensivel}
                    >
                      Ver ficha de saúde e emergência
                    </Button>
                    <span className="small dim">
                      Dado sensível: ao abrir, o acesso é registrado com o seu nome e{' '}
                      {primeiroNome(aluno.nome)} pode ver esse registro.
                    </span>
                  </>
                ) : (
                  <div className="form-grid">
                    <Input
                      label="Contato de emergência"
                      span2
                      value={sensivel.contato_emergencia ?? '—'}
                      disabled
                    />
                    <Input
                      label="Nascimento"
                      value={sensivel.data_nascimento ? data(sensivel.data_nascimento) : '—'}
                      disabled
                    />
                    <Input
                      label="Peso / altura"
                      value={[
                        sensivel.peso_kg ? `${sensivel.peso_kg} kg` : null,
                        sensivel.altura_cm ? `${sensivel.altura_cm} cm` : null,
                      ].filter(Boolean).join(' · ') || '—'}
                      disabled
                    />
                    <Textarea
                      label="Restrições para o treino"
                      span2
                      rows={3}
                      value={sensivel.observacoes ?? 'Nada informado.'}
                      disabled
                    />
                    <div className="span-2 small dim">
                      Este acesso foi registrado. Use a informação só para conduzir o treino com
                      segurança.
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        ) : aba === 'filial' ? (
          /*
           * A unidade do aluno é atribuição da DIREÇÃO, não escolha de quem
           * treina — por isso ela mora aqui, e não em Meu perfil.
           *
           * É lotação, não cerca: o aluno continua podendo fazer check-in em
           * qualquer unidade da academia. O que a filial define é onde ele
           * conta nas listas, na chamada e no financeiro.
           */
          <>
            <div className="col" style={{ gap: 8 }}>
              <button
                type="button"
                className={`check-row${form.filial_id === '' ? ' on' : ''}`}
                disabled={!pode('gerenciarAlunos')}
                onClick={() => setForm({ ...form, filial_id: '' })}
              >
                <MapPin size={16} className="dim" />
                <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <div style={{ fontWeight: 560 }}>Sem unidade definida</div>
                  <div className="small dim">O aluno fica na academia, sem lotação numa filial.</div>
                </div>
                {form.filial_id === '' && <Check size={16} />}
              </button>

              {filiais.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`check-row${form.filial_id === f.id ? ' on' : ''}`}
                  disabled={!pode('gerenciarAlunos')}
                  onClick={() => setForm({ ...form, filial_id: f.id })}
                >
                  <MapPin size={16} className="dim" />
                  <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                    <div className="row-tight" style={{ gap: 6 }}>
                      <span style={{ fontWeight: 560 }}>{f.nome}</span>
                      {f.is_matriz && <Badge tom="brand">Matriz</Badge>}
                    </div>
                    <div className="small dim truncate">
                      {[f.bairro, f.cidade, f.uf].filter(Boolean).join(' · ') || 'Endereço não informado'}
                    </div>
                  </div>
                  {form.filial_id === f.id && <Check size={16} />}
                </button>
              ))}

              {filiais.length === 0 && (
                <Empty icon={MapPin} title="Nenhuma unidade ativa">
                  Cadastre as unidades desta academia em <b>Filiais</b> para poder lotar os alunos.
                </Empty>
              )}
            </div>

            <Alert tom="info" icon={MapPin}>
              A unidade é <b>lotação</b>, não restrição: {primeiroNome(aluno.nome)} continua
              podendo treinar — e marcar presença — em qualquer unidade desta academia. Quem
              define a filial é a direção; o aluno não altera isso pelo perfil dele.
            </Alert>
          </>
        ) : aba === 'graduacao' ? (
          <>
            {pode('graduar') ? (
              <form className="form-grid" onSubmit={graduar} style={{ alignItems: 'end' }}>
                <Select label="Nova faixa" value={novaGrad.faixa} onChange={(e) => escolherFaixa(e.target.value)}>
                  {FAIXAS.map((f) => <option key={f.valor} value={f.valor}>{f.label}</option>)}
                </Select>
                {/* só os graus que a faixa aceita: 4 nas coloridas, 6 na preta, 1 na coral.
                    O limite vai no RÓTULO, não em `hint`: a linha extra da dica mudaria a
                    altura do campo e desalinharia a fila (o form usa align-items: end). */}
                <Select
                  label={`Graus (até ${maxGraus(novaGrad.faixa)}º)`}
                  value={novaGrad.graus}
                  onChange={(e) => setNovaGrad({ ...novaGrad, graus: e.target.value })}
                >
                  {Array.from({ length: maxGraus(novaGrad.faixa) + 1 }, (_, g) => (
                    <option key={g} value={g}>{g}º grau</option>
                  ))}
                </Select>
                <Input label="Data" type="date" value={novaGrad.data} onChange={(e) => setNovaGrad({ ...novaGrad, data: e.target.value })} />
                <Button type="submit" variant="accent" icon={Award} loading={salvando}>Graduar</Button>
                <Textarea label="Observação" span2 rows={2} placeholder="Motivo, exame, campeonato…" value={novaGrad.observacao} onChange={(e) => setNovaGrad({ ...novaGrad, observacao: e.target.value })} />
              </form>
            ) : (
              <Alert tom="info" icon={Award}>
                Somente mestres, professores e o administrador podem conceder graduação.
              </Alert>
            )}

            {/* a evidência vem DEPOIS do formulário: a ação da aba é graduar */}
            {carregando ? (
              <Loading altura={120} />
            ) : (
              <>
                {/* o quanto falta pela matriz da academia — só medida: graduar
                    antes continua sendo decisão do mestre. A chave recarrega o
                    cálculo depois de uma graduação nova */}
                <div className="col" style={{ gap: 8 }}>
                  <b className="small">Rumo ao próximo passo</b>
                  <ProgressoDoAluno
                    key={graduacoes[0]?.id ?? 'sem-graduacao'}
                    academiaId={aluno.academia_id}
                    alunoId={aluno.id}
                    vazio={<span className="small dim">Sem dados de progresso para esta academia.</span>}
                  />
                </div>

                <TempoDeTreino
                  alunoId={aluno.id}
                  academiaId={aluno.academia_id}
                  ultimaGrad={graduacoes[0]?.data ?? null}
                />

                {graduacoes.length === 0 ? (
                  <Empty icon={Award} title="Sem histórico de graduação">A primeira faixa registrada aparece aqui.</Empty>
                ) : (
                  <div className="list">
                    {graduacoes.map((g) => (
                      <div className="list-item" key={g.id}>
                        <Belt faixa={g.faixa} graus={g.graus} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="small">{data(g.data)}</div>
                          {g.observacao && <div className="small dim truncate">{g.observacao}</div>}
                        </div>
                        <span className="small dim truncate">{g.concedida?.nome || '—'}</span>

                        <BaixarCertificado graduacao={g} compacto />

                        {/* corrigir e excluir são da direção da academia */}
                        {pode('corrigirGraduacao') && (
                          <div className="row-tight" style={{ gap: 4, flexWrap: 'nowrap' }}>
                            <button
                              className="icon-btn"
                              title="Corrigir esta graduação"
                              aria-label="Corrigir esta graduação"
                              onClick={() =>
                                setEditGrad({
                                  id: g.id,
                                  faixa: g.faixa,
                                  graus: g.graus ?? 0,
                                  data: String(g.data).slice(0, 10),
                                  observacao: g.observacao ?? '',
                                  // guardados para a confirmação mostrar o "como estava"
                                  faixa_original: g.faixa,
                                  graus_original: g.graus ?? 0,
                                })
                              }
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              className="icon-btn"
                              title="Excluir esta graduação"
                              aria-label="Excluir esta graduação"
                              onClick={() => removerGraduacao(g)}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        ) : aba === 'feedback' ? (
          <>
            {pode('darFeedback') ? (
              <form className="col" style={{ gap: 10 }} onSubmit={salvarFeedback}>
                <div className="form-grid" style={{ alignItems: 'end' }}>
                  <Select
                    label="Tipo"
                    value={novoFb.tipo}
                    onChange={(e) => setNovoFb({ ...novoFb, tipo: e.target.value })}
                  >
                    {TIPOS_FEEDBACK.map((t) => <option key={t.valor} value={t.valor}>{t.label}</option>)}
                  </Select>
                  <Button type="submit" variant="primary" icon={MessageSquare} loading={salvandoFb}>
                    Enviar feedback
                  </Button>
                  <Textarea
                    label={`O que você quer dizer a ${primeiroNome(aluno.nome)}`}
                    span2
                    rows={3}
                    placeholder="Ex.: evoluiu muito na passagem de guarda neste mês; tem chegado atrasado nos últimos treinos…"
                    value={novoFb.mensagem}
                    onChange={(e) => setNovoFb({ ...novoFb, mensagem: e.target.value })}
                  />
                </div>

                <Alert tom="info" icon={MessageSquare}>
                  O feedback é <b>só para {primeiroNome(aluno.nome)}</b>: aparece no alerta da barra
                  lateral dele e é lido em <b>Meu perfil</b>. Não é aviso da academia — nenhum outro
                  aluno vê.
                </Alert>
              </form>
            ) : (
              <Alert tom="info" icon={MessageSquare}>
                Escrever feedback é da direção e dos professores da academia.
              </Alert>
            )}

            {feedbacks.length === 0 ? (
              <Empty icon={MessageSquare} title="Nenhum feedback ainda">
                O retorno escrito aqui aparece para {primeiroNome(aluno.nome)} em <b>Meu perfil</b>.
              </Empty>
            ) : (
              <div className="list">
                {feedbacks.map((f) => (
                  <div className="list-item" key={f.id} style={{ alignItems: 'flex-start' }}>
                    {editFb?.id === f.id ? (
                      <div className="col" style={{ flex: 1, minWidth: 0, gap: 8 }}>
                        <div className="form-grid" style={{ alignItems: 'end' }}>
                          <Select
                            label="Tipo"
                            value={editFb.tipo}
                            onChange={(e) => setEditFb({ ...editFb, tipo: e.target.value })}
                          >
                            {TIPOS_FEEDBACK.map((t) => <option key={t.valor} value={t.valor}>{t.label}</option>)}
                          </Select>
                          <Textarea
                            label="Feedback"
                            span2
                            rows={3}
                            value={editFb.mensagem}
                            onChange={(e) => setEditFb({ ...editFb, mensagem: e.target.value })}
                          />
                        </div>
                        <div className="row-tight" style={{ gap: 6 }}>
                          <Button variant="primary" icon={Check} loading={salvandoFb} onClick={salvarEdicaoFeedback}>
                            Salvar correção
                          </Button>
                          <Button icon={X} onClick={() => setEditFb(null)}>Cancelar</Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="row-tight" style={{ gap: 6 }}>
                            <Badge tom={TOM_FEEDBACK[f.tipo] ?? 'brand'}>
                              {ROTULO_FEEDBACK[f.tipo] ?? f.tipo}
                            </Badge>
                            {/* saber se o aluno leu muda o que o professor faz
                                em seguida: cobrar em aula, ou esperar */}
                            <Badge tom={f.lido_em ? 'ok' : 'warn'}>
                              {f.lido_em ? 'Lido' : 'Não lido'}
                            </Badge>
                          </div>
                          <div style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{f.mensagem}</div>
                          <div className="small dim" style={{ marginTop: 6 }}>
                            {f.autor?.nome || '—'} · {dataHora(f.created_at)}
                          </div>
                        </div>

                        {/* quem escreveu corrige o que escreveu; a direção
                            corrige qualquer um (a policy repete exatamente) */}
                        {(f.autor_id === profile?.id || pode('corrigirFeedback')) && (
                          <div className="row-tight" style={{ gap: 4, flexWrap: 'nowrap' }}>
                            <button
                              className="icon-btn"
                              title="Corrigir este feedback"
                              aria-label="Corrigir este feedback"
                              onClick={() => setEditFb({ id: f.id, tipo: f.tipo, mensagem: f.mensagem })}
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              className="icon-btn"
                              title="Excluir este feedback"
                              aria-label="Excluir este feedback"
                              onClick={() => removerFeedback(f)}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="row">
              <Badge tom="ok">{numero(totalPresente)} presenças</Badge>
              <Badge>{numero(presencas.length - totalPresente)} faltas</Badge>
              <span className="small dim">Últimos 20 registros</span>
            </div>
            {presencas.length === 0 ? (
              <Empty icon={CalendarCheck} title="Nenhum registro de presença">
                Os check-ins feitos pelo aluno aparecem aqui.
              </Empty>
            ) : (
              <div className="list">
                {presencas.map((p) => {
                  const treinado = conteudo[p.id]
                  return (
                    <div className="list-item" key={p.id}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 550 }}>
                          {p.aula?.titulo || 'Treino'}
                          {treinado?.minutos > 0 && (
                            <span className="small dim"> · {duracao(treinado.minutos)}</span>
                          )}
                        </div>
                        <div className="small dim">{data(p.aula?.data)}</div>
                        {treinado?.nomes?.length > 0 && (
                          <div className="small dim truncate">{treinado.nomes.join(' · ')}</div>
                        )}
                      </div>
                      <Badge tom={p.presente ? 'ok' : 'danger'}>{p.presente ? 'Presente' : 'Falta'}</Badge>
                    </div>
                  )
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* correção de uma graduação já registrada, em modal próprio */}
      <Modal
        open={Boolean(editGrad)}
        onClose={() => setEditGrad(null)}
        title="Corrigir graduação"
        subtitle={editGrad ? `${aluno.nome} · registrada em ${data(editGrad.data)}` : undefined}
        largura={520}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditGrad(null)}>Cancelar</Button>
            <Button variant="primary" icon={Pencil} loading={salvando} onClick={salvarCorrecao}>
              Salvar correção
            </Button>
          </>
        }
      >
        {editGrad && (
          <form className="modal-body" onSubmit={salvarCorrecao}>
            <Alert tom="warn" icon={Award}>
              Como está hoje: <b>{descreverFaixa(editGrad.faixa_original, editGrad.graus_original)}</b>.
              Se esta for a graduação mais recente, corrigi-la muda a faixa atual do aluno.
            </Alert>

            <div className="form-grid">
              <Select
                label="Faixa"
                value={editGrad.faixa}
                onChange={(e) =>
                  setEditGrad((g) => ({
                    ...g,
                    faixa: e.target.value,
                    // o grau precisa caber na faixa nova: a coral aceita 1, a preta 6
                    graus: Math.min(Number(g.graus) || 0, maxGraus(e.target.value)),
                  }))
                }
              >
                {FAIXAS.map((f) => <option key={f.valor} value={f.valor}>{f.label}</option>)}
              </Select>
              <Select
                label={`Graus (até ${maxGraus(editGrad.faixa)}º)`}
                value={editGrad.graus}
                onChange={(e) => setEditGrad({ ...editGrad, graus: e.target.value })}
              >
                {Array.from({ length: maxGraus(editGrad.faixa) + 1 }, (_, g) => (
                  <option key={g} value={g}>{g}º grau</option>
                ))}
              </Select>
              <Input
                label="Data"
                type="date"
                span2
                value={editGrad.data}
                onChange={(e) => setEditGrad({ ...editGrad, data: e.target.value })}
              />
              <Textarea
                label="Observação"
                span2
                rows={2}
                placeholder="Motivo, exame, campeonato…"
                value={editGrad.observacao}
                onChange={(e) => setEditGrad({ ...editGrad, observacao: e.target.value })}
              />
            </div>

            {/* o Enter dentro do formulário salva, como no resto do app */}
          </form>
        )}
      </Modal>
    </Modal>
  )
}
