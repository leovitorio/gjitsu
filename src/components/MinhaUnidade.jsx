import { useCallback, useState } from 'react'
import { Building2, Check, Clock, MapPin, Star } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import { useToast } from '../lib/toast'
import { dataHora } from '../lib/format'
import { Alert, Badge, Button, Card, CardHead, Loading } from './ui'

/**
 * Em qual unidade da academia carregada a pessoa está lotada.
 *
 * Quem define isso é a DIREÇÃO da academia (Mestre ADM, Mestre), não o próprio
 * aluno: a unidade é uma decisão de organização da academia, e a RLS de
 * academia_membros recusa a troca feita pelo interessado. Aqui a tela mostra
 * onde ele está e onde mais pode treinar.
 */
export default function MinhaUnidade() {
  const { profile } = useAuth()
  const { academiaId, academia } = useAcademia()

  const [filiais, setFiliais] = useState([])
  const [solicitacao, setSolicitacao] = useState(null)
  // a lotação vem do VÍNCULO, lida a cada visita
  const [minhaFilial, setMinhaFilial] = useState(null)
  const [carregando, setCarregando] = useState(true)

  // As unidades ofertadas são as da academia carregada: quem treina em mais de
  // uma escolhe a matriz de cada uma, trocando de academia no seletor do topo.
  const buscar = useCallback(async (vale) => {
    const [f, s, v] = await Promise.all([
      academiaId
        ? supabase
            .from('filiais')
            .select('id, nome, cidade, uf, is_matriz')
            .eq('academia_id', academiaId)
            .eq('status', 'ATIVO')
            .order('is_matriz', { ascending: false })
            .order('nome')
        : Promise.resolve({ data: [] }),
      supabase
        .from('solicitacoes')
        .select('*, academia:academias(nome)')
        .eq('user_id', profile.id)
        .order('created_at', { ascending: false })
        .limit(1),
      /*
       * Direto no vínculo, e não do contexto do aplicativo: `profile` e a lista
       * de academias são carregados UMA vez, na entrada. Quando a direção muda
       * a unidade de alguém que já está com a tela aberta, só a consulta viva
       * mostra a verdade — pelo contexto, a mudança só apareceria no próximo
       * login.
       */
      academiaId
        ? supabase
            .from('academia_membros')
            .select('filial_id')
            .eq('user_id', profile.id)
            .eq('academia_id', academiaId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ])
    if (!vale(f, s, v)) return
    setFiliais(f.data ?? [])
    setSolicitacao(s.data?.[0] ?? null)
    setMinhaFilial(v.data?.filial_id ?? null)
    setCarregando(false)
  }, [academiaId, profile?.id])

  const carregar = useCarga(buscar, ['filiais', 'solicitacoes', 'academia_membros'], setCarregando)

  if (carregando) return <Card className="card-pad"><Loading altura={120} texto="Carregando unidades…" /></Card>

  // Ainda sem academia carregada: mostra o estado do pedido, se houver
  if (!academiaId) {
    return (
      <Card className="card-pad col" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 14 }}>
          <span className="stat-icon" style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}>
            <Building2 size={19} />
          </span>
          <div style={{ flex: 1, minWidth: 220 }}>
            <b>Você ainda não faz parte de uma academia</b>
            <div className="small muted">
              Peça o link de convite à sua academia e solicite participação por lá.
            </div>
          </div>
        </div>

        {solicitacao?.status === 'PENDENTE' && (
          <Alert tom="info" icon={Clock}>
            Seu pedido para <b>{solicitacao.academia?.nome}</b> foi enviado em{' '}
            {dataHora(solicitacao.created_at)} e aguarda aprovação.
          </Alert>
        )}
        {solicitacao?.status === 'RECUSADA' && (
          <Alert tom="warn" icon={Clock}>
            Seu pedido para <b>{solicitacao.academia?.nome}</b> foi recusado
            {solicitacao.motivo ? `: ${solicitacao.motivo}` : '.'} Você pode solicitar de novo pelo link.
          </Alert>
        )}
      </Card>
    )
  }

  return (
    <Card>
      <CardHead
        title="Minha unidade"
        subtitle={`${profile.academia?.nome} · onde você está lotado`}
      />
      <div className="card-body col" style={{ gap: 12 }}>
        {filiais.length === 0 ? (
          <Alert tom="warn" icon={MapPin}>
            A sua academia ainda não tem unidades ativas cadastradas.
          </Alert>
        ) : (
          <>
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 10 }}>
              {filiais.map((f) => {
                // a unidade de lotação é a do vínculo com ESTA academia
                const atual = f.id === (minhaFilial ?? academia?.filial_id ?? profile.filial_id)
                return (
                  <div key={f.id} className={`unidade-card${atual ? ' on' : ''}`}>
                    <div className="row-tight" style={{ justifyContent: 'space-between' }}>
                      <span className="row-tight" style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                        <MapPin size={14} /> {f.nome}
                      </span>
                      {atual && <Badge tom="ok"><Check size={11} /> Sua unidade</Badge>}
                      {f.is_matriz && !atual && <Badge tom="warn"><Star size={11} /> Matriz</Badge>}
                    </div>
                    {(f.cidade || f.uf) && (
                      <div className="small dim" style={{ textAlign: 'left' }}>
                        {[f.cidade, f.uf].filter(Boolean).join('/')}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            <Alert tom="info" icon={Clock}>
              Quem define a sua unidade é a <b>direção da academia</b>. Isso não limita onde
              você treina: dá para participar do treino de qualquer filial e registrar
              presença normalmente pelo <b>Check-in</b>.
            </Alert>
          </>
        )}
      </div>
    </Card>
  )
}
