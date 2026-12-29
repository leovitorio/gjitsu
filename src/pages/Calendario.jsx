import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Coffee,
  MapPin,
  PlayCircle,
  Target,
  User,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAcademia } from '../lib/academia'
import { useToast } from '../lib/toast'
import EscolhaAcademia from '../components/EscolhaAcademia'
import { BarraTempo, DESCANSO } from '../components/PlanoTempo'
import {
  DIAS_SEMANA,
  ETAPAS_TREINO,
  ETAPA_TREINO_MAP,
  PUBLICO_TREINO_MAP,
  TIPOS_TREINO,
  TIPO_TREINO_MAP,
} from '../lib/constants'
import { data as fmtData, duracao, hojeISO, hora, numero } from '../lib/format'
import { Badge, Button, Card, CardHead, Empty, Loading, Modal, SelectMenu } from '../components/ui'

/*
 * A semana de treinos com o planejamento de cada um.
 *
 * Horários mostra a grade (o que se repete toda semana); Planejamento, os
 * planos com período. O Calendário cruza os dois NUMA DATA: para cada treino
 * da semana escolhida, o plano que vale naquele dia — a mesma regra de
 * public.plano_do_horario (plano ativo cujo período cobre a data; havendo
 * mais de um, o que começou por último). Tocar no treino abre a sequência da
 * aula com o horário de cada etapa.
 *
 * É leitura: serve ao aluno (o que vem na aula de hoje) e à equipe (o que
 * ficou sem planejamento). Editar continua sendo no Planejamento.
 */

// T12:00 local: somar dias perto da meia-noite não pula a data no fuso
const somarDias = (iso, n) => {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

/** O domingo da semana da data — a grade começa no domingo (DIAS_SEMANA). */
const inicioDaSemana = (iso) => somarDias(iso, -new Date(`${iso}T12:00:00`).getDay())

const minutosDe = (t) => {
  const [h, m] = String(t ?? '0:0').split(':').map(Number)
  return h * 60 + (m || 0)
}

/** 1150 → '19:10' */
const relogio = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

const duracaoMin = (h) => minutosDe(h.hora_fim) - minutosDe(h.hora_inicio)

export default function Calendario() {
  const { academiaId, pode } = useAcademia()
  const { erro: toastErro } = useToast()

  const [semana, setSemana] = useState(() => inicioDaSemana(hojeISO()))
  const [filiais, setFiliais] = useState([])
  const [horarios, setHorarios] = useState([])
  const [planos, setPlanos] = useState([])
  const [ocupacoes, setOcupacoes] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [filtroFilial, setFiltroFilial] = useState('')
  const [filtroTipo, setFiltroTipo] = useState('')
  // o treino aberto no modal: { h, dia, plano }
  const [aberto, setAberto] = useState(null)

  const hoje = hojeISO()
  const estaSemana = inicioDaSemana(hoje)

  // tudo da academia selecionada, com o recorte no servidor (como Horários)
  const carregar = useCallback(async () => {
    if (!academiaId) {
      setFiliais([]); setHorarios([]); setPlanos([]); setOcupacoes([])
      setCarregando(false)
      return
    }
    setCarregando(true)

    const [f, h, p, ph] = await Promise.all([
      supabase.from('filiais').select('id, nome')
        .eq('academia_id', academiaId).eq('status', 'ATIVO').order('nome'),
      supabase.from('vw_horarios').select('*')
        .eq('academia_id', academiaId).eq('status', 'ATIVO').order('hora_inicio'),
      supabase.from('vw_planos_treino').select('*')
        .eq('academia_id', academiaId).eq('status', 'ATIVO'),
      supabase.from('vw_plano_horarios').select('plano_id, horario_id, data_inicio, data_fim')
        .eq('academia_id', academiaId),
    ])

    const erro = h.error || p.error || ph.error
    if (erro) toastErro(traduzErro(erro))
    setFiliais(f.data ?? [])
    setHorarios(h.data ?? [])
    setPlanos(p.data ?? [])
    setOcupacoes(ph.data ?? [])
    setCarregando(false)
  }, [academiaId, toastErro])

  useEffect(() => { carregar() }, [carregar])

  const planoPorId = useMemo(() => new Map(planos.map((p) => [p.id, p])), [planos])

  /** O plano que vale para o horário na data (a regra de plano_do_horario). */
  const planoDe = useCallback(
    (horarioId, dia) => {
      const candidatos = ocupacoes
        .filter((o) => o.horario_id === horarioId && o.data_inicio <= dia && dia <= o.data_fim)
        .map((o) => planoPorId.get(o.plano_id))
        .filter(Boolean)
        .sort((a, b) => String(b.data_inicio).localeCompare(String(a.data_inicio)))
      return candidatos[0] ?? null
    },
    [ocupacoes, planoPorId],
  )

  const dias = useMemo(
    () =>
      DIAS_SEMANA.map((d) => {
        const iso = somarDias(semana, d.valor)
        const treinos = horarios
          .filter(
            (h) =>
              h.dia_semana === d.valor &&
              (!filtroFilial || h.filial_id === filtroFilial) &&
              (!filtroTipo || h.tipo === filtroTipo),
          )
          .map((h) => ({ h, plano: planoDe(h.id, iso) }))
        return { ...d, iso, treinos }
      }),
    [semana, horarios, filtroFilial, filtroTipo, planoDe],
  )

  const total = dias.reduce((s, d) => s + d.treinos.length, 0)
  const semPlano = dias.reduce((s, d) => s + d.treinos.filter((t) => !t.plano).length, 0)
  const fimSemana = somarDias(semana, 6)
  const curta = { day: '2-digit', month: 'short' }

  if (carregando) return <div className="page"><Loading texto="Montando a semana…" altura={400} /></div>

  return (
    <div className="page">

      {!academiaId && <EscolhaAcademia acao="ver o calendário" />}

      {academiaId && (
        <Card>
          <CardHead
            title={`${fmtData(semana, curta)} – ${fmtData(fimSemana, curta)}`}
            subtitle={
              total
                ? `${numero(total)} treino(s)${semPlano ? ` · ${numero(semPlano)} sem planejamento` : ' · todos planejados'}`
                : 'Nenhum treino nesta semana'
            }
          >
            <div className="row-tight" style={{ gap: 6 }}>
              <Button size="sm" icon={ChevronLeft} aria-label="Semana anterior" title="Semana anterior"
                onClick={() => setSemana((s) => somarDias(s, -7))} />
              {semana !== estaSemana && (
                <Button size="sm" onClick={() => setSemana(estaSemana)}>Hoje</Button>
              )}
              <Button size="sm" icon={ChevronRight} aria-label="Próxima semana" title="Próxima semana"
                onClick={() => setSemana((s) => somarDias(s, 7))} />
            </div>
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
            {filiais.length > 1 && (
              <SelectMenu
                style={{ minWidth: 180 }}
                value={filtroFilial}
                onChange={(e) => setFiltroFilial(e.target.value)}
                aria-label="Filtrar por unidade"
                options={[
                  { value: '', label: 'Todas as unidades' },
                  ...filiais.map((f) => ({ value: f.id, label: f.nome })),
                ]}
              />
            )}
          </CardHead>

          <div className="card-body">
            {horarios.length === 0 ? (
              <Empty icon={CalendarDays} title="A grade ainda está vazia">
                Os treinos aparecem aqui assim que a academia cadastrar os horários.
              </Empty>
            ) : (
              <div className="grade-wrap">
                <div className="grade-semana">
                  {dias.map((d) => (
                    <div
                      key={d.valor}
                      className={`grade-col${d.treinos.length ? '' : ' vazia'}${d.iso === hoje ? ' hoje' : ''}`}
                    >
                      <div className="grade-cab">
                        {/* hoje: o cabeçalho já vem destacado; um selo "Hoje" a
                            mais não cabia na coluna estreita do modo agenda */}
                        <span>
                          {d.label}{' '}
                          <span className="dim">
                            {d.iso === hoje ? 'hoje' : fmtData(d.iso, { day: '2-digit', month: '2-digit' })}
                          </span>
                        </span>
                        <Badge>{numero(d.treinos.length)}</Badge>
                      </div>

                      <div className="grade-itens">
                        {d.treinos.length === 0 ? (
                          <div className="grade-vazio">Sem treinos</div>
                        ) : (
                          d.treinos.map(({ h, plano }) => (
                            <button
                              type="button"
                              key={h.id}
                              className="grade-item cal-item"
                              style={{ borderLeftColor: TIPO_TREINO_MAP[h.tipo]?.cor ?? 'var(--text-3)' }}
                              onClick={() => setAberto({ h, dia: d.iso, plano })}
                            >
                              <div className="grade-hora">{hora(h.hora_inicio)} – {hora(h.hora_fim)}</div>

                              <div className="row-tight" style={{ gap: 4 }}>
                                <Badge tom={h.tipo === 'KIMONO' ? 'brand' : 'accent'}>
                                  {TIPO_TREINO_MAP[h.tipo]?.label ?? h.tipo}
                                </Badge>
                                {h.publico !== 'MISTO' && (
                                  <Badge tom="info">{PUBLICO_TREINO_MAP[h.publico]?.label}</Badge>
                                )}
                              </div>

                              {filiais.length > 1 && <div className="small dim truncate">{h.filial_nome}</div>}

                              {plano ? (
                                <div className="cal-plano">
                                  <span className="small cal-plano-titulo">
                                    <ClipboardList size={11} />
                                    <span className="truncate">{plano.titulo || 'Treino planejado'}</span>
                                  </span>
                                  <BarraTempo duracao={duracaoMin(h)} itens={plano.sequencia ?? []} />
                                </div>
                              ) : (
                                <div className="small dim">Sem planejamento</div>
                              )}
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* no celular os dias sem treino saem da rolagem (CSS) e viram esta linha */}
                {dias.some((d) => !d.treinos.length) && (
                  <div className="grade-folgas small dim">
                    Sem treinos: {dias.filter((d) => !d.treinos.length).map((d) => d.label).join(', ')}
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>
      )}

      <DetalheTreino
        aberto={aberto}
        onFechar={() => setAberto(null)}
        podePlanejar={pode('planejarTreino')}
      />
    </div>
  )
}

/**
 * A aula aberta: o treino, o plano do dia e a sequência na ordem, com o
 * horário de início e fim de cada item contado a partir do começo do treino.
 */
function DetalheTreino({ aberto, onFechar, podePlanejar }) {
  const { erro: toastErro } = useToast()
  const [itens, setItens] = useState([])
  const [carregando, setCarregando] = useState(false)

  const planoId = aberto?.plano?.id

  useEffect(() => {
    if (!planoId) {
      setItens([])
      return
    }
    let vivo = true
    setCarregando(true)
    supabase
      .from('plano_itens')
      .select('id, etapa, descanso, descricao, minutos, ordem, observacao, tecnica_id, tecnicas(nome, descricao, posicao, video_url)')
      .eq('plano_id', planoId)
      .order('ordem')
      .then(({ data, error }) => {
        if (!vivo) return
        if (error) toastErro(traduzErro(error))
        setItens(data ?? [])
        setCarregando(false)
      })
    return () => { vivo = false }
  }, [planoId, toastErro])

  if (!aberto) return null
  const { h, dia, plano } = aberto
  const inicio = minutosDe(h.hora_inicio)
  const totalMin = itens.reduce((s, i) => s + (Number(i.minutos) || 0), 0)

  // o relógio de cada item: começa onde o anterior terminou
  let acumulado = 0
  const linhas = itens.map((i) => {
    const de = inicio + acumulado
    acumulado += Number(i.minutos) || 0
    return { ...i, de, ate: inicio + acumulado }
  })

  const porEtapa = ETAPAS_TREINO.map((e) => ({
    ...e,
    minutos: itens.filter((i) => !i.descanso && i.etapa === e.valor).reduce((s, i) => s + i.minutos, 0),
  })).filter((e) => e.minutos > 0)
  const descansoMin = itens.filter((i) => i.descanso).reduce((s, i) => s + i.minutos, 0)

  return (
    <Modal
      open
      onClose={onFechar}
      title={`${DIAS_SEMANA[h.dia_semana]?.label}, ${fmtData(dia, { day: '2-digit', month: '2-digit' })} · ${hora(h.hora_inicio)}–${hora(h.hora_fim)}`}
      subtitle={
        <span className="row-tight" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span>{TIPO_TREINO_MAP[h.tipo]?.label}</span>
          <span>·</span>
          <MapPin size={12} /> <span>{h.filial_nome}</span>
          {h.professores && (<><span>·</span><User size={12} /> <span>{h.professores}</span></>)}
        </span>
      }
      largura={600}
      footer={<Button onClick={onFechar}>Fechar</Button>}
    >
      <div className="modal-body">
        {!plano ? (
          <Empty
            icon={ClipboardList}
            title="Sem planejamento para este dia"
            action={
              podePlanejar ? (
                <Link to="/planejamento" className="btn btn-primary">Planejar este treino</Link>
              ) : null
            }
          >
            {podePlanejar
              ? 'Nenhum plano cobre esta data neste horário.'
              : 'O professor ainda não publicou a sequência desta aula.'}
          </Empty>
        ) : carregando ? (
          <Loading texto="Carregando a sequência…" altura={200} />
        ) : (
          <>
            <div className="col" style={{ gap: 6 }}>
              <h3 style={{ margin: 0 }}>{plano.titulo || 'Treino planejado'}</h3>
              {plano.objetivo && (
                <div className="small row-tight" style={{ gap: 6, alignItems: 'flex-start' }}>
                  <Target size={13} style={{ flex: 'none', marginTop: 2 }} />
                  <span>{plano.objetivo}</span>
                </div>
              )}
            </div>

            <div className="col" style={{ gap: 8 }}>
              <BarraTempo duracao={duracaoMin(h)} itens={itens} />
              <div className="cal-etapas small">
                {porEtapa.map((e) => (
                  <span key={e.valor} className="row-tight" style={{ gap: 5 }}>
                    <i className="plano-ponto" style={{ background: e.cor }} /> {e.label} · {duracao(e.minutos)}
                  </span>
                ))}
                {descansoMin > 0 && (
                  <span className="row-tight" style={{ gap: 5 }}>
                    <i className="plano-ponto" style={{ background: DESCANSO.cor }} /> Descanso · {duracao(descansoMin)}
                  </span>
                )}
                <span className="dim">
                  Total {duracao(totalMin)} de {duracao(duracaoMin(h))}
                </span>
              </div>
            </div>

            {linhas.length === 0 ? (
              <div className="small dim">O plano ainda não tem atividades.</div>
            ) : (
              <ol className="cal-seq">
                {linhas.map((i) => {
                  const info = i.descanso ? DESCANSO : ETAPA_TREINO_MAP[i.etapa]
                  const nome = i.tecnicas?.nome || i.descricao || (i.descanso ? 'Descanso' : 'Atividade')
                  return (
                    <li key={i.id} className={i.descanso ? 'descanso' : undefined}>
                      <span className="cal-seq-hora">{relogio(i.de)}–{relogio(i.ate)}</span>
                      <div style={{ minWidth: 0 }}>
                        {/* o nome inteiro, quebrando linha: no detalhe da aula
                            cortar "Passagem de guarda em toreando…" tira o que importa */}
                        <div className="cal-seq-nome">
                          <i className="plano-ponto" style={{ background: info?.cor ?? DESCANSO.cor }} />
                          {i.descanso && <Coffee size={13} />}
                          <b>{nome}</b>
                        </div>
                        <div className="small dim">
                          {info?.label}
                          {i.tecnicas?.posicao ? ` · ${i.tecnicas.posicao}` : ''}
                        </div>
                        {i.tecnicas?.descricao && <div className="small" style={{ marginTop: 4 }}>{i.tecnicas.descricao}</div>}
                        {i.observacao && <div className="small dim" style={{ marginTop: 4 }}>{i.observacao}</div>}
                        {i.tecnicas?.video_url && (
                          <a
                            className="small row-tight"
                            style={{ gap: 4, marginTop: 4, color: 'var(--brand-2)' }}
                            href={i.tecnicas.video_url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <PlayCircle size={13} /> Ver vídeo
                          </a>
                        )}
                      </div>
                      <Badge>{duracao(i.minutos)}</Badge>
                    </li>
                  )
                })}
              </ol>
            )}

            {plano.observacoes && (
              <div className="small" style={{ whiteSpace: 'pre-line' }}>
                <b>Observações:</b> {plano.observacoes}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
