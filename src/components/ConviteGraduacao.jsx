import { useCallback, useState } from 'react'
import { Check, X } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useToast } from '../lib/toast'
import { data as fmtData, primeiroNome } from '../lib/format'
import { Badge, Button, Card, CardHead } from './ui'

/*
 * "Você vai à graduação?" — no Painel de quem é da academia, para a própria
 * pessoa e os dependentes dela. Não diz quem está na lista: a faixa é surpresa.
 */
export default function ConviteGraduacao() {
  const { erro: toastErro } = useToast()
  const [convites, setConvites] = useState([])
  const [salvando, setSalvando] = useState(null)

  const buscar = useCallback(async (vale) => {
    const { data, error } = await supabase.rpc('meus_convites_graduacao')
    if (vale({ error })) setConvites(data ?? [])
  }, [])
  const carregar = useCarga(buscar, ['graduacao_listas', 'graduacao_presencas', 'academia_membros'])

  async function responder(c, vai) {
    setSalvando(`${c.lista_id}${c.user_id}`)
    const { error } = await supabase.rpc('responder_graduacao', { p_lista: c.lista_id, p_user: c.user_id, p_vai: vai })
    if (error) toastErro(traduzErro(error))
    await carregar()
    setSalvando(null)
  }

  const listas = [...new Map(convites.map((c) => [c.lista_id, c])).values()]
  return listas.map((l) => (
    <Card key={l.lista_id}>
      <CardHead title={l.titulo} subtitle={[fmtData(l.data), l.local, l.academia].filter(Boolean).join(' · ')} />
      <div className="card-body col" style={{ gap: 12 }}>
        {convites.filter((c) => c.lista_id === l.lista_id).map((c) => {
          const ocupado = salvando === `${c.lista_id}${c.user_id}`
          return (
            <div key={c.user_id} className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
              <div className="row-tight" style={{ gap: 8, minWidth: 0 }}>
                <b>{c.proprio ? 'Você vai participar?' : `${primeiroNome(c.nome)} vai participar?`}</b>
                {c.vai != null && <Badge tom={c.vai ? 'ok' : undefined}>{c.vai ? 'Confirmado' : 'Não vai'}</Badge>}
              </div>
              <div className="row-tight" style={{ gap: 8 }}>
                {c.vai !== true && <Button size="sm" variant="primary" icon={Check} disabled={ocupado} onClick={() => responder(c, true)}>Vou participar</Button>}
                {c.vai !== false && <Button size="sm" icon={X} disabled={ocupado} onClick={() => responder(c, false)}>Não vou</Button>}
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  ))
}
