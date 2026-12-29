import { useEffect, useState } from 'react'
import { MessageSquare } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { dataHora } from '../lib/format'
import { Badge, Card, CardHead, Empty, Loading } from './ui'

/*
 * O retorno que o aluno recebeu dos professores — é AQUI que ele lê.
 *
 * Abrir esta tela é o que marca como lido: o alerta da barra lateral aponta
 * para cá, e ler é o que o apaga. Marcar antes de mostrar seria mentira; pedir
 * um botão "marcar como lido" seria burocracia — a pessoa abriu o perfil para
 * ler, e leu.
 *
 * Os NÃO LIDOS continuam destacados nesta visita, mesmo depois da marcação: a
 * lista é carregada antes, e `novos` guarda quais eram. Sem isso, o destaque
 * sumiria no mesmo instante em que a pessoa chegasse para ver o que era novo.
 */

const TOM = {
  ELOGIO: 'ok',
  ATENCAO: 'warn',
  COMPORTAMENTO: 'info',
  DESEMPENHO: 'brand',
}

const ROTULO = {
  ELOGIO: 'Elogio',
  ATENCAO: 'Atenção',
  COMPORTAMENTO: 'Comportamento',
  DESEMPENHO: 'Desempenho',
}

export default function MeusFeedbacks() {
  const { profile } = useAuth()
  const [lista, setLista] = useState([])
  const [novos, setNovos] = useState(() => new Set())
  const [carregando, setCarregando] = useState(true)

  useEffect(() => {
    if (!profile?.id) return
    let vivo = true

    supabase
      .from('feedbacks')
      .select('id, tipo, mensagem, lido_em, created_at, academia:academias(nome), autor:profiles!feedbacks_autor_id_fkey(nome)')
      .eq('aluno_id', profile.id)
      .order('created_at', { ascending: false })
      .then(async ({ data: linhas, error }) => {
        if (!vivo) return
        // schema ainda sem a tabela: o cartão simplesmente não aparece
        if (error) return setCarregando(false)

        const recebidos = linhas ?? []
        setLista(recebidos)
        setNovos(new Set(recebidos.filter((f) => !f.lido_em).map((f) => f.id)))
        setCarregando(false)

        if (recebidos.some((f) => !f.lido_em)) {
          const { error: erroLeitura } = await supabase.rpc('marcar_feedbacks_lidos')
          // o selo da barra lateral cai junto, sem esperar a próxima sondagem
          if (!erroLeitura) window.dispatchEvent(new Event('gjiu:avisos'))
        }
      })

    return () => { vivo = false }
  }, [profile?.id])

  if (carregando) {
    return (
      <Card>
        <CardHead title="Meus feedbacks" subtitle="O que os professores têm a dizer sobre o seu treino" />
        <div className="card-body"><Loading altura={80} /></div>
      </Card>
    )
  }

  return (
    <Card>
      <CardHead
        title="Meus feedbacks"
        subtitle="O que os professores têm a dizer sobre o seu treino"
      >
        {novos.size > 0 && <Badge tom="warn">{novos.size} novo(s)</Badge>}
      </CardHead>

      <div className="card-body">
        {lista.length === 0 ? (
          <Empty icon={MessageSquare} title="Nenhum feedback ainda">
            Quando um professor escrever sobre o seu desempenho ou o seu comportamento no
            treino, o retorno aparece aqui.
          </Empty>
        ) : (
          <div className="list">
            {lista.map((f) => (
              <div className="list-item" key={f.id} style={{ alignItems: 'flex-start' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row-tight" style={{ gap: 6 }}>
                    <Badge tom={TOM[f.tipo] ?? 'brand'}>{ROTULO[f.tipo] ?? f.tipo}</Badge>
                    {novos.has(f.id) && <Badge tom="warn">Novo</Badge>}
                  </div>
                  {/* sem `truncate`: o feedback é o conteúdo, não o rótulo —
                      cortá-lo em reticências esvaziaria o cartão inteiro */}
                  <div style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{f.mensagem}</div>
                  <div className="small dim" style={{ marginTop: 6 }}>
                    {f.autor?.nome || 'Professor'}
                    {f.academia?.nome ? ` · ${f.academia.nome}` : ''} · {dataHora(f.created_at)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  )
}
