import { useCallback, useMemo, useRef, useState } from 'react'
import {
  Check,
  ClipboardList,
  Clock,
  Coffee,
  Copy,
  GripVertical,
  Lock,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import { BarraTempo, DESCANSO } from '../components/PlanoTempo'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import {
  DIAS_SEMANA,
  ETAPAS_TREINO,
  ETAPA_TREINO_MAP,
  MODALIDADES,
  MODALIDADE_MAP,
} from '../lib/constants'
import { data as fmtData, duracao as emHoras, hojeISO, hora, numero } from '../lib/format'
import {
  Alert,
  Badge,
  Button,
  Card,
  Empty,
  Input,
  Loading,
  Modal,
  Segmented,
  Select,
  SelectMenu,
  Textarea,
} from '../components/ui'

/** Minutos sugeridos ao incluir um item. */
const PADRAO_MIN = { AQUECIMENTO: 10, TECNICA: 15, SPARRING: 20, DESCANSO: 5 }

/** Etapa → coluna de minutos correspondente em vw_planos_treino. */
const CAMPO_MIN = {
  AQUECIMENTO: 'aquecimento_min',
  TECNICA: 'tecnica_min',
  SPARRING: 'sparring_min',
}

/** Duração do horário em minutos. */
function duracaoMin(h) {
  if (!h?.hora_inicio || !h?.hora_fim) return 0
  const [hi, mi] = String(h.hora_inicio).split(':').map(Number)
  const [hf, mf] = String(h.hora_fim).split(':').map(Number)
  return hf * 60 + mf - (hi * 60 + mi)
}

/** Dois períodos fechados se cruzam? Datas ISO comparam como texto. */
const periodosCruzam = (a1, a2, b1, b2) => a1 <= b2 && b1 <= a2

const somarDias = (iso, dias) => {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + dias)
  return d.toISOString().slice(0, 10)
}

const emDias = (dias) => somarDias(hojeISO(), dias)

const diasEntre = (a, b) =>
  Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000)

/**
 * Período da cópia: o ciclo seguinte, começando no dia após o fim do original
 * (ou hoje, se ele já terminou) e com a mesma duração. Assim a cópia herda os
 * mesmos horários sem colidir com o plano de origem.
 */
function proximoCiclo(plano) {
  const dur = Math.max(0, diasEntre(plano.data_inicio, plano.data_fim))
  const depois = somarDias(plano.data_fim, 1)
  const inicio = depois > hojeISO() ? depois : hojeISO()
  return { data_inicio: inicio, data_fim: somarDias(inicio, dur) }
}

const rotuloHorario = (h) =>
  h ? `${DIAS_SEMANA[h.dia_semana]?.curto} · ${hora(h.hora_inicio)}–${hora(h.hora_fim)}` : ''

const somar = (itens) => (itens ?? []).reduce((s, i) => s + (Number(i.minutos) || 0), 0)

/**
 * A sequência de itens de um plano, para desenhar a barra.
 *
 * `sequencia` só existe depois de rodar a versão nova do schema. Sem ela, a
 * barra é montada com os totais por etapa — perde a ordem real, mas o card
 * continua mostrando a divisão do treino em vez de uma barra vazia.
 */
function sequenciaDoPlano(p) {
  if (Array.isArray(p.sequencia) && p.sequencia.length) return p.sequencia

  return [
    ...ETAPAS_TREINO.map((e) => ({ etapa: e.valor, minutos: p[CAMPO_MIN[e.valor]] || 0 })),
    { descanso: true, minutos: p.descanso_min || 0 },
  ].filter((i) => i.minutos > 0)
}

export default function Planejamento() {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  // `pode` do contexto: o papel que vale é o desta academia
  const { academiaId, academia, pode } = useAcademia()
  const [filiais, setFiliais] = useState([])
  const [horarios, setHorarios] = useState([])
  const [tecnicas, setTecnicas] = useState([])
  const [planos, setPlanos] = useState([])
  const [ocupacoes, setOcupacoes] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [busca, setBusca] = useState('')
  const [editor, setEditor] = useState(null)
  const chaveRef = useRef(0)

  const podePlanejar = pode('planejarTreino')

  // o que a academia oferece, escolhido no modal dela
  const modalidadesDaAcademia = useMemo(() => {
    const dela = academia?.modalidades?.length ? academia.modalidades : ['JIU_JITSU']
    return MODALIDADES.filter((m) => dela.includes(m.valor))
  }, [academia])
  const umaModalidade = modalidadesDaAcademia.length <= 1

  // tudo é da academia selecionada — sem esse recorte no servidor, a tela
  // baixaria a grade e o acervo de todas as academias do sistema
  const buscar = useCallback(async (vale) => {
    if (!academiaId) {
      setFiliais([]); setHorarios([]); setTecnicas([]); setPlanos([]); setOcupacoes([])
      setCarregando(false)
      return
    }

    const [f, h, t, p, ph] = await Promise.all([
      supabase.from('filiais').select('id, nome, academia_id')
        .eq('academia_id', academiaId).eq('status', 'ATIVO').order('nome'),
      supabase.from('vw_horarios').select('*')
        .eq('academia_id', academiaId).eq('status', 'ATIVO').order('dia_semana').order('hora_inicio'),
      supabase.from('vw_tecnicas').select('*')
        .eq('academia_id', academiaId).eq('status', 'ATIVO').order('nome'),
      supabase.from('vw_planos_treino').select('*')
        .eq('academia_id', academiaId).order('data_inicio', { ascending: false }).limit(200),
      supabase.from('vw_plano_horarios').select('plano_id, horario_id, plano_titulo, data_inicio, data_fim')
        .eq('academia_id', academiaId),
    ])

    if (!vale(f, h, t, p, ph)) return
    if (p.error) toastErro(traduzErro(p.error))
    setFiliais(f.data ?? [])
    setHorarios(h.data ?? [])
    setTecnicas(t.data ?? [])
    setPlanos(p.data ?? [])
    setOcupacoes(ph.data ?? [])
    setCarregando(false)
  }, [academiaId, toastErro])

  const carregar = useCarga(buscar, ['planos_treino', 'plano_itens', 'plano_horarios', 'horarios', 'horario_professores', 'tecnicas', 'filiais', 'profiles'], setCarregando)

  const filtrados = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    if (!termo) return planos
    return planos.filter((p) =>
      [p.titulo, p.objetivo, p.unidades].filter(Boolean).join(' ').toLowerCase().includes(termo),
    )
  }, [planos, busca])

  /* --------------------------- abrir o editor --------------------------- */

  function abrirNovo() {
    chaveRef.current = 0
    setEditor({
      id: null,
      academia_id: academiaId,
      data_inicio: hojeISO(),
      data_fim: emDias(30),
      titulo: '',
      objetivo: '',
      observacoes: '',
      // o mesmo plano pode valer para mais de uma modalidade; começa com uma
      modalidades: [modalidadesDaAcademia[0]?.valor ?? 'JIU_JITSU'],
      horarios: [],
      itens: [],
    })
  }

  async function abrirPlano(p, { duplicar = false } = {}) {
    const { data, error } = await supabase
      .from('plano_itens')
      .select('*')
      .eq('plano_id', p.id)
      .order('ordem')

    if (error) return toastErro(traduzErro(error))

    const periodo = duplicar ? proximoCiclo(p) : { data_inicio: p.data_inicio, data_fim: p.data_fim }

    chaveRef.current = 0
    setEditor({
      id: duplicar ? null : p.id,
      academia_id: p.academia_id,
      ...periodo,
      titulo: duplicar ? `${p.titulo || 'Planejamento'} (cópia)` : (p.titulo ?? ''),
      objetivo: p.objetivo ?? '',
      observacoes: p.observacoes ?? '',
      modalidades: p.modalidades?.length ? p.modalidades : ['JIU_JITSU'],
      // a cópia herda os mesmos horários: o período seguinte não conflita com o
      // original, e é justamente disso que se trata duplicar um ciclo
      horarios: ocupacoes.filter((o) => o.plano_id === p.id).map((o) => o.horario_id),
      itens: (data ?? []).map((i) => ({
        chave: ++chaveRef.current,
        tecnica_id: i.tecnica_id,
        etapa: i.etapa,
        descanso: i.descanso,
        descricao: i.descricao ?? '',
        minutos: i.minutos,
      })),
    })
  }

  /* ------------------------------ o editor ------------------------------ */

  const mudar = (campos) => setEditor((e) => ({ ...e, ...campos }))

  const horariosDaAcademia = useMemo(() => {
    if (!editor) return []
    const daAcademia = new Set(
      filiais.filter((f) => f.academia_id === editor.academia_id).map((f) => f.id),
    )
    return horarios.filter((h) => daAcademia.has(h.filial_id))
  }, [horarios, filiais, editor])

  /** Horários já comprometidos com outro plano no período escolhido. */
  const conflitos = useMemo(() => {
    if (!editor) return new Map()
    const mapa = new Map()
    for (const o of ocupacoes) {
      if (o.plano_id === editor.id) continue
      if (periodosCruzam(o.data_inicio, o.data_fim, editor.data_inicio, editor.data_fim)) {
        mapa.set(o.horario_id, o.plano_titulo || 'sem título')
      }
    }
    return mapa
  }, [ocupacoes, editor])

  const escolhidos = editor?.horarios ?? []
  const totalMin = somar(editor?.itens)
  // o treino precisa caber no horário mais curto entre os escolhidos
  const duracao = escolhidos.length
    ? Math.min(...escolhidos.map((id) => duracaoMin(horarios.find((h) => h.id === id))))
    : 0
  const restante = duracao - totalMin
  const estourou = duracao > 0 && totalMin > duracao

  function alternarHorario(id) {
    if (conflitos.has(id)) return
    setEditor((e) => ({
      ...e,
      horarios: e.horarios.includes(id) ? e.horarios.filter((h) => h !== id) : [...e.horarios, id],
    }))
  }

  /** Marca ou desmarca vários horários de uma vez (atalho "Todos"). */
  function marcarHorarios(ids, marcar) {
    setEditor((e) => {
      const set = new Set(e.horarios)
      for (const id of ids) {
        if (marcar) set.add(id)
        else set.delete(id)
      }
      return { ...e, horarios: [...set] }
    })
  }

  function adicionar({ etapa = null, tecnicaId = null, descanso = false }) {
    const padrao = descanso ? PADRAO_MIN.DESCANSO : PADRAO_MIN[etapa] ?? 10
    const minutos = restante > 0 ? Math.min(padrao, restante) : padrao

    setEditor((e) => ({
      ...e,
      itens: [
        ...e.itens,
        {
          chave: ++chaveRef.current,
          tecnica_id: tecnicaId,
          etapa: descanso ? null : etapa,
          descanso,
          descricao: '',
          minutos,
        },
      ],
    }))
  }

  // cadastrar técnica é mais estreito que planejar: o instrutor monta a aula,
  // mas o acervo é da direção e do professor (pode_gerir_tecnicas no banco)
  const podeCriarTecnica = pode('gerenciarTecnicas')

  /**
   * Técnica nova sem sair do editor: entra no acervo da academia e já na
   * sequência, na etapa escolhida. Devolve se deu certo, para o modal fechar.
   */
  async function criarTecnica({ etapa, nome, descricao }) {
    const { data, error } = await supabase
      .from('tecnicas')
      .insert({
        academia_id: editor.academia_id,
        etapa,
        nome: nome.trim(),
        descricao: descricao.trim() || null,
        created_by: profile?.id,
        // a técnica nasce marcada para as mesmas modalidades do plano que a
        // está criando — é para elas que ela acabou de ser escrita
        modalidades: editor.modalidades,
      })
      .select('*')
      .single()

    if (error) {
      toastErro(traduzErro(error))
      return false
    }

    setTecnicas((ts) => [...ts, data].sort((a, b) => a.nome.localeCompare(b.nome)))
    adicionar({ etapa, tecnicaId: data.id })
    sucesso(`"${data.nome}" entrou no acervo e na sequência da aula.`)
    return true
  }

  const remover = (chave) =>
    setEditor((e) => ({ ...e, itens: e.itens.filter((i) => i.chave !== chave) }))

  const alterarItem = (chave, campos) =>
    setEditor((e) => ({
      ...e,
      itens: e.itens.map((i) => (i.chave === chave ? { ...i, ...campos } : i)),
    }))

  /** Move um item de posição — usado pelo arrastar e pelas setas. */
  const mover = useCallback((de, para) => {
    setEditor((e) => {
      if (de === para || de == null || para == null) return e
      if (para < 0 || para >= e.itens.length) return e
      const itens = [...e.itens]
      const [item] = itens.splice(de, 1)
      itens.splice(para, 0, item)
      return { ...e, itens }
    })
  }, [])

  async function salvar() {
    if (!editor.academia_id) return toastErro('Selecione a academia.')
    if (!editor.data_inicio || !editor.data_fim) return toastErro('Informe o período do planejamento.')
    if (editor.data_fim < editor.data_inicio) {
      return toastErro('A data final não pode ser anterior à inicial.')
    }
    if (!escolhidos.length) return toastErro('Escolha ao menos um horário.')
    if (!editor.itens.length) return toastErro('Inclua ao menos uma atividade.')
    if (estourou) {
      return toastErro(`O planejamento soma ${emHoras(totalMin)} e o treino mais curto tem ${emHoras(duracao)}.`)
    }

    const semConteudo = editor.itens.find(
      (i) => !i.descanso && !i.tecnica_id && !String(i.descricao).trim(),
    )
    if (semConteudo) return toastErro('Há um item livre sem descrição. Preencha ou remova.')

    const semTempo = editor.itens.find((i) => !(Number(i.minutos) >= 1 && Number(i.minutos) <= 300))
    if (semTempo) return toastErro('Todo item precisa de um tempo entre 1 e 300 minutos.')

    setSalvando(true)
    const { error } = await supabase.rpc('salvar_plano_treino', {
      p_id: editor.id,
      p_academia: editor.academia_id,
      p_inicio: editor.data_inicio,
      p_fim: editor.data_fim,
      p_titulo: editor.titulo,
      p_objetivo: editor.objetivo,
      p_observacoes: editor.observacoes,
      p_horarios: escolhidos,
      p_modalidades: editor.modalidades,
      p_itens: editor.itens.map((i) => ({
        tecnica_id: i.tecnica_id ?? '',
        etapa: i.etapa ?? '',
        descanso: Boolean(i.descanso),
        descricao: i.descricao ?? '',
        minutos: Number(i.minutos) || 0,
      })),
    })

    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso(editor.id ? 'Planejamento atualizado.' : 'Planejamento criado.')
    setEditor(null)
    carregar()
  }

  async function excluir(p) {
    const ok = await confirmar({
      titulo: 'Excluir este planejamento?',
      item: p.titulo || `${fmtData(p.data_inicio)} a ${fmtData(p.data_fim)}`,
      mensagem: `${numero(p.total_horarios)} horário(s) voltam a ficar livres. As presenças não são afetadas.`,
      confirmar: 'Excluir planejamento',
    })
    if (!ok) return

    const { error } = await supabase.from('planos_treino').delete().eq('id', p.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Planejamento excluído.')
    carregar()
  }

  if (carregando) {
    return <div className="page"><Loading texto="Carregando planejamentos…" altura={380} /></div>
  }

  return (
    <div className="page">
      <div className="page-head">
        {podePlanejar && (
          <div className="page-actions">
            <Button variant="primary" icon={Plus} onClick={abrirNovo} disabled={!horarios.length}>
              Novo planejamento
            </Button>
          </div>
        )}
      </div>

      {!academiaId && <EscolhaAcademia acao="planejar" />}

      {academiaId && !tecnicas.length && (
        <Alert tom="warn" icon={ClipboardList}>
          O acervo de técnicas de {academia?.nome} está vazio. Cadastre em <b>Técnicas</b> o que
          a academia usa em cada etapa — é de lá que sai o conteúdo do planejamento.
        </Alert>
      )}

      {academiaId && (
      <>
      <Card className="card-pad">
        <div className="input-icon">
          <Search size={16} />
          <input
            className="input"
            placeholder="Buscar por título, objetivo ou unidade…"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>
      </Card>

      {filtrados.length === 0 ? (
        <Card className="card-pad">
          <Empty
            icon={ClipboardList}
            title={busca ? 'Nada encontrado' : 'Nenhum planejamento ainda'}
            action={
              podePlanejar && !busca ? (
                <Button variant="primary" icon={Plus} onClick={abrirNovo} disabled={!horarios.length}>
                  Criar o primeiro
                </Button>
              ) : null
            }
          >
            {busca
              ? 'Tente outro termo.'
              : 'Monte a sequência da aula e escolha em quais horários ela será aplicada.'}
          </Empty>
        </Card>
      ) : (
        <div className="grid grid-cards">
          {filtrados.map((p) => (
            <Card key={p.id} className="card-pad" hover>
              <div className="row" style={{ justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0 }}>
                  <b className="truncate" style={{ fontSize: '1rem' }}>
                    {p.titulo || 'Planejamento sem título'}
                  </b>
                  <div className="small dim">
                    {fmtData(p.data_inicio)} a {fmtData(p.data_fim)}
                  </div>
                </div>
                <Badge tom={p.data_fim < hojeISO() ? undefined : 'brand'}>
                  {p.data_fim < hojeISO() ? 'Encerrado' : 'Vigente'}
                </Badge>
              </div>

              {p.objetivo && <p className="small dim" style={{ marginTop: 8 }}>{p.objetivo}</p>}

              <div className="row-tight" style={{ gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
                {!umaModalidade &&
                  (p.modalidades ?? []).map((m) => (
                    <Badge key={m} tom={MODALIDADE_MAP[m]?.tom}>
                      {MODALIDADE_MAP[m]?.label ?? m}
                    </Badge>
                  ))}
                <Badge tom="info">{numero(p.total_horarios)} horário(s)</Badge>
                <Badge>{numero(p.total_filiais)} unidade(s)</Badge>
                {p.unidades && <span className="small dim truncate">{p.unidades}</span>}
              </div>

              <div style={{ marginTop: 12 }}>
                <BarraTempo duracao={p.duracao_min} itens={sequenciaDoPlano(p)} />
                <div className="row-tight small dim" style={{ gap: 10, marginTop: 8, flexWrap: 'wrap' }}>
                  <span className="row-tight" style={{ gap: 4 }}>
                    <Clock size={12} /> {emHoras(p.total_min)}
                    {p.duracao_min ? ` de ${emHoras(p.duracao_min)}` : ''}
                  </span>
                  {ETAPAS_TREINO.map((e) => {
                    const min = p[CAMPO_MIN[e.valor]]
                    return min ? (
                      <span key={e.valor} className="row-tight" style={{ gap: 4 }}>
                        <i className="plano-ponto" style={{ background: e.cor }} />
                        {e.label} {min}′
                      </span>
                    ) : null
                  })}
                  {p.descanso_min > 0 && (
                    <span className="row-tight" style={{ gap: 4 }}>
                      <i className="plano-ponto" style={{ background: DESCANSO.cor }} />
                      Descanso {p.descanso_min}′
                    </span>
                  )}
                </div>
              </div>

              {podePlanejar && (
                <div className="row" style={{ gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
                  <Button size="sm" variant="ghost" icon={Copy} onClick={() => abrirPlano(p, { duplicar: true })}>
                    Duplicar
                  </Button>
                  <Button size="sm" variant="ghost" icon={Pencil} onClick={() => abrirPlano(p)}>
                    Editar
                  </Button>
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={() => excluir(p)}>
                    Excluir
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      </>
      )}

      {/* ------------------------------ editor ------------------------------ */}
      <Modal
        open={Boolean(editor)}
        onClose={() => setEditor(null)}
        title={editor?.id ? 'Editar planejamento' : 'Novo planejamento'}
        subtitle={
          escolhidos.length ? (
            <ResumoTempo horarios={escolhidos.length} duracao={duracao} itens={editor?.itens ?? []} />
          ) : (
            'Escolha o período e os horários em que o treino será aplicado'
          )
        }
        largura={820}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditor(null)}>Cancelar</Button>
            <Button variant="primary" onClick={salvar} loading={salvando} disabled={estourou}>
              {editor?.id ? 'Salvar alterações' : 'Criar planejamento'}
            </Button>
          </>
        }
      >
        {editor && (
          <div className="modal-body">
            <div className="form-grid">
              <Input
                label="Vale de"
                type="date"
                value={editor.data_inicio}
                onChange={(e) => mudar({ data_inicio: e.target.value })}
              />
              <Input
                label="Até (data limite)"
                type="date"
                hint="Até quando o plano fica atribuído aos horários"
                value={editor.data_fim}
                onChange={(e) => mudar({ data_fim: e.target.value })}
              />
              <Input
                label="Título"
                placeholder="Ex.: Ciclo de passagem de guarda"
                value={editor.titulo}
                onChange={(e) => mudar({ titulo: e.target.value })}
              />
              <Input
                label="Objetivo"
                placeholder="O que o aluno deve levar da aula"
                value={editor.objetivo}
                onChange={(e) => mudar({ objetivo: e.target.value })}
              />
            </div>

            <div className="field">
              <label className="field-label">Modalidades</label>
              <div className="chips">
                {modalidadesDaAcademia.map((m) => {
                  const on = editor.modalidades.includes(m.valor)
                  return (
                    <button
                      key={m.valor}
                      type="button"
                      className={`chip${on ? ' on' : ''}`}
                      onClick={() => mudar({
                        // desmarcar a última é recusado: o plano precisa de
                        // pelo menos uma modalidade
                        modalidades: on
                          ? (editor.modalidades.length > 1
                              ? editor.modalidades.filter((v) => v !== m.valor)
                              : editor.modalidades)
                          : [...editor.modalidades, m.valor],
                      })}
                    >
                      {on && <Check size={13} />}
                      {m.label}
                    </button>
                  )
                })}
              </div>
              <span className="field-hint">
                Marque quantas quiser: o mesmo planejamento pode ser aplicado em modalidades
                diferentes. Onde ele vale de fato são os horários escolhidos abaixo.
              </span>
            </div>

            <SeletorHorarios
              filiais={filiais.filter((f) => f.academia_id === editor.academia_id)}
              horarios={horariosDaAcademia}
              escolhidos={escolhidos}
              conflitos={conflitos}
              onAlternar={alternarHorario}
              onMarcarVarios={marcarHorarios}
            />

            {estourou && (
              <Alert tom="danger" icon={Clock}>
                O planejamento não cabe no horário mais curto que você escolheu. Reduza tempos,
                remova itens ou tire esse horário da lista.
              </Alert>
            )}

            <LinhaDoTempo
              itens={editor.itens}
              // o acervo oferecido segue as modalidades do plano: planejando
              // um treino de Judô, não faz sentido listar técnica só de
              // Jiu-Jitsu. Técnica sem a coluna (banco ainda não migrado)
              // continua aparecendo, senão a lista ficaria vazia.
              tecnicas={tecnicas.filter(
                (t) =>
                  t.academia_id === editor.academia_id &&
                  (!t.modalidades || t.modalidades.some((m) => editor.modalidades.includes(m))),
              )}
              onAdicionar={adicionar}
              onAlterar={alterarItem}
              onRemover={remover}
              onMover={mover}
              podeCriarTecnica={podeCriarTecnica}
              onCriarTecnica={criarTecnica}
            />

            <Textarea
              label="Observações"
              rows={2}
              placeholder="Material necessário, avisos, adaptações…"
              value={editor.observacoes}
              onChange={(e) => mudar({ observacoes: e.target.value })}
            />
          </div>
        )}
      </Modal>
    </div>
  )
}

/* ---------------------------------------------------------------------- */

/** Quanto já foi planejado. Fica no cabeçalho do modal, sempre à vista. */
function ResumoTempo({ horarios, duracao, itens }) {
  const total = somar(itens)
  const restante = duracao - total
  const estourou = duracao > 0 && total > duracao

  return (
    <div className="col" style={{ gap: 6, marginTop: 6 }}>
      <div className="row-tight" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span>{numero(horarios)} horário(s)</span>
        <span>·</span>
        <span>
          <b style={{ color: 'var(--text)' }}>{emHoras(total)}</b>
          {duracao > 0 ? ` de ${emHoras(duracao)}` : ' planejados'}
        </span>
        {duracao > 0 && (
          <Badge tom={estourou ? 'danger' : restante === 0 ? 'ok' : undefined}>
            {estourou ? `+${emHoras(total - duracao)}` : `${emHoras(restante)} livres`}
          </Badge>
        )}
      </div>
      <BarraTempo duracao={duracao} itens={itens} />
    </div>
  )
}

/** Unidades e horários em que o plano será aplicado. */
function SeletorHorarios({ filiais, horarios, escolhidos, conflitos, onAlternar, onMarcarVarios }) {
  const porFilial = filiais
    .map((f) => ({ filial: f, itens: horarios.filter((h) => h.filial_id === f.id) }))
    .filter((g) => g.itens.length)

  if (!porFilial.length) {
    return (
      <Alert tom="info" icon={Clock}>
        Nenhum horário ativo nesta academia. Cadastre a grade em <b>Horários</b> antes de planejar.
      </Alert>
    )
  }

  return (
    <div className="plano-etapa">
      <div className="plano-etapa-cab">
        <b>Onde aplicar</b>
        <span className="small dim">
          {numero(escolhidos.length)} de {numero(horarios.length)} horário(s)
        </span>
      </div>

      {porFilial.map(({ filial, itens }) => {
        const livres = itens.filter((h) => !conflitos.has(h.id))
        const marcados = itens.filter((h) => escolhidos.includes(h.id)).length
        const todosMarcados = livres.length > 0 && livres.every((h) => escolhidos.includes(h.id))

        return (
          <div key={filial.id} className="col" style={{ gap: 6 }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
              <span className="small" style={{ fontWeight: 570 }}>
                {filial.nome} <span className="dim">({marcados}/{itens.length})</span>
              </span>
              {livres.length > 0 && (
                <button
                  type="button"
                  className="link-btn small"
                  onClick={() => onMarcarVarios(livres.map((h) => h.id), !todosMarcados)}
                >
                  {todosMarcados ? 'Limpar' : 'Todos'}
                </button>
              )}
            </div>

            <div className="chips">
              {itens.map((h) => {
                const ocupado = conflitos.get(h.id)
                const ativo = escolhidos.includes(h.id)
                return (
                  <button
                    key={h.id}
                    type="button"
                    className={`chip${ativo ? ' on' : ''}${ocupado ? ' off' : ''}`}
                    disabled={Boolean(ocupado)}
                    title={ocupado ? `Já está com o planejamento "${ocupado}" neste período` : undefined}
                    onClick={() => onAlternar(h.id)}
                  >
                    {ocupado && <Lock size={11} />}
                    {rotuloHorario(h)}
                    <span className="dim"> · {emHoras(duracaoMin(h))}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** A sequência da aula: itens ordenáveis por arrastar ou pelas setas. */
function LinhaDoTempo({
  itens,
  tecnicas,
  onAdicionar,
  onAlterar,
  onRemover,
  onMover,
  podeCriarTecnica,
  onCriarTecnica,
}) {
  const [etapa, setEtapa] = useState('AQUECIMENTO')
  const [escolha, setEscolha] = useState('')
  // técnica sendo cadastrada sem sair do editor: { etapa, nome, descricao }
  const [nova, setNova] = useState(null)
  const [criando, setCriando] = useState(false)

  async function salvarNova(e) {
    e?.preventDefault()
    if (!nova || nova.nome.trim().length < 2 || criando) return
    setCriando(true)
    const ok = await onCriarTecnica(nova)
    setCriando(false)
    if (ok) {
      setEtapa(nova.etapa)
      setNova(null)
    }
  }
  const [arrastando, setArrastando] = useState(null)
  // o arrasto só vale a partir da alça: com a linha inteira arrastável, não dá
  // para selecionar texto dentro dos campos
  const [pegou, setPegou] = useState(false)

  const usadas = new Set(itens.map((i) => i.tecnica_id).filter(Boolean))
  const disponiveis = tecnicas.filter((t) => t.etapa === etapa && !usadas.has(t.id))

  function incluir() {
    if (!escolha) return
    onAdicionar({ etapa, tecnicaId: escolha })
    setEscolha('')
  }

  return (
    <div className="plano-etapa">
      <div className="plano-etapa-cab">
        <b>Sequência da aula</b>
        <span className="small dim">
          {itens.length ? 'Arraste para reordenar' : 'Nenhuma atividade ainda'}
        </span>
      </div>

      {itens.map((item, i) => {
        const tecnica = tecnicas.find((t) => t.id === item.tecnica_id)
        const info = item.descanso ? DESCANSO : ETAPA_TREINO_MAP[item.etapa]

        return (
          <div
            key={item.chave}
            className={`plano-item${arrastando === i ? ' arrastando' : ''}`}
            draggable={pegou}
            onDragStart={() => setArrastando(i)}
            onDragEnd={() => { setArrastando(null); setPegou(false) }}
            onDragOver={(e) => {
              e.preventDefault()
              if (arrastando === null || arrastando === i) return
              onMover(arrastando, i)
              setArrastando(i)
            }}
            onDrop={(e) => e.preventDefault()}
          >
            <span
              className="plano-arrasta"
              title="Arraste para reordenar"
              onPointerDown={() => setPegou(true)}
              onPointerUp={() => setPegou(false)}
            >
              <GripVertical size={15} />
            </span>

            <i className="plano-ponto" style={{ background: info?.cor ?? DESCANSO.cor }} />

            <div style={{ flex: 1, minWidth: 0 }}>
              {item.descanso ? (
                <div className="row-tight" style={{ gap: 6 }}>
                  <Coffee size={14} />
                  <input
                    className="input"
                    placeholder="Descanso — água, troca de par…"
                    value={item.descricao}
                    onChange={(e) => onAlterar(item.chave, { descricao: e.target.value })}
                  />
                </div>
              ) : item.tecnica_id ? (
                // a técnica escolhida continua editável: troque sem remover o
                // item e sem perder o tempo e a posição já ajustados
                <SelectMenu
                  value={item.tecnica_id}
                  onChange={(e) => onAlterar(item.chave, { tecnica_id: e.target.value })}
                  aria-label={`Técnica de ${info?.label}`}
                  options={tecnicas
                    .filter(
                      (t) =>
                        t.etapa === item.etapa &&
                        (t.id === item.tecnica_id || !usadas.has(t.id)),
                    )
                    .map((t) => ({ value: t.id, label: t.nome }))}
                  placeholder={tecnica ? undefined : 'Técnica removida do acervo'}
                />
              ) : (
                <input
                  className="input"
                  placeholder={`Atividade livre de ${info?.label?.toLowerCase()}`}
                  value={item.descricao}
                  onChange={(e) => onAlterar(item.chave, { descricao: e.target.value })}
                />
              )}
            </div>

            <input
              className="input plano-min"
              type="number"
              min={1}
              max={300}
              aria-label="Minutos"
              value={item.minutos}
              onChange={(e) => onAlterar(item.chave, { minutos: e.target.value })}
            />
            <span className="small dim">min</span>

            <button type="button" className="icon-btn" onClick={() => onRemover(item.chave)} aria-label="Remover">
              <X size={15} />
            </button>
          </div>
        )
      })}

      <div className="col" style={{ gap: 8 }}>
        <Segmented
          value={etapa}
          onChange={(v) => { setEtapa(v); setEscolha('') }}
          options={ETAPAS_TREINO.map((e) => ({ valor: e.valor, label: e.label }))}
        />
        <div className="row-tight" style={{ gap: 8, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 180 }}>
            <SelectMenu
              value={escolha}
              onChange={(e) => setEscolha(e.target.value)}
              placeholder={disponiveis.length ? 'Escolha uma técnica…' : 'Nada disponível no acervo'}
              disabled={!disponiveis.length}
              aria-label="Técnica a incluir"
              options={disponiveis.map((t) => ({ value: t.id, label: t.nome }))}
            />
          </div>
          <Button size="sm" icon={Plus} onClick={incluir} disabled={!escolha}>Incluir</Button>
          <Button size="sm" variant="ghost" onClick={() => onAdicionar({ etapa })}>Item livre</Button>
          <Button size="sm" variant="ghost" icon={Coffee} onClick={() => onAdicionar({ descanso: true })}>
            Descanso
          </Button>
          {podeCriarTecnica && (
            <Button
              size="sm"
              variant="ghost"
              icon={Plus}
              onClick={() => setNova({ etapa, nome: '', descricao: '' })}
              title="Cadastrar uma técnica no acervo sem sair do planejamento"
            >
              Nova técnica
            </Button>
          )}
        </div>
      </div>

      {/* por cima do editor: a técnica entra no acervo e já na sequência */}
      <Modal
        open={Boolean(nova)}
        onClose={() => !criando && setNova(null)}
        title="Nova técnica"
        subtitle="Entra no acervo da academia e já na sequência desta aula"
        largura={480}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNova(null)} disabled={criando}>Cancelar</Button>
            <Button
              variant="primary"
              loading={criando}
              disabled={!nova || nova.nome.trim().length < 2}
              onClick={salvarNova}
            >
              Cadastrar e incluir
            </Button>
          </>
        }
      >
        {nova && (
          <form className="modal-body" onSubmit={salvarNova}>
            <Select
              label="Etapa"
              value={nova.etapa}
              onChange={(e) => setNova({ ...nova, etapa: e.target.value })}
              options={ETAPAS_TREINO.map((e) => ({ value: e.valor, label: e.label }))}
            />
            <Input
              label="Nome"
              autoFocus
              enviaComEnter
              placeholder="Ex.: Passagem de guarda em toreando"
              value={nova.nome}
              onChange={(e) => setNova({ ...nova, nome: e.target.value })}
            />
            <Textarea
              label="Descrição (opcional)"
              rows={2}
              placeholder="Detalhes, pontos de atenção, variações…"
              value={nova.descricao}
              onChange={(e) => setNova({ ...nova, descricao: e.target.value })}
            />
          </form>
        )}
      </Modal>
    </div>
  )
}
