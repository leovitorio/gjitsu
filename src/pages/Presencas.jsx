import { useCallback, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  BadgeCheck,
  CalendarCheck,
  CheckCheck,
  Clock,
  ClipboardCheck,
  MapPin,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import PassagensCatraca from '../components/PassagensCatraca'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { TIPO_TREINO_MAP } from '../lib/constants'
import { data as fmtData, dataHora, duracao, hora, hojeISO, numero } from '../lib/format'
import {
  Alert,
  Avatar,
  Badge,
  Belt,
  Button,
  Card,
  Empty,
  Loading,
  Stat,
} from '../components/ui'

/*
 * Conferência de presença.
 *
 * Quem marca é o aluno, e enquanto ninguém conferiu ele pode desmarcar. A
 * aprovação fecha o registro: sai das mãos dele e passa a ser da equipe.
 *
 * A tela agrupa por AULA porque é assim que a conferência acontece de verdade
 * — o professor olha a turma das 19h de ontem inteira, não um aluno solto.
 */

const JANELA = 14 // dias para trás; conferência é rotina de fim de treino

function desdeISO(dias) {
  const d = new Date()
  d.setDate(d.getDate() - dias)
  return d.toISOString().slice(0, 10)
}

// o submenu: /presencas (pendentes), /presencas/aprovadas e /presencas/todas
const SECOES = { aprovadas: 'APROVADAS', todas: 'TODAS' }

export default function Presencas() {
  const { academiaId, academia, pode } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const { secao } = useParams()
  const aba = SECOES[secao] ?? 'PENDENTES'
  const [busca, setBusca] = useState('')
  const [linhas, setLinhas] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(null)
  // seleção manual dentro de cada aula, para aprovar em lote
  const [marcadas, setMarcadas] = useState(() => new Set())

  const podeAprovar = pode('aprovarPresenca')

  const buscar = useCallback(async (vale) => {
    if (!academiaId) {
      setLinhas([])
      setCarregando(false)
      return
    }

    let consulta = supabase
      .from('vw_presencas')
      .select('*')
      .eq('academia_id', academiaId)
      .eq('presente', true)
      .gte('data', desdeISO(JANELA))

    if (aba === 'PENDENTES') consulta = consulta.is('aprovada_em', null)
    if (aba === 'APROVADAS') consulta = consulta.not('aprovada_em', 'is', null)

    const { data, error } = await consulta
      .order('data', { ascending: false })
      .order('hora_inicio', { ascending: false })
      .order('aluno_nome')
      .limit(600)

    if (!vale({ error })) return
    if (error) toastErro(traduzErro(error))
    setLinhas(data ?? [])
    // o que continua na lista continua marcado
    setMarcadas((m) => new Set((data ?? []).map((x) => x.id).filter((id) => m.has(id))))
    setCarregando(false)
  }, [academiaId, aba, toastErro])

  const carregar = useCarga(buscar, ['presencas', 'profiles'], setCarregando)

  /* Uma aula = um bloco. A chave junta dia, hora e unidade: é o que identifica
     a turma para quem confere. */
  const aulas = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    const filtradas = termo
      ? linhas.filter((l) => l.aluno_nome?.toLowerCase().includes(termo))
      : linhas

    const mapa = new Map()
    for (const l of filtradas) {
      if (!mapa.has(l.aula_id)) {
        mapa.set(l.aula_id, {
          id: l.aula_id,
          data: l.data,
          hora_inicio: l.hora_inicio,
          hora_fim: l.hora_fim,
          filial_nome: l.filial_nome,
          tipo: l.tipo,
          alunos: [],
        })
      }
      mapa.get(l.aula_id).alunos.push(l)
    }
    return [...mapa.values()]
  }, [linhas, busca])

  const pendentes = linhas.filter((l) => !l.aprovada_em)
  const hoje = hojeISO()

  function alternarMarca(id) {
    setMarcadas((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  function marcarAula(aula, ligar) {
    setMarcadas((s) => {
      const n = new Set(s)
      for (const a of aula.alunos) {
        if (a.aprovada_em) continue
        if (ligar) n.add(a.id)
        else n.delete(a.id)
      }
      return n
    })
  }

  async function aprovar(ids, aprovar_ = true) {
    if (!ids.length) return
    setSalvando(ids.join(','))
    const { data, error } = await supabase.rpc('aprovar_presencas', {
      p_ids: ids,
      p_aprovar: aprovar_,
    })
    setSalvando(null)

    if (error) return toastErro(traduzErro(error))
    sucesso(
      aprovar_
        ? `${numero(data ?? ids.length)} presença(s) aprovada(s).`
        : `${numero(data ?? ids.length)} presença(s) devolvida(s) para conferência.`,
    )
    carregar()
  }

  async function excluir(l) {
    const ok = await confirmar({
      titulo: 'Excluir esta presença?',
      item: `${l.aluno_nome} · ${fmtData(l.data)} às ${hora(l.hora_inicio)}`,
      mensagem: l.aprovada_em
        ? 'A presença já foi aprovada. Excluir apaga também o tempo de treino que ela somou ao histórico do aluno.'
        : 'O tempo de treino apurado nesta presença sai junto do histórico do aluno.',
      tom: 'danger',
      confirmar: 'Excluir presença',
    })
    if (!ok) return

    const { error } = await supabase.from('presencas').delete().eq('id', l.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Presença excluída.')
    carregar()
  }

  return (
    <div className="page">
      <div className="page-head">
        {podeAprovar && marcadas.size > 0 && (
          <div className="page-actions">
            <Button
              variant="primary"
              icon={CheckCheck}
              loading={Boolean(salvando)}
              onClick={() => aprovar([...marcadas])}
            >
              Aprovar {numero(marcadas.size)} selecionada(s)
            </Button>
          </div>
        )}
      </div>

      {!academiaId && <EscolhaAcademia acao="conferir presenças" />}

      {academiaId && (
        <>
          {podeAprovar && <PassagensCatraca academiaId={academiaId} aoResolver={carregar} />}

          <div className="grid grid-stats">
            <Stat label="Aguardando conferência" value={numero(pendentes.length)} icon={ClipboardCheck} tom="warn" />
            <Stat
              label="Pendentes de hoje"
              value={numero(pendentes.filter((l) => l.data === hoje).length)}
              icon={CalendarCheck}
              tom="brand"
            />
            <Stat
              label="Aprovadas no período"
              value={numero(linhas.filter((l) => l.aprovada_em).length)}
              icon={BadgeCheck}
              tom="ok"
            />
          </div>

          {!podeAprovar && (
            <Alert tom="info" icon={ShieldCheck}>
              Você acompanha as presenças da academia, mas aprovar e excluir é do professor
              para cima.
            </Alert>
          )}

          <div className="row">
            <div className="input-icon" style={{ flex: 1, minWidth: 200, maxWidth: 320 }}>
              <Search size={16} />
              <input
                className="input"
                placeholder="Buscar aluno…"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
              />
            </div>
            <Badge>últimos {JANELA} dias</Badge>
          </div>

          {carregando ? (
            <Loading texto="Buscando presenças…" altura={320} />
          ) : aulas.length === 0 ? (
            <Card>
              <Empty
                icon={ClipboardCheck}
                title={aba === 'PENDENTES' ? 'Nada para conferir' : 'Nenhuma presença no período'}
              >
                {aba === 'PENDENTES'
                  ? `Todas as presenças dos últimos ${JANELA} dias em ${academia?.nome ?? 'sua academia'} já foram aprovadas.`
                  : 'Ajuste o filtro ou espere os alunos marcarem presença nos treinos.'}
              </Empty>
            </Card>
          ) : (
            aulas.map((aula) => {
              const pend = aula.alunos.filter((a) => !a.aprovada_em)
              const todasMarcadas = pend.length > 0 && pend.every((a) => marcadas.has(a.id))

              return (
                <Card key={aula.id} className="col" style={{ gap: 0 }}>
                  <div className="card-head" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <div style={{ minWidth: 0 }}>
                      <div className="row-tight" style={{ gap: 8 }}>
                        <h3 style={{ margin: 0 }}>
                          {aula.data === hoje ? 'Hoje' : fmtData(aula.data)} · {hora(aula.hora_inicio)}
                        </h3>
                        {aula.tipo && (
                          <Badge tom={aula.tipo === 'KIMONO' ? 'brand' : 'accent'}>
                            {TIPO_TREINO_MAP[aula.tipo]?.label ?? aula.tipo}
                          </Badge>
                        )}
                        {pend.length > 0 && <Badge tom="warn">{numero(pend.length)} pendente(s)</Badge>}
                      </div>
                      <div className="small dim row-tight" style={{ gap: 5, marginTop: 4 }}>
                        <MapPin size={11} /> {aula.filial_nome}
                        <Clock size={11} style={{ marginLeft: 6 }} /> até {hora(aula.hora_fim)}
                      </div>
                    </div>

                    {podeAprovar && pend.length > 0 && (
                      <div className="row-tight" style={{ gap: 8 }}>
                        <Button size="sm" onClick={() => marcarAula(aula, !todasMarcadas)}>
                          {todasMarcadas ? 'Desmarcar turma' : 'Selecionar turma'}
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          icon={CheckCheck}
                          loading={salvando === pend.map((a) => a.id).join(',')}
                          onClick={() => aprovar(pend.map((a) => a.id))}
                        >
                          Aprovar turma
                        </Button>
                      </div>
                    )}
                  </div>

                  <div className="lista-presencas">
                    {aula.alunos.map((l) => (
                      <div key={l.id} className={`presenca-linha${l.aprovada_em ? ' aprovada' : ''}`}>
                        {podeAprovar && !l.aprovada_em ? (
                          <input
                            type="checkbox"
                            className="check"
                            checked={marcadas.has(l.id)}
                            onChange={() => alternarMarca(l.id)}
                            aria-label={`Selecionar ${l.aluno_nome}`}
                          />
                        ) : (
                          <span className="check-vazio" />
                        )}

                        <Avatar nome={l.aluno_nome} url={l.avatar_url} size="sm" />

                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="person-name truncate">
                            {l.aluno_nome}
                            {l.responsavel_id && <span className="dim small"> · dependente</span>}
                          </div>
                          <div className="small dim truncate">
                            Marcou {dataHora(l.checkin_em)}
                            {l.minutos > 0 && ` · ${duracao(l.minutos)} de treino apurados`}
                          </div>
                        </div>

                        <div className="hide-sm">
                          <Belt faixa={l.faixa} graus={l.graus} />
                        </div>

                        {l.aprovada_em ? (
                          <Badge tom="ok" title={`Por ${l.aprovada_por_nome ?? 'a equipe'} em ${dataHora(l.aprovada_em)}`}>
                            <BadgeCheck size={12} /> Aprovada
                          </Badge>
                        ) : (
                          <Badge tom="warn">Pendente</Badge>
                        )}

                        {podeAprovar && (
                          <div className="row-tight" style={{ gap: 6 }}>
                            {l.aprovada_em ? (
                              <Button
                                size="sm"
                                icon={RotateCcw}
                                title="Devolver para conferência"
                                onClick={() => aprovar([l.id], false)}
                              >
                                Reabrir
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="primary"
                                icon={CheckCheck}
                                loading={salvando === l.id}
                                onClick={() => aprovar([l.id])}
                              >
                                Aprovar
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="danger"
                              icon={Trash2}
                              title="Excluir a presença"
                              onClick={() => excluir(l)}
                            />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>
              )
            })
          )}
        </>
      )}
    </div>
  )
}
