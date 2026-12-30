import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BadgeCheck,
  Building2,
  CalendarClock,
  Check,
  CircleCheckBig,
  ClipboardList,
  Clock,
  History,
  Lock,
  MapPin,
  TriangleAlert,
  User,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'
import {
  DIAS_SEMANA,
  MODALIDADE_MAP,
  PUBLICO_TREINO_MAP,
  TIPO_TREINO_MAP,
} from '../lib/constants'
import { data as fmtData, duracao, hora, numero, primeiroNome } from '../lib/format'
import { Alert, Avatar, Badge, Button, Card, Empty, Loading } from '../components/ui'

/*
 * O aluno marca a própria presença.
 *
 * A janela abre na HORA DE INÍCIO do treino e dura 24 horas: o treino das 19h
 * aceita check-in das 19h até as 19h do dia seguinte. Quem treinou à noite e
 * só abriu o aplicativo no outro dia ainda consegue registrar. Por isso a tela
 * pode mostrar dois blocos — hoje e ontem — e cada botão leva a data do seu
 * treino. Quais treinos estão abertos quem decide é o banco (checkin_aberto).
 */
export default function CheckIn() {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()

  const [treinos, setTreinos] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(null)
  // de quem é o check-in: o próprio usuário ou um dependente dele
  const [dependentes, setDependentes] = useState([])
  const [alunoId, setAlunoId] = useState(null)
  // as academias que barram a presença desta pessoa por mensalidade vencida.
  // Sem isto o botão girava e voltava com erro: a pessoa clicava, esperava e
  // levava um "não". O banco continua sendo quem decide (fazer_checkin); aqui
  // a mesma resposta chega ANTES do clique, como já se faz com o conflito.
  const [travadas, setTravadas] = useState(new Set())

  const hoje = new Date().getDay()
  const souEu = !alunoId || alunoId === profile?.id
  const quem = souEu ? profile : dependentes.find((d) => d.id === alunoId)

  // os dependentes carregam uma vez; a grade recarrega a cada troca de pessoa
  useEffect(() => {
    if (!profile?.id) return
    let vivo = true

    supabase
      .from('profiles')
      .select('id, nome, avatar_url')
      .eq('responsavel_id', profile.id)
      .order('nome')
      .then(({ data }) => { if (vivo) setDependentes(data ?? []) })

    return () => { vivo = false }
  }, [profile?.id])

  const buscar = useCallback(async (vale) => {
    const alvo = alunoId ?? profile?.id

    const [grade, pend] = await Promise.all([
      supabase.rpc('meus_treinos_abertos', { p_aluno: alunoId ?? null }),
      // a MESMA fonte do pop-up de pendência e da trava do banco. Erro aqui
      // (schema ainda não rodado) não atrapalha o check-in: sem a lista, nada
      // fica travado na tela e o banco segue recusando se for o caso.
      supabase.rpc('minhas_pendencias'),
    ])

    if (!vale(grade, pend)) return
    if (grade.error) toastErro(traduzErro(grade.error))
    setTreinos(grade.data ?? [])

    // O erro continua SEM toast: barrar a grade inteira porque a lista de
    // pendência falhou seria pior do que não travar. Mas ele não some mais em
    // silêncio — sem esta linha, "função não existe no banco" e "aluno está em
    // dia" davam exatamente a mesma tela, e não havia como distinguir as duas.
    if (pend.error) console.warn('[GJITSU] minhas_pendencias falhou — nenhum botão será bloqueado:', pend.error.message)

    setTravadas(
      new Set(
        (pend.data ?? [])
          .filter((p) => p.bloqueia && p.aluno_id === alvo)
          .map((p) => p.academia_id),
      ),
    )
    setCarregando(false)
  }, [alunoId, profile?.id, toastErro])

  const carregar = useCarga(buscar, ['horarios', 'horario_professores', 'presencas', 'planos_treino', 'academia_membros', 'mensalidades'])

  // a janela abre e fecha pela hora do treino: com a tela aberta, a lista se
  // atualiza sozinha a cada minuto — o treino aparece quando começa
  useEffect(() => {
    const t = setInterval(carregar, 60000)
    return () => clearInterval(t)
  }, [carregar])

  // a chave é horário + data: o mesmo treino aparece nos dois dias
  const chave = (t) => `${t.horario_id}|${t.data_treino}`

  async function alternar(t) {
    const args = { p_horario: t.horario_id, p_data: t.data_treino, p_aluno: alunoId ?? null }

    setSalvando(chave(t))
    const { data, error } = t.presente
      ? await supabase.rpc('cancelar_checkin', args)
      : await supabase.rpc('fazer_checkin', args)
    setSalvando(null)

    if (error) return toastErro(traduzErro(error))

    if (t.presente) {
      sucesso('Check-in desfeito.')
    } else {
      // o retorno traz o tempo que o treino somou ao histórico do aluno
      const min = Number(data?.minutos) || 0
      const dono = souEu ? 'seu histórico' : `histórico de ${primeiroNome(quem?.nome)}`
      sucesso(
        min
          ? `Presença confirmada · ${duracao(min)} somados ao ${dono} de treino.`
          : 'Presença confirmada. Bom treino!',
      )
    }
    carregar()
  }

  // a função já devolve hoje primeiro; aqui só se agrupa por dia
  const dias = useMemo(() => {
    const mapa = new Map()
    for (const t of treinos) {
      if (!mapa.has(t.data_treino)) mapa.set(t.data_treino, [])
      mapa.get(t.data_treino).push(t)
    }
    return [...mapa.entries()]
  }, [treinos])

  const confirmados = treinos.filter((t) => t.presente).length

  /*
   * Quem treina em mais de uma academia vê as duas grades juntas. Aí o nome da
   * academia deixa de ser redundante e passa a ser o que separa um treino das
   * 19h do outro — com uma só, ele é ruído.
   */
  const variasAcademias = new Set(treinos.map((t) => t.academia_id)).size > 1

  /*
   * Mesma ideia para a MODALIDADE: com Judô e Jiu-Jitsu às 19h na mesma
   * unidade, são dois cards iguais na tela e o selo é o que diz em qual deles
   * o aluno está marcando presença. Numa academia de uma modalidade só, ele
   * seria ruído.
   */
  const variasModalidades = new Set(treinos.map((t) => t.modalidade)).size > 1

  if (carregando) return <div className="page"><Loading texto="Buscando seus treinos…" altura={360} /></div>

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <p>{DIAS_SEMANA[hoje].label}, {new Date().toLocaleDateString('pt-BR')}</p>
        </div>
        {treinos.length > 0 && (
          <div className="page-actions">
            <Badge tom={confirmados ? 'ok' : undefined}>
              {numero(confirmados)} de {numero(treinos.length)} confirmado(s)
            </Badge>
          </div>
        )}
      </div>

      {/* com dependentes, a primeira decisão é DE QUEM é o check-in */}
      {dependentes.length > 0 && (
        <Card className="card-pad col" style={{ gap: 10 }}>
          <span className="small dim">Marcando presença de</span>
          <div className="row-tight" style={{ gap: 8 }}>
            <button
              className={`chip-pessoa${souEu ? ' on' : ''}`}
              onClick={() => setAlunoId(null)}
            >
              <Avatar nome={profile?.nome} url={profile?.avatar_url} size="sm" />
              Eu
            </button>

            {dependentes.map((d) => (
              <button
                key={d.id}
                className={`chip-pessoa${alunoId === d.id ? ' on' : ''}`}
                onClick={() => setAlunoId(d.id)}
              >
                <Avatar nome={d.nome} url={d.avatar_url} size="sm" />
                {primeiroNome(d.nome)}
              </button>
            ))}
          </div>
        </Card>
      )}

      {souEu && !profile?.filial_id && (
        <Alert tom="warn" icon={MapPin}>
          Você ainda não está vinculado a uma unidade. Use o código de convite da sua
          academia em <b>Meu perfil</b> para liberar o check-in.
        </Alert>
      )}

      {treinos.length === 0 ? (
        <Card>
          <Empty icon={CalendarClock} title="Nenhum treino em aberto">
            {souEu
              ? 'Nenhum treino com check-in aberto agora. O check-in de cada treino abre na hora em que ele começa e fica disponível por 24 horas.'
              : `${primeiroNome(quem?.nome)} não tem treino com check-in aberto agora. O check-in abre na hora em que o treino começa. Se ainda não está numa academia, use o link de convite dela para inscrever.`}
          </Empty>
        </Card>
      ) : (
        dias.map(([dia, doDia]) => (
          <div key={dia} className="col" style={{ gap: 12 }}>
            <div className="row-tight" style={{ gap: 8 }}>
              <h3>{doDia[0].hoje ? 'Hoje' : 'Ontem'}</h3>
              <span className="small dim">{fmtData(dia)}</span>
              {!doDia[0].hoje && (
                <Badge tom="warn">
                  <History size={11} /> Fecha hoje, no horário do treino
                </Badge>
              )}
            </div>

            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))' }}>
              {doDia.map((t) => (
                <Card key={chave(t)} className={`card-pad col checkin-card${t.presente ? ' on' : ''}`}>
                  <div className="row" style={{ alignItems: 'flex-start' }}>
                    <span
                      className="checkin-hora"
                      style={{ color: TIPO_TREINO_MAP[t.tipo]?.cor || 'var(--brand)' }}
                    >
                      {hora(t.hora_inicio)}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="row-tight" style={{ gap: 4 }}>
                        {variasModalidades && (
                          <Badge tom={MODALIDADE_MAP[t.modalidade]?.tom}>
                            {MODALIDADE_MAP[t.modalidade]?.label ?? t.modalidade}
                          </Badge>
                        )}
                        <Badge tom={t.tipo === 'KIMONO' ? 'brand' : 'accent'}>
                          {TIPO_TREINO_MAP[t.tipo]?.label ?? t.tipo}
                        </Badge>
                        {t.publico !== 'MISTO' && (
                          <Badge tom="info">{PUBLICO_TREINO_MAP[t.publico]?.label}</Badge>
                        )}
                        {variasAcademias && (
                          <Badge tom="brand"><Building2 size={11} /> {t.academia_nome}</Badge>
                        )}
                      </div>
                      <div className="small dim" style={{ marginTop: 4 }}>
                        <Clock size={11} style={{ display: 'inline', marginRight: 4 }} />
                        até {hora(t.hora_fim)} · {t.nivel} · {t.faixa_etaria}
                      </div>
                      <div className="small dim truncate row-tight" style={{ gap: 5 }}>
                        <MapPin size={11} />
                        {t.filial_nome}
                        {t.principal ? (
                          <span className="dim">· sua unidade</span>
                        ) : (
                          <Badge tom="warn">Outra unidade</Badge>
                        )}
                      </div>
                      {t.professores && (
                        <div className="small dim truncate">
                          <User size={11} style={{ display: 'inline', marginRight: 4 }} />
                          {t.professores}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* o que estava planejado: é o tempo que entra no histórico */}
                  {t.plano_min > 0 && (
                    <div className="small dim row-tight" style={{ gap: 5 }}>
                      <ClipboardList size={11} />
                      <span className="truncate">
                        {t.plano_titulo || 'Treino planejado'} · {duracao(t.plano_min)} em{' '}
                        {numero(t.plano_itens)} atividade(s)
                      </span>
                    </div>
                  )}

                  {/* até quando dá para marcar (ou desfazer): 24 horas após o início */}
                  {!t.aprovada && (
                    <div className="small dim row-tight" style={{ gap: 5 }}>
                      <History size={11} />
                      Check-in até {t.hoje ? 'amanhã' : 'hoje'} às {hora(t.hora_inicio)}
                    </div>
                  )}

                  {/* aprovada pelo professor, a presença sai das mãos do aluno */}
                  {t.aprovada && (
                    <div className="small row-tight" style={{ gap: 5, color: 'var(--ok)' }}>
                      <BadgeCheck size={12} />
                      Conferida pelo professor
                    </div>
                  )}

                  {/* o banco recusa presença em horários sobrepostos; aqui o
                      aviso chega antes do clique, e não como erro depois dele */}
                  {!t.presente && t.conflito && (
                    <div className="small dim row-tight" style={{ gap: 5 }}>
                      <TriangleAlert size={12} />
                      Você já marcou outro treino neste mesmo horário.
                    </div>
                  )}

                  {/* mensalidade vencida numa academia que liga a trava: o
                      motivo aparece aqui e o botão abaixo nasce desabilitado.
                      Só vale para MARCAR — quem já tem presença continua
                      podendo desfazer, que é o que cancelar_checkin permite. */}
                  {!t.presente && travadas.has(t.academia_id) && (
                    <div className="small row-tight" style={{ gap: 5, color: '#fcd34d' }}>
                      <TriangleAlert size={12} />
                      Mensalidade em atraso: o check-in está liberado para quem está em dia.
                    </div>
                  )}

                  <Button
                    variant={t.presente ? 'default' : 'primary'}
                    icon={
                      t.aprovada || (!t.presente && travadas.has(t.academia_id))
                        ? Lock
                        : t.presente
                          ? CircleCheckBig
                          : Check
                    }
                    block
                    disabled={
                      t.aprovada
                      || (!t.presente && (t.conflito || travadas.has(t.academia_id)))
                    }
                    title={
                      t.aprovada
                        ? 'Presença já aprovada pela academia. Para corrigir, fale com o professor.'
                        : !t.presente && travadas.has(t.academia_id)
                          ? 'Há mensalidade vencida nesta academia. Procure a recepção para regularizar.'
                          : !t.presente && t.conflito
                            ? 'Não dá para treinar em dois horários que se sobrepõem.'
                            : undefined
                    }
                    loading={salvando === chave(t)}
                    onClick={() => alternar(t)}
                    style={{ marginTop: 'auto' }}
                  >
                    {t.aprovada
                      ? 'Presença aprovada'
                      : t.presente
                        ? 'Presença confirmada'
                        : travadas.has(t.academia_id)
                          ? 'Mensalidade em atraso'
                          : 'Marcar presença'}
                  </Button>
                </Card>
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  )
}
