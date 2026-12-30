import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Building2,
  CalendarCheck,
  CalendarClock,
  DollarSign,
  GraduationCap,
  MapPin,
  Megaphone,
  Plus,
  Ticket,
  TrendingUp,
  TriangleAlert,
  Users,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import ConviteGraduacao from '../components/ConviteGraduacao'
import { ProgressoDoAluno } from '../components/ProgressoGraduacao'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import { DIAS_SEMANA, ROLE_INFO, TIPO_TREINO_MAP } from '../lib/constants'
import { competencia, data, dataHora, hora, moeda, numero, primeiroNome } from '../lib/format'
import { Avatar, Badge, Belt, Button, Card, CardHead, Empty, Loading, Stat, StatusBadge } from '../components/ui'

export default function Dashboard() {
  const { profile, role: roleSistema } = useAuth()
  // o painel segue a academia carregada, senão mostraria números de uma
  // academia diferente da que as outras telas estão exibindo
  const { academiaId, papel, podeCriarAcademia, nenhuma, pode } = useAcademia()
  // o papel que vale é o desta academia; sem nenhuma, o do sistema
  const role = papel ?? roleSistema
  const [resumo, setResumo] = useState(null)
  const [agenda, setAgenda] = useState([])
  const [avisos, setAvisos] = useState([])
  const [minhaGrade, setMinhaGrade] = useState([])
  const [minhasMensalidades, setMinhasMensalidades] = useState([])
  const [ultimosAlunos, setUltimosAlunos] = useState([])
  const [carregando, setCarregando] = useState(true)
  const aluno = role === 'ALUNO'
  const hoje = new Date().getDay()
  // não participa de nenhuma academia (o ADM do sistema sempre enxerga todas)
  const semAcademia = Boolean(profile) && nenhuma && roleSistema !== 'ADM'

  const buscar = useCallback(async (vale) => {
    if (!profile?.id) return
    const daAcademia = (q) => (academiaId ? q.eq('academia_id', academiaId) : q)

    const tarefas = [
      supabase.rpc('dashboard_resumo', { p_academia: academiaId || null }),
      // só o que está no ar hoje: período, dias do mês e ligado
      daAcademia(
        supabase
          .from('vw_avisos')
          .select('id, titulo, mensagem, publicado_em, fixado')
          .eq('no_ar', true),
      )
        .order('fixado', { ascending: false })
        .order('publicado_em', { ascending: false })
        .limit(4),
      daAcademia(
        supabase
          .from('vw_horarios')
          .select('*')
          .eq('dia_semana', hoje)
          .eq('status', 'ATIVO'),
      ).order('hora_inicio'),
    ]

    if (aluno) {
      tarefas.push(
        supabase
          .from('vw_horarios')
          .select('*')
          .eq('status', 'ATIVO')
          .eq('filial_id', profile.filial_id ?? '00000000-0000-0000-0000-000000000000')
          .order('dia_semana')
          .order('hora_inicio'),
        supabase
          .from('mensalidades')
          .select('id, competencia, valor, vencimento, status')
          .eq('aluno_id', profile.id)
          .order('competencia', { ascending: false })
          .limit(4),
      )
    } else {
      tarefas.push(
        daAcademia(
          supabase
            .from('profiles')
            .select('id, nome, faixa, graus, created_at, avatar_url')
            .eq('role', 'ALUNO'),
        )
          .order('created_at', { ascending: false })
          .limit(5),
      )
    }

    const r = await Promise.all(tarefas)
    if (!vale(...r)) return

    setResumo(r[0].data ?? null)
    setAvisos(r[1].data ?? [])
    setAgenda(r[2].data ?? [])
    if (aluno) {
      setMinhaGrade(r[3]?.data ?? [])
      setMinhasMensalidades(r[4]?.data ?? [])
    } else {
      setUltimosAlunos(r[3]?.data ?? [])
    }
    setCarregando(false)
  }, [profile?.id, profile?.filial_id, aluno, hoje, academiaId])
  useCarga(buscar, ['presencas', 'academia_membros', 'mensalidades', 'horarios', 'horario_professores', 'filiais', 'profiles', 'avisos'], setCarregando)

  if (carregando) return <div className="page"><Loading texto="Montando seu painel…" altura={420} /></div>

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Olá, {primeiroNome(profile?.nome)} 👋</h1>
          <p>
            {ROLE_INFO[role]?.label}
            {profile?.academia?.nome ? ` · ${profile.academia.nome}` : ''}
            {profile?.filial?.nome ? ` · ${profile.filial.nome}` : ''}
          </p>
        </div>
        <div className="page-actions">
          <Link to="/checkin" className="btn btn-primary">
            <CalendarCheck size={16} /> Fazer check-in
          </Link>
          {podeCriarAcademia && (
            <Link to="/academias" className="btn">
              <Plus size={16} /> Nova academia
            </Link>
          )}
        </div>
      </div>

      <ConviteGraduacao />

      {semAcademia && (
        <Card className="card-pad">
          <div className="row" style={{ gap: 14 }}>
            <span className="stat-icon" style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}>
              <TriangleAlert size={20} />
            </span>
            <div style={{ flex: 1, minWidth: 220 }}>
              <b>Você ainda não está vinculado a uma academia</b>
              <div className="small muted">
                Peça o link de convite à sua academia e solicite participação. Depois de
                aprovado, a direção define a unidade em que você treina.
              </div>
            </div>
            <Link to="/perfil" className="btn btn-primary">
              <Ticket size={16} /> Ver situação
            </Link>
            {podeCriarAcademia && (
              <Link to="/academias" className="btn">
                <Plus size={16} /> Criar academia
              </Link>
            )}
          </div>
        </Card>
      )}

      {aluno ? (
        <AlunoDashboard
          profile={profile}
          grade={minhaGrade}
          mensalidades={minhasMensalidades}
          resumo={resumo}
        />
      ) : (
        <div className="grid grid-stats">
          <Stat label="Academias" value={numero(resumo?.academias)} icon={Building2} tom="brand" foot="Redes sob sua gestão" />
          <Stat label="Filiais" value={numero(resumo?.filiais)} icon={MapPin} tom="accent" foot="Unidades ativas" />
          <Stat label="Alunos ativos" value={numero(resumo?.alunos)} icon={GraduationCap} tom="ok" foot="Vinculados às suas unidades" />
          <Stat label="Equipe" value={numero(resumo?.equipe)} icon={Users} tom="info" foot="Mestres, professores e instrutores" />
          <Stat label="Horários" value={numero(resumo?.horarios)} icon={CalendarClock} tom="accent" foot="Treinos na grade semanal" />
          <Stat label="Check-ins hoje" value={numero(resumo?.checkins_hoje)} icon={CalendarCheck} tom="ok" foot={data(new Date())} />
          <Stat label="Receita do mês" value={moeda(resumo?.receita_mes)} icon={TrendingUp} tom="ok" foot="Mensalidades recebidas" />
          <Stat label="Inadimplentes" value={numero(resumo?.inadimplentes)} icon={DollarSign} tom={resumo?.inadimplentes > 0 ? 'danger' : 'ok'} foot="Cobranças vencidas" />
        </div>
      )}

      <div className="grid grid-2">
        <Card>
          <CardHead title="Agenda de hoje" subtitle={DIAS_SEMANA[hoje].label}>
            {/* Horários é tela de gestão: para o aluno o atalho levaria a um
                "acesso restrito". A grade da unidade dele já está logo abaixo. */}
            {!aluno && <Link to="/horarios" className="btn btn-sm btn-ghost">Ver grade</Link>}
          </CardHead>
          <div className="card-body" style={{ paddingTop: 6, paddingBottom: 6 }}>
            {agenda.length === 0 ? (
              <Empty icon={CalendarCheck} title="Nenhuma aula hoje">
                Os treinos com horário em {DIAS_SEMANA[hoje].label.toLowerCase()} aparecem aqui.
              </Empty>
            ) : (
              <div className="list">
                {agenda.map((h) => (
                  <div className="list-item" key={h.id}>
                    <span
                      style={{
                        width: 4,
                        alignSelf: 'stretch',
                        borderRadius: 4,
                        background: TIPO_TREINO_MAP[h.tipo]?.cor || 'var(--brand)',
                        flex: 'none',
                      }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="truncate" style={{ fontWeight: 560 }}>
                        {TIPO_TREINO_MAP[h.tipo]?.label} · {h.nivel}
                      </div>
                      <div className="small dim truncate">
                        {h.filial_nome}
                        {h.professores ? ` · ${h.professores}` : ''}
                      </div>
                    </div>
                    <Badge tom="accent">{hora(h.hora_inicio)} – {hora(h.hora_fim)}</Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card>
          <CardHead title="Mural de avisos" subtitle="Os avisos no ar agora">
            {pode('publicarAviso') && (
              <Link to="/avisos" className="btn btn-sm btn-ghost">Gerenciar</Link>
            )}
          </CardHead>
          <div className="card-body" style={{ paddingTop: 6, paddingBottom: 6 }}>
            {avisos.length === 0 ? (
              <Empty icon={Megaphone} title="Nenhum aviso no ar">
                Os avisos da direção aparecem aqui e em pop-up, até cada um confirmar a leitura.
              </Empty>
            ) : (
              <div className="list">
                {avisos.map((a) => (
                  <div className="list-item" key={a.id} style={{ alignItems: 'flex-start' }}>
                    <span className="stat-icon" style={{ width: 34, height: 34, background: 'var(--brand-soft)', color: 'var(--brand-2)' }}>
                      <Megaphone size={16} />
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="row-tight">
                        <b style={{ fontSize: '0.9rem' }}>{a.titulo}</b>
                        {a.fixado && <Badge tom="warn">Fixado</Badge>}
                      </div>
                      <div className="small muted">{a.mensagem}</div>
                      <div className="small dim" style={{ marginTop: 3 }}>{dataHora(a.publicado_em)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      {!aluno && (
        <Card>
          <CardHead title="Últimos alunos cadastrados">
            <Link to="/alunos" className="btn btn-sm btn-ghost">Ver todos</Link>
          </CardHead>
          <div className="card-body" style={{ paddingTop: 6, paddingBottom: 6 }}>
            {ultimosAlunos.length === 0 ? (
              <Empty icon={GraduationCap} title="Nenhum aluno ainda">
                Cadastre alunos ou envie um link de convite (tela Convites) para que se cadastrem sozinhos.
              </Empty>
            ) : (
              <div className="list">
                {ultimosAlunos.map((a) => (
                  <div className="list-item" key={a.id}>
                    <div className="person" style={{ flex: 1 }}>
                      <Avatar nome={a.nome} url={a.avatar_url} size="sm" />
                      <div style={{ minWidth: 0 }}>
                        <div className="person-name truncate">{a.nome}</div>
                        <div className="person-meta">Entrou em {data(a.created_at)}</div>
                      </div>
                    </div>
                    <Belt faixa={a.faixa} graus={a.graus} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  )
}

function AlunoDashboard({ profile, grade, mensalidades, resumo }) {
  // o progresso até o próximo grau é medido pela matriz da academia carregada
  const { academiaId } = useAcademia()
  const pendentes = mensalidades.filter((m) => ['PENDENTE', 'ATRASADA'].includes(m.status))
  const hoje = new Date().getDay()
  const gradeHoje = grade.filter((h) => h.dia_semana === hoje)

  return (
    <>
      <div className="grid grid-stats">
        <Card className="stat" hover>
          <div className="stat-top">
            <span className="stat-label">Sua graduação</span>
            <span className="stat-icon" style={{ background: 'var(--brand-soft)', color: 'var(--brand-2)' }}>
              <GraduationCap size={19} />
            </span>
          </div>
          <div style={{ marginTop: 4 }}>
            <Belt faixa={profile?.faixa} graus={profile?.graus} tamanho="m" />
          </div>
          <div className="stat-foot">Faixa atual registrada pelo seu mestre</div>
        </Card>
        <Stat
          label="Treinos hoje"
          value={numero(gradeHoje.length)}
          icon={CalendarClock}
          tom="accent"
          foot={gradeHoje.length ? `Próximo às ${hora(gradeHoje[0].hora_inicio)}` : 'Sem treino na sua unidade'}
        />
        <Stat label="Check-ins hoje" value={numero(resumo?.checkins_hoje)} icon={CalendarCheck} tom="ok" foot="Presenças na sua unidade" />
        <Stat
          label="Mensalidades em aberto"
          value={numero(pendentes.length)}
          icon={DollarSign}
          tom={pendentes.length ? 'warn' : 'ok'}
          foot={pendentes.length ? `Próximo vencimento em ${data(pendentes[0].vencimento)}` : 'Tudo em dia'}
        />
      </div>

      {/* quanto falta para o próximo grau, pela matriz da academia. Quem
          gradua é o mestre — e ele pode graduar antes */}
      {academiaId && (
        <Card>
          <CardHead title="Rumo ao próximo grau" subtitle="Seus check-ins desde a última graduação" />
          <div className="card-body">
            <ProgressoDoAluno
              academiaId={academiaId}
              alunoId={profile?.id}
              vazio={<span className="small dim">Sem dados de graduação por enquanto.</span>}
            />
          </div>
        </Card>
      )}

      <div className="grid grid-2">
        <Card>
          <CardHead title="Grade da minha unidade" subtitle={profile?.filial?.nome || 'Sem filial definida'} />
          <div className="card-body" style={{ paddingTop: 6, paddingBottom: 6 }}>
            {grade.length === 0 ? (
              <Empty icon={CalendarClock} title="Nenhum treino na grade">
                Assim que a sua unidade montar os horários, eles aparecem aqui.
              </Empty>
            ) : (
              <div className="list">
                {grade.slice(0, 8).map((h) => (
                  <div className="list-item" key={h.id}>
                    <span style={{ width: 4, alignSelf: 'stretch', borderRadius: 4, background: TIPO_TREINO_MAP[h.tipo]?.cor || 'var(--brand)', flex: 'none' }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="truncate" style={{ fontWeight: 560 }}>
                        {DIAS_SEMANA[h.dia_semana].label} · {TIPO_TREINO_MAP[h.tipo]?.label}
                      </div>
                      <div className="small dim truncate">
                        {h.nivel}
                        {h.professores ? ` · ${h.professores}` : ''}
                      </div>
                    </div>
                    <Badge tom={h.dia_semana === hoje ? 'brand' : 'accent'}>
                      {hora(h.hora_inicio)} – {hora(h.hora_fim)}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card>
          <CardHead title="Minhas mensalidades" />
          <div className="card-body" style={{ paddingTop: 6, paddingBottom: 6 }}>
            {mensalidades.length === 0 ? (
              <Empty icon={DollarSign} title="Nenhuma cobrança registrada">
                Quando um plano for vinculado ao seu cadastro, as mensalidades aparecem aqui.
              </Empty>
            ) : (
              <div className="list">
                {mensalidades.map((m) => (
                  <div className="list-item" key={m.id}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 560, textTransform: 'capitalize' }}>{competencia(m.competencia)}</div>
                      <div className="small dim">Vence em {data(m.vencimento)}</div>
                    </div>
                    <b style={{ fontVariantNumeric: 'tabular-nums' }}>{moeda(m.valor)}</b>
                    <StatusBadge status={m.status} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>
    </>
  )
}
