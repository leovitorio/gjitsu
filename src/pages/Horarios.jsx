import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CalendarClock,
  CalendarPlus,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Eraser,
  Layers,
  MapPin,
  Pencil,
  Plus,
  User,
  X,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import {
  DIAS_SEMANA,
  MODALIDADES,
  MODALIDADE_MAP,
  PUBLICOS_TREINO,
  PUBLICO_TREINO_MAP,
  STATUS_GERAL,
  TIPOS_TREINO,
  TIPO_TREINO_MAP,
} from '../lib/constants'
import { hora, limpar, numero } from '../lib/format'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHead,
  Empty,
  Input,
  Loading,
  Modal,
  Select,
  SelectMenu,
  Switch,
  Textarea,
} from '../components/ui'

const UTEIS = [1, 2, 3, 4, 5]
const NIVEIS = ['Todos', 'Iniciante', 'Intermediário', 'Avançado', 'Competição']
const FAIXAS_ETARIAS = ['Adulto', 'Infantil', 'Juvenil', 'Master', 'Livre']

const corDoTipo = (tipo) => TIPO_TREINO_MAP[tipo]?.cor ?? 'var(--brand)'

/**
 * Um treino é o mesmo slot quando cai no mesmo dia, na mesma faixa de horário
 * e na MESMA MODALIDADE.
 *
 * A modalidade faz parte da chave porque cada uma tem a sua grade: o Judô das
 * 19h e o Jiu-Jitsu das 19h são dois treinos. Sem ela os dois virariam um card
 * só, e editar um mexeria no outro.
 */
const chaveSlot = (h) =>
  `${h.dia_semana}|${hora(h.hora_inicio)}|${hora(h.hora_fim)}|${h.modalidade ?? 'JIU_JITSU'}`

/** Devolve o valor quando ele é igual em todos os itens; senão, null. */
function unico(itens, campo) {
  const primeiro = itens[0]?.[campo]
  return itens.every((i) => i[campo] === primeiro) ? primeiro : null
}

const FORM_VAZIO = {
  inicio: '19:00',
  fim: '20:30',
  // trocado em abrirCriacao pela primeira modalidade DESTA academia
  modalidade: 'JIU_JITSU',
  tipo: 'KIMONO',
  publico: 'MISTO',
  nivel: 'Todos',
  faixa_etaria: 'Adulto',
  descricao: '',
  // desligado até a academia decidir: nem todo treino recebe quem nunca treinou
  aceita_experimental: false,
}

export default function Horarios() {
  const { profile } = useAuth()
  // `pode` do contexto: o papel que vale é o desta academia
  const { academiaId, academia, pode } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const [filiais, setFiliais] = useState([])
  const [professores, setProfessores] = useState([])
  const [horarios, setHorarios] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)

  const [filtroGrade, setFiltroGrade] = useState('')
  const [filtroTipo, setFiltroTipo] = useState('')
  const [filtroPublico, setFiltroPublico] = useState('')
  const [filtroModalidade, setFiltroModalidade] = useState('')

  const [criando, setCriando] = useState(false)
  const [editando, setEditando] = useState(null) // { itens: [...], aba: 0 }

  const [form, setForm] = useState(FORM_VAZIO)
  const [dias, setDias] = useState([1, 3, 5])
  const [filiaisSel, setFiliaisSel] = useState([])
  const [profsSel, setProfsSel] = useState([])

  const podeGerir = pode('gerenciarHorarios')

  // O que ESTA academia oferece — escolhido no modal da academia. Banco antigo
  // ou academia sem a lista: cai no Jiu-Jitsu, que era o comportamento antes
  // de existirem modalidades.
  const modalidadesDaAcademia = useMemo(() => {
    const dela = academia?.modalidades?.length ? academia.modalidades : ['JIU_JITSU']
    return MODALIDADES.filter((m) => dela.includes(m.valor))
  }, [academia])
  // numa academia de uma modalidade só, dizer "Jiu-Jitsu" em cada card é ruído
  const umaModalidade = modalidadesDaAcademia.length <= 1

  // a grade é sempre a da academia selecionada: filtramos no servidor para a
  // consulta não crescer com o número de academias do sistema
  const carregar = useCallback(async () => {
    if (!academiaId) {
      setFiliais([]); setProfessores([]); setHorarios([])
      setCarregando(false)
      return
    }
    setCarregando(true)

    const [f, p, h] = await Promise.all([
      supabase.from('filiais').select('id, nome, academia_id')
        .eq('academia_id', academiaId).eq('status', 'ATIVO').order('nome'),
      supabase.from('profiles').select('id, nome, role')
        .eq('academia_id', academiaId)
        .in('role', ['MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR'])
        .order('nome'),
      supabase.from('vw_horarios').select('*')
        .eq('academia_id', academiaId).order('dia_semana').order('hora_inicio'),
    ])

    if (h.error) toastErro(traduzErro(h.error))
    setFiliais(f.data ?? [])
    setProfessores(p.data ?? [])
    setHorarios(h.data ?? [])
    setCarregando(false)
  }, [academiaId, toastErro])

  useEffect(() => { carregar() }, [carregar])

  function abrirCriacao() {
    setForm({ ...FORM_VAZIO, modalidade: modalidadesDaAcademia[0]?.valor ?? 'JIU_JITSU' })
    setDias([1, 3, 5])
    setProfsSel([])
    setFiliaisSel(
      profile?.filial_id && filiais.some((f) => f.id === profile.filial_id) ? [profile.filial_id] : [],
    )
    setCriando(true)
  }

  const alternar = (lista, set) => (valor) =>
    set(lista.includes(valor) ? lista.filter((v) => v !== valor) : [...lista, valor])

  const total = filiaisSel.length * dias.length
  const duracao = useMemo(() => {
    if (!form.inicio || !form.fim) return null
    const [hi, mi] = form.inicio.split(':').map(Number)
    const [hf, mf] = form.fim.split(':').map(Number)
    const min = hf * 60 + mf - (hi * 60 + mi)
    if (min <= 0) return null
    return `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`
  }, [form.inicio, form.fim])

  // só é sobreposição quando bate também a MODALIDADE: criar o Judô das 19h
  // onde já existe o Jiu-Jitsu das 19h não sobrescreve nada, cria um treino
  const sobrepostos = useMemo(() => {
    if (!filiaisSel.length || !dias.length) return 0
    return horarios.filter(
      (h) =>
        filiaisSel.includes(h.filial_id) &&
        dias.includes(h.dia_semana) &&
        String(h.hora_inicio).slice(0, 5) === form.inicio &&
        (h.modalidade ?? 'JIU_JITSU') === form.modalidade,
    ).length
  }, [horarios, filiaisSel, dias, form.inicio, form.modalidade])

  async function vincularProfessores(ids, professorIds) {
    if (!ids.length) return null
    const { error: erroDel } = await supabase.from('horario_professores').delete().in('horario_id', ids)
    if (erroDel) return erroDel
    if (!professorIds.length) return null

    const vinculos = ids.flatMap((horarioId) =>
      professorIds.map((professorId, i) => ({
        horario_id: horarioId,
        professor_id: professorId,
        principal: i === 0,
      })),
    )
    const { error } = await supabase.from('horario_professores').insert(vinculos)
    return error
  }

  async function aplicar() {
    if (!duracao) return toastErro('O horário de término precisa ser depois do início.')
    if (!dias.length) return toastErro('Selecione ao menos um dia da semana.')
    if (!filiaisSel.length) return toastErro('Selecione ao menos uma filial.')

    setSalvando(true)

    const registros = []
    for (const filialId of filiaisSel) {
      for (const dia of dias) {
        registros.push({
          // fora do limpar(): um `false` não pode sumir do registro — é ele
          // que fecha o horário para aula experimental
          aceita_experimental: Boolean(form.aceita_experimental),
          ...limpar({
            filial_id: filialId,
            dia_semana: dia,
            hora_inicio: form.inicio,
            hora_fim: form.fim,
            modalidade: form.modalidade,
            tipo: form.tipo,
            publico: form.publico,
            nivel: form.nivel,
            faixa_etaria: form.faixa_etaria,
            descricao: form.descricao,
            status: 'ATIVO',
          }),
        })
      }
    }

    const { data: salvos, error } = await supabase
      .from('horarios')
      // a modalidade entra junto: é a chave única da tabela (horarios_slot_key).
      // Sem ela, cadastrar o Judô das 19h SOBRESCREVERIA o Jiu-Jitsu das 19h.
      .upsert(registros, { onConflict: 'filial_id,dia_semana,hora_inicio,modalidade' })
      .select('id')

    if (error) {
      setSalvando(false)
      return toastErro(traduzErro(error))
    }

    const erroProf = await vincularProfessores((salvos ?? []).map((h) => h.id), profsSel)
    setSalvando(false)
    if (erroProf) return toastErro(traduzErro(erroProf))

    const novos = registros.length - sobrepostos
    if (novos && sobrepostos) sucesso(`${novos} horário(s) criado(s) e ${sobrepostos} sobreposto(s).`)
    else if (novos) sucesso(`${novos} horário(s) criado(s).`)
    else sucesso(`${sobrepostos} horário(s) sobreposto(s).`)

    setCriando(false)
    carregar()
  }

  /* ------------------------- edição por abas ------------------------- */

  function abrirEdicao(grupo) {
    setEditando({
      aba: 0,
      itens: grupo.map((h) => ({
        ...h,
        hora_inicio: hora(h.hora_inicio),
        hora_fim: hora(h.hora_fim),
        professores_ids: h.professores_ids ?? [],
      })),
    })
  }

  const alterarAba = (campo, valor) =>
    setEditando((e) => ({
      ...e,
      itens: e.itens.map((it, i) => (i === e.aba ? { ...it, [campo]: valor } : it)),
    }))

  /** Copia os dados da aba atual para as outras filiais do mesmo slot. */
  function replicarParaTodas() {
    setEditando((e) => {
      const base = e.itens[e.aba]
      return {
        ...e,
        itens: e.itens.map((it) =>
          it.id === base.id
            ? it
            : {
                ...it,
                hora_inicio: base.hora_inicio,
                hora_fim: base.hora_fim,
                modalidade: base.modalidade,
                tipo: base.tipo,
                publico: base.publico,
                nivel: base.nivel,
                faixa_etaria: base.faixa_etaria,
                status: base.status,
                descricao: base.descricao,
                aceita_experimental: base.aceita_experimental,
                professores_ids: [...(base.professores_ids ?? [])],
              },
        ),
      }
    })
    sucesso('Dados replicados para as outras filiais. Confirme em Salvar.')
  }

  async function salvarEdicao(e) {
    e?.preventDefault()
    setSalvando(true)

    for (const it of editando.itens) {
      const { error } = await supabase
        .from('horarios')
        .update({
          ...limpar({
            descricao: it.descricao,
            hora_inicio: it.hora_inicio,
            hora_fim: it.hora_fim,
            modalidade: it.modalidade,
            tipo: it.tipo,
            publico: it.publico,
            nivel: it.nivel,
            faixa_etaria: it.faixa_etaria,
            status: it.status,
          }),
          aceita_experimental: Boolean(it.aceita_experimental),
        })
        .eq('id', it.id)

      if (error) {
        setSalvando(false)
        return toastErro(traduzErro(error))
      }

      const erroProf = await vincularProfessores([it.id], it.professores_ids ?? [])
      if (erroProf) {
        setSalvando(false)
        return toastErro(traduzErro(erroProf))
      }
    }

    setSalvando(false)
    sucesso(
      editando.itens.length > 1
        ? `${editando.itens.length} filiais atualizadas.`
        : 'Horário atualizado.',
    )
    setEditando(null)
    carregar()
  }

  async function excluirGrupo(grupo) {
    const um = grupo.length === 1
    const ok = await confirmar({
      titulo: um ? 'Remover este horário?' : `Remover este horário de ${grupo.length} filiais?`,
      item: `${DIAS_SEMANA[grupo[0].dia_semana].label} · ${hora(grupo[0].hora_inicio)}–${hora(grupo[0].hora_fim)}`,
      mensagem: um
        ? `${grupo[0].filial_nome}. A grade deste dia deixa de mostrar o treino.`
        : 'O treino sai da grade deste dia em todas as unidades listadas.',
      consequencias: um ? [] : grupo.map((h) => h.filial_nome),
      confirmar: um ? 'Remover horário' : `Remover das ${grupo.length} filiais`,
    })
    if (!ok) return

    const { error } = await supabase.from('horarios').delete().in('id', grupo.map((h) => h.id))
    if (error) return toastErro(traduzErro(error))
    sucesso(um ? 'Horário removido.' : `${grupo.length} horários removidos.`)
    carregar()
  }

  /* ------------------------- grade agrupada ------------------------- */

  const gradeFiltrada = useMemo(
    () =>
      horarios.filter(
        (h) =>
          (!filtroGrade || h.filial_id === filtroGrade) &&
          (!filtroTipo || h.tipo === filtroTipo) &&
          (!filtroModalidade || (h.modalidade ?? 'JIU_JITSU') === filtroModalidade) &&
          (!filtroPublico || h.publico === filtroPublico),
      ),
    [horarios, filtroGrade, filtroTipo, filtroModalidade, filtroPublico],
  )

  /** Map dia → lista de grupos (cada grupo = mesmo slot em N filiais). */
  const gradePorDia = useMemo(() => {
    const porDia = new Map(DIAS_SEMANA.map((d) => [d.valor, new Map()]))
    for (const h of gradeFiltrada) {
      const doDia = porDia.get(h.dia_semana)
      const k = chaveSlot(h)
      if (!doDia.has(k)) doDia.set(k, [])
      doDia.get(k).push(h)
    }
    return new Map(
      [...porDia].map(([dia, mapa]) => [
        dia,
        [...mapa.values()].sort((a, b) =>
          String(a[0].hora_inicio).localeCompare(String(b[0].hora_inicio)),
        ),
      ]),
    )
  }, [gradeFiltrada])

  if (carregando) return <div className="page"><Loading texto="Carregando horários…" altura={400} /></div>

  const abaAtual = editando?.itens[editando.aba]

  return (
    <div className="page">
      <div className="page-head">
        {podeGerir && (
          <div className="page-actions">
            <Button variant="primary" icon={Plus} onClick={abrirCriacao} disabled={!filiais.length}>
              Novo horário
            </Button>
          </div>
        )}
      </div>

      {!podeGerir && (
        <Alert tom="info" icon={CalendarClock}>
          Você pode consultar a grade, mas só mestres e professores criam ou removem horários.
        </Alert>
      )}

      {!academiaId && <EscolhaAcademia acao="ver e montar a grade" />}

      {academiaId && podeGerir && filiais.length === 0 && (
        <Alert tom="warn" icon={MapPin}>Cadastre uma filial antes de montar a grade.</Alert>
      )}

      {academiaId && (
      <>
      <Card>
        <CardHead title="Grade da semana" subtitle={`${numero(gradeFiltrada.length)} horário(s) em ${numero(filiais.length)} filial(is)`}>
          {/* ver a grade de UMA modalidade — o filtro só aparece quando a
              academia oferece mais de uma */}
          {!umaModalidade && (
            <SelectMenu
              style={{ minWidth: 160 }}
              value={filtroModalidade}
              onChange={(e) => setFiltroModalidade(e.target.value)}
              aria-label="Filtrar por modalidade"
              options={[
                { value: '', label: 'Todas as modalidades' },
                ...modalidadesDaAcademia.map((m) => ({ value: m.valor, label: m.label })),
              ]}
            />
          )}
          <SelectMenu
            style={{ minWidth: 150 }}
            value={filtroTipo}
            onChange={(e) => setFiltroTipo(e.target.value)}
            aria-label="Filtrar por tipo de treino"
            options={[
              { value: '', label: 'Kimono e No-Gi' },
              ...TIPOS_TREINO.map((t) => ({ value: t.valor, label: t.label })),
            ]}
          />
          <SelectMenu
            style={{ minWidth: 150 }}
            value={filtroPublico}
            onChange={(e) => setFiltroPublico(e.target.value)}
            aria-label="Filtrar por público"
            options={[
              { value: '', label: 'Todos os públicos' },
              ...PUBLICOS_TREINO.map((p) => ({ value: p.valor, label: p.label })),
            ]}
          />
          <SelectMenu
            style={{ minWidth: 190 }}
            value={filtroGrade}
            onChange={(e) => setFiltroGrade(e.target.value)}
            aria-label="Filtrar grade por filial"
            options={[
              { value: '', label: 'Todas as filiais' },
              ...filiais.map((f) => ({ value: f.id, label: f.nome })),
            ]}
          />
        </CardHead>

        <div className="card-body">
          {gradeFiltrada.length === 0 ? (
            <Empty
              icon={CalendarClock}
              title="Nenhum horário cadastrado"
              action={
                podeGerir && filiais.length ? (
                  <Button variant="primary" icon={Plus} onClick={abrirCriacao}>Criar o primeiro</Button>
                ) : null
              }
            >
              Defina a faixa de horário, os dias da semana e as filiais — tudo de uma vez.
            </Empty>
          ) : (
            // o container da grade: é a largura DELE (e não a da tela) que
            // decide entre agenda (um dia por linha) e semana em 7 colunas
            <div className="grade-wrap">
            <div className="grade-semana">
              {DIAS_SEMANA.map((d) => {
                const grupos = gradePorDia.get(d.valor) ?? []

                return (
                  <div className={`grade-col${grupos.length ? '' : ' vazia'}`} key={d.valor}>
                    <div className="grade-cab">
                      <span>{d.label}</span>
                      <Badge>{numero(grupos.length)}</Badge>
                    </div>

                    <div className="grade-itens">
                    {grupos.length === 0 ? (
                      <div className="grade-vazio">Sem treinos</div>
                    ) : (
                      grupos.map((grupo) => {
                        const base = grupo[0]
                        const tipo = unico(grupo, 'tipo')
                        const publico = unico(grupo, 'publico')
                        const nivel = unico(grupo, 'nivel')
                        const professores = unico(grupo, 'professores')
                        const varias = grupo.length > 1

                        return (
                          <div
                            className="grade-item"
                            key={chaveSlot(base)}
                            style={{ borderLeftColor: tipo ? corDoTipo(tipo) : 'var(--text-3)' }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div className="grade-hora">
                                {hora(base.hora_inicio)} – {hora(base.hora_fim)}
                              </div>

                              <div className="row-tight" style={{ margin: '4px 0', gap: 4 }}>
                                {!umaModalidade && (
                                  <Badge tom={MODALIDADE_MAP[base.modalidade]?.tom}>
                                    {MODALIDADE_MAP[base.modalidade]?.label ?? base.modalidade}
                                  </Badge>
                                )}
                                {tipo ? (
                                  <Badge tom={tipo === 'KIMONO' ? 'brand' : 'accent'}>
                                    {TIPO_TREINO_MAP[tipo]?.label}
                                  </Badge>
                                ) : (
                                  <Badge>Kimono e No-Gi</Badge>
                                )}
                                {publico
                                  ? publico !== 'MISTO' && (
                                      <Badge tom="info">{PUBLICO_TREINO_MAP[publico]?.label}</Badge>
                                    )
                                  : <Badge>Públicos diferentes</Badge>}
                                {grupo.some((h) => h.aceita_experimental) && (
                                  <Badge tom="ok">
                                    {grupo.every((h) => h.aceita_experimental) ? 'Aula experimental' : 'Experimental em parte'}
                                  </Badge>
                                )}
                              </div>

                              {varias ? (
                                <>
                                  <Badge tom="brand">
                                    <MapPin size={11} /> {numero(grupo.length)} filiais
                                  </Badge>
                                  <div className="small dim truncate" title={grupo.map((h) => h.filial_nome).join(', ')}>
                                    {grupo.map((h) => h.filial_nome).join(' · ')}
                                  </div>
                                </>
                              ) : (
                                <div className="small dim truncate">{base.filial_nome}</div>
                              )}

                              <div className="small dim truncate">
                                {nivel ?? 'Níveis diferentes'}
                                {unico(grupo, 'faixa_etaria') ? ` · ${base.faixa_etaria}` : ''}
                              </div>

                              {professores && (
                                <div className="small dim truncate" title={professores}>
                                  <User size={10} style={{ display: 'inline', marginRight: 3 }} />
                                  {professores}
                                </div>
                              )}
                            </div>

                            {podeGerir && (
                              <div className="grade-acoes">
                                <button
                                  className="grade-remover"
                                  onClick={() => abrirEdicao(grupo)}
                                  aria-label="Editar horário"
                                  title={varias ? `Editar (${grupo.length} filiais)` : 'Editar'}
                                >
                                  <Pencil size={13} />
                                </button>
                                <button
                                  className="grade-remover"
                                  onClick={() => excluirGrupo(grupo)}
                                  aria-label="Remover horário"
                                  title="Remover"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      })
                    )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* no celular os dias sem treino saem da rolagem (CSS) e viram
                esta linha só; nas telas largas ela fica escondida */}
            {DIAS_SEMANA.some((d) => !(gradePorDia.get(d.valor) ?? []).length) && (
              <div className="grade-folgas small dim">
                Sem treinos:{' '}
                {DIAS_SEMANA
                  .filter((d) => !(gradePorDia.get(d.valor) ?? []).length)
                  .map((d) => d.label)
                  .join(', ')}
              </div>
            )}
            </div>
          )}
        </div>
      </Card>
      </>
      )}

      {/* ----------------------- modal: novo horário ----------------------- */}
      <Modal
        open={criando}
        onClose={() => setCriando(false)}
        title="Novo horário"
        subtitle="Aplique de uma vez a vários dias e filiais"
        largura={720}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCriando(false)}>Cancelar</Button>
            <Button
              variant="primary"
              icon={CalendarPlus}
              loading={salvando}
              disabled={!total || !duracao}
              onClick={aplicar}
            >
              Aplicar {total ? `(${numero(total)})` : ''}
            </Button>
          </>
        }
      >
        <div className="modal-body">
          <section className="col" style={{ gap: 10 }}>
            <span className="passo"><b>1</b> O treino</span>

            <div className="row" style={{ gap: 12, alignItems: 'flex-end' }}>
              <div style={{ width: 140 }}>
                <Input label="Início" type="time" value={form.inicio} onChange={(e) => setForm({ ...form, inicio: e.target.value })} />
              </div>
              <div style={{ width: 140 }}>
                <Input label="Término" type="time" value={form.fim} onChange={(e) => setForm({ ...form, fim: e.target.value })} />
              </div>
              {duracao ? (
                <Badge tom="accent"><Clock size={12} /> {duracao}</Badge>
              ) : (
                <Badge tom="danger">Término deve ser depois do início</Badge>
              )}
            </div>

            <div className="field">
              <label className="field-label">Modalidade</label>
              <div className="chips">
                {modalidadesDaAcademia.map((m) => (
                  <button
                    key={m.valor}
                    type="button"
                    className={`chip${form.modalidade === m.valor ? ' on' : ''}`}
                    onClick={() => setForm({ ...form, modalidade: m.valor })}
                  >
                    {form.modalidade === m.valor && <Check size={13} />}
                    {m.label}
                  </button>
                ))}
              </div>
              <span className="field-hint">
                Cada modalidade tem a sua grade: dá para ter duas no mesmo horário e na mesma
                unidade. É por ela que o aluno marca presença e o professor registra a aula.
              </span>
            </div>

            <div className="row" style={{ gap: 24, alignItems: 'flex-start' }}>
              <div className="field">
                <label className="field-label">Tipo</label>
                <div className="chips">
                  {TIPOS_TREINO.map((t) => (
                    <button
                      key={t.valor}
                      type="button"
                      className={`chip${form.tipo === t.valor ? ' on' : ''}`}
                      onClick={() => setForm({ ...form, tipo: t.valor })}
                    >
                      {form.tipo === t.valor && <Check size={13} />}
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label className="field-label">Público</label>
                <div className="chips">
                  {PUBLICOS_TREINO.map((p) => (
                    <button
                      key={p.valor}
                      type="button"
                      className={`chip${form.publico === p.valor ? ' on' : ''}`}
                      onClick={() => setForm({ ...form, publico: p.valor })}
                    >
                      {form.publico === p.valor && <Check size={13} />}
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="form-grid">
              <Select label="Nível" value={form.nivel} onChange={(e) => setForm({ ...form, nivel: e.target.value })} options={NIVEIS} />
              <Select label="Faixa etária" value={form.faixa_etaria} onChange={(e) => setForm({ ...form, faixa_etaria: e.target.value })} options={FAIXAS_ETARIAS} />
            </div>

            <div className="col" style={{ gap: 4 }}>
              <Switch
                label="Aceita aula experimental"
                checked={form.aceita_experimental}
                onChange={(e) => setForm({ ...form, aceita_experimental: e.target.checked })}
              />
              <span className="field-hint">
                Aparece na vitrine pública para quem quer agendar uma aula experimental.
              </span>
            </div>
          </section>

          <section className="col" style={{ gap: 10 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="passo"><b>2</b> Professores</span>
              {profsSel.length > 0 && (
                <Button size="sm" variant="ghost" icon={Eraser} onClick={() => setProfsSel([])}>Limpar</Button>
              )}
            </div>
            {professores.length === 0 ? (
              <Alert tom="info" icon={User}>Nenhum professor cadastrado ainda. Dá para definir depois.</Alert>
            ) : (
              <>
                <div className="chips">
                  {professores.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`chip${profsSel.includes(p.id) ? ' on' : ''}`}
                      onClick={() => alternar(profsSel, setProfsSel)(p.id)}
                    >
                      {profsSel.includes(p.id) ? <Check size={13} /> : <User size={13} />}
                      {p.nome}
                    </button>
                  ))}
                </div>
                <span className="field-hint">Pode marcar mais de um. O primeiro fica como principal.</span>
              </>
            )}
          </section>

          <section className="col" style={{ gap: 10 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="passo"><b>3</b> Dias da semana</span>
              <div className="row-tight">
                <Button size="sm" variant="ghost" onClick={() => setDias(UTEIS)}>Seg a sex</Button>
                <Button size="sm" variant="ghost" onClick={() => setDias(DIAS_SEMANA.map((d) => d.valor))}>Todos</Button>
                <Button size="sm" variant="ghost" icon={Eraser} onClick={() => setDias([])}>Limpar</Button>
              </div>
            </div>
            <div className="chips">
              {DIAS_SEMANA.map((d) => (
                <button
                  key={d.valor}
                  type="button"
                  className={`chip${dias.includes(d.valor) ? ' on' : ''}`}
                  onClick={() => alternar(dias, setDias)(d.valor)}
                >
                  {dias.includes(d.valor) && <Check size={13} />}
                  {d.curto}
                </button>
              ))}
            </div>
          </section>

          <section className="col" style={{ gap: 10 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="passo"><b>4</b> Filiais</span>
              <div className="row-tight">
                <Button size="sm" variant="ghost" icon={CheckCheck} onClick={() => setFiliaisSel(filiais.map((f) => f.id))}>
                  Todas
                </Button>
                <Button size="sm" variant="ghost" icon={Eraser} onClick={() => setFiliaisSel([])}>Limpar</Button>
              </div>
            </div>
            <div className="chips">
              {filiais.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`chip${filiaisSel.includes(f.id) ? ' on' : ''}`}
                  onClick={() => alternar(filiaisSel, setFiliaisSel)(f.id)}
                >
                  {filiaisSel.includes(f.id) ? <Check size={13} /> : <MapPin size={13} />}
                  {f.nome}
                </button>
              ))}
            </div>
          </section>

          <div className="resumo-aplicar">
            <div>
              <div className="small dim">Serão aplicados</div>
              <div style={{ fontSize: '1.2rem', fontWeight: 700, letterSpacing: '-0.03em' }}>
                {numero(total)} horário(s)
              </div>
              <div className="small muted">
                {numero(filiaisSel.length)} filial(is) × {numero(dias.length)} dia(s)
                {duracao && ` · ${hora(form.inicio)}–${hora(form.fim)}`}
                {` · ${MODALIDADE_MAP[form.modalidade]?.label ?? form.modalidade}`}
                {` · ${TIPO_TREINO_MAP[form.tipo].label} · ${PUBLICO_TREINO_MAP[form.publico].label}`}
              </div>
            </div>
          </div>

          {sobrepostos > 0 && (
            <Alert tom="warn" icon={Layers}>
              <b>{numero(sobrepostos)}</b> horário(s) já existem nesses dias começando às{' '}
              {hora(form.inicio)} e serão <b>sobrepostos</b> com estes dados — inclusive os professores.
            </Alert>
          )}

          <Textarea
            label="Observação (opcional)"
            rows={2}
            value={form.descricao}
            onChange={(e) => setForm({ ...form, descricao: e.target.value })}
          />
        </div>
      </Modal>

      {/* ------------ modal: editar (uma aba por filial do slot) ------------ */}
      <Modal
        open={Boolean(editando)}
        onClose={() => setEditando(null)}
        title={editando?.itens.length > 1 ? 'Editar horário nas filiais' : 'Editar horário'}
        subtitle={
          editando
            ? `${DIAS_SEMANA[editando.itens[0].dia_semana].label} · ${editando.itens[0].hora_inicio}–${editando.itens[0].hora_fim}`
            : ''
        }
        largura={680}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditando(null)}>Cancelar</Button>
            <Button variant="primary" onClick={salvarEdicao} loading={salvando}>
              {editando?.itens.length > 1 ? `Salvar ${editando.itens.length} filiais` : 'Salvar'}
            </Button>
          </>
        }
      >
        {editando && abaAtual && (
          <form className="modal-body" onSubmit={salvarEdicao}>
            {editando.itens.length > 1 && (
              <>
                <div className="segmented" style={{ width: '100%' }}>
                  {editando.itens.map((it, i) => (
                    <button
                      key={it.id}
                      type="button"
                      className={editando.aba === i ? 'active' : ''}
                      onClick={() => setEditando((e) => ({ ...e, aba: i }))}
                    >
                      {it.filial_nome}
                    </button>
                  ))}
                </div>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="small dim">
                    Editando <b>{abaAtual.filial_nome}</b> · cada aba salva os seus próprios dados.
                  </span>
                  <Button size="sm" icon={Copy} onClick={replicarParaTodas}>
                    Replicar para todas
                  </Button>
                </div>
              </>
            )}

            <div className="form-grid">
              <Input label="Início" type="time" value={abaAtual.hora_inicio} onChange={(e) => alterarAba('hora_inicio', e.target.value)} />
              <Input label="Término" type="time" value={abaAtual.hora_fim} onChange={(e) => alterarAba('hora_fim', e.target.value)} />
              <Select label="Nível" value={abaAtual.nivel} onChange={(e) => alterarAba('nivel', e.target.value)} options={NIVEIS} />
              <Select label="Faixa etária" value={abaAtual.faixa_etaria} onChange={(e) => alterarAba('faixa_etaria', e.target.value)} options={FAIXAS_ETARIAS} />
              <Select label="Status" span2 value={abaAtual.status} onChange={(e) => alterarAba('status', e.target.value)} options={STATUS_GERAL} />
            </div>

            <div className="col" style={{ gap: 4 }}>
              <Switch
                label="Aceita aula experimental"
                checked={Boolean(abaAtual.aceita_experimental)}
                onChange={(e) => alterarAba('aceita_experimental', e.target.checked)}
              />
              <span className="field-hint">
                Aparece na vitrine pública para quem quer agendar uma aula experimental.
              </span>
            </div>

            <div className="field">
              <label className="field-label">Modalidade</label>
              <div className="chips">
                {modalidadesDaAcademia.map((m) => (
                  <button
                    key={m.valor}
                    type="button"
                    className={`chip${abaAtual.modalidade === m.valor ? ' on' : ''}`}
                    onClick={() => alterarAba('modalidade', m.valor)}
                  >
                    {abaAtual.modalidade === m.valor && <Check size={13} />}
                    {m.label}
                  </button>
                ))}
              </div>
              <span className="field-hint">
                Mudar a modalidade move este treino para a grade dela.
              </span>
            </div>

            <div className="row" style={{ gap: 24, alignItems: 'flex-start' }}>
              <div className="field">
                <label className="field-label">Tipo</label>
                <div className="chips">
                  {TIPOS_TREINO.map((t) => (
                    <button
                      key={t.valor}
                      type="button"
                      className={`chip${abaAtual.tipo === t.valor ? ' on' : ''}`}
                      onClick={() => alterarAba('tipo', t.valor)}
                    >
                      {abaAtual.tipo === t.valor && <Check size={13} />}
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label className="field-label">Público</label>
                <div className="chips">
                  {PUBLICOS_TREINO.map((p) => (
                    <button
                      key={p.valor}
                      type="button"
                      className={`chip${abaAtual.publico === p.valor ? ' on' : ''}`}
                      onClick={() => alterarAba('publico', p.valor)}
                    >
                      {abaAtual.publico === p.valor && <Check size={13} />}
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="field">
              <label className="field-label">Professores</label>
              <div className="chips">
                {professores.map((p) => {
                  const on = (abaAtual.professores_ids ?? []).includes(p.id)
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`chip${on ? ' on' : ''}`}
                      onClick={() =>
                        alterarAba(
                          'professores_ids',
                          on
                            ? abaAtual.professores_ids.filter((id) => id !== p.id)
                            : [...(abaAtual.professores_ids ?? []), p.id],
                        )
                      }
                    >
                      {on ? <Check size={13} /> : <User size={13} />}
                      {p.nome}
                    </button>
                  )
                })}
              </div>
              {professores.length === 0 && <span className="field-hint">Nenhum professor cadastrado.</span>}
            </div>

            <Textarea
              label="Observação"
              rows={2}
              value={abaAtual.descricao ?? ''}
              onChange={(e) => alterarAba('descricao', e.target.value)}
            />
          </form>
        )}
      </Modal>
    </div>
  )
}
