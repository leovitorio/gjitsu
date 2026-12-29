import { useCallback, useEffect, useMemo, useState } from 'react'
import { DoorOpen, Check, X } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { MODALIDADE_MAP } from '../lib/constants'
import { dataHora, hora } from '../lib/format'
import { Avatar, Badge, Button, Card, Select } from './ui'

/*
 * Passagens na catraca que caíram FORA da janela de 30 min de qualquer aula.
 * O professor escolhe o horário (grade do dia) e a passagem vira presença
 * pendente de aprovação na lista normal — ou é ignorada (visitante).
 *
 * As que caíram DENTRO da janela já viram presença sozinhas e aparecem direto
 * na lista de aprovação; não passam por aqui.
 */

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

// dia da semana (0=Dom) no fuso de Brasília a partir de um timestamp
function diaSemanaSP(iso) {
  const curto = new Date(iso).toLocaleString('en-US', {
    timeZone: 'America/Sao_Paulo', weekday: 'short',
  })
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[curto] ?? 0
}

export default function PassagensCatraca({ academiaId, aoResolver }) {
  const { sucesso, erro: toastErro } = useToast()
  const [passagens, setPassagens] = useState([])
  const [horarios, setHorarios] = useState([])
  const [escolha, setEscolha] = useState({}) // passagem_id -> horario_id
  const [salvando, setSalvando] = useState(null)

  const carregar = useCallback(async () => {
    if (!academiaId) { setPassagens([]); return }

    const { data: ps, error } = await supabase
      .from('vw_catraca_passagens')
      .select('id,aluno_id,aluno_nome,avatar_url,faixa,graus,quando,filial_id,filial_nome,catraca_nome')
      .eq('academia_id', academiaId)
      .eq('status', 'PENDENTE')
      .order('quando', { ascending: false })
      .limit(200)
    if (error) { toastErro(traduzErro(error)); return }
    setPassagens(ps ?? [])

    // grade das filiais da academia, para o professor escolher a aula
    const { data: fs } = await supabase.from('filiais').select('id').eq('academia_id', academiaId)
    const ids = (fs ?? []).map((f) => f.id)
    if (ids.length) {
      const { data: hs } = await supabase
        .from('horarios')
        .select('id,filial_id,dia_semana,hora_inicio,hora_fim,tipo,modalidade')
        .in('filial_id', ids)
        .eq('status', 'ATIVO')
        .order('hora_inicio')
      setHorarios(hs ?? [])
    } else {
      setHorarios([])
    }
  }, [academiaId, toastErro])

  useEffect(() => { carregar() }, [carregar])

  // opções de horário por passagem: mesma filial (se houver) e mesmo dia da semana
  const opcoesPara = useMemo(() => {
    return (p) => {
      const dow = diaSemanaSP(p.quando)
      return horarios
        .filter((h) => h.dia_semana === dow && (!p.filial_id || h.filial_id === p.filial_id))
        .map((h) => ({
          value: h.id,
          label: `${DIAS[h.dia_semana]} ${hora(h.hora_inicio)}–${hora(h.hora_fim)} · ${MODALIDADE_MAP[h.modalidade]?.label ?? h.modalidade}${h.tipo === 'NOGI' ? ' (No-Gi)' : ''}`,
        }))
    }
  }, [horarios])

  async function resolver(p) {
    const horarioId = escolha[p.id]
    if (!horarioId) return toastErro('Escolha a aula desta passagem.')
    setSalvando(p.id)
    const { error } = await supabase.rpc('resolver_passagem_catraca', {
      p_passagem: p.id, p_horario: horarioId,
    })
    setSalvando(null)
    if (error) return toastErro(traduzErro(error))
    sucesso('Presença lançada — aguarda aprovação na lista abaixo.')
    carregar()
    aoResolver?.()
  }

  async function ignorar(p) {
    setSalvando(p.id)
    const { error } = await supabase.rpc('ignorar_passagem_catraca', { p_passagem: p.id })
    setSalvando(null)
    if (error) return toastErro(traduzErro(error))
    sucesso('Passagem ignorada.')
    carregar()
  }

  if (!passagens.length) return null

  return (
    <Card className="col" style={{ gap: 0 }}>
      <div className="card-head" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="row-tight" style={{ gap: 8 }}>
          <DoorOpen size={16} />
          <h3 style={{ margin: 0 }}>Passagens na catraca sem aula</h3>
          <Badge tom="warn">{passagens.length}</Badge>
        </div>
        <span className="small dim">Escolha a aula de cada passagem; vira presença pendente de aprovação.</span>
      </div>

      <div className="lista-presencas">
        {passagens.map((p) => {
          const ops = opcoesPara(p)
          return (
            <div key={p.id} className="presenca-linha">
              <Avatar nome={p.aluno_nome} url={p.avatar_url} size="sm" />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="person-name truncate">{p.aluno_nome}</div>
                <div className="small dim truncate">
                  Passou {dataHora(p.quando)}
                  {p.filial_nome && <> · {p.filial_nome}</>}
                </div>
              </div>

              <div style={{ minWidth: 200, maxWidth: 280, flex: 1 }}>
                <Select
                  value={escolha[p.id] ?? ''}
                  onChange={(e) => setEscolha((s) => ({ ...s, [p.id]: e.target.value }))}
                  options={[
                    { value: '', label: ops.length ? 'Escolher a aula…' : 'Sem aula nesse dia' },
                    ...ops,
                  ]}
                  disabled={!ops.length}
                />
              </div>

              <div className="row-tight" style={{ gap: 6 }}>
                <Button
                  size="sm"
                  variant="primary"
                  icon={Check}
                  loading={salvando === p.id}
                  disabled={!escolha[p.id]}
                  onClick={() => resolver(p)}
                >
                  Lançar
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={X}
                  title="Não era treino (visitante)"
                  onClick={() => ignorar(p)}
                >
                  Ignorar
                </Button>
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}
