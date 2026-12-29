import { useState } from 'react'
import { BellOff, BellRing, Download, Send, Smartphone } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'
import { noNavegadorAndroid, useInstalar } from '../lib/instalar'
import { supabase } from '../lib/supabase'
import { ativarNotificacoes, desativarNotificacoes, useNotificacoes } from '../lib/notificacoes'
import { Alert, Button, Card, CardHead } from './ui'

/** Liga e desliga as notificações NESTE aparelho; some onde não há suporte. */
export default function NotificacoesCard() {
  const { profile, role } = useAuth()
  const { sucesso, erro } = useToast()
  const estado = useNotificacoes(profile?.id)
  const { disponivel: podeInstalar, instalar } = useInstalar()
  const [ocupado, setOcupado] = useState('')
  // pelo navegador, quem assina a notificação é o Chrome, com a logo dele; só o
  // app instalado assina como GJITSU. O site não tem como mudar isso
  const saiComoChrome = noNavegadorAndroid() && (estado === 'desligada' || estado === 'ligada')

  if (estado === 'indisponivel') return null

  const fazer = (qual, acao) => async () => {
    setOcupado(qual)
    try { await acao() } finally { setOcupado('') }
  }

  const ativar = fazer('ativar', async () => {
    const r = await ativarNotificacoes(profile.id)
    if (r.ok) sucesso('Notificações ativadas neste aparelho.')
    else if (!r.bloqueada) erro('Não deu para ativar as notificações. Tente de novo.')
  })
  const desativar = fazer('desativar', async () => {
    if (await desativarNotificacoes()) sucesso('Este aparelho não recebe mais notificações.')
    else erro('Não deu para desativar. Verifique a conexão e tente de novo.')
  })
  const testar = fazer('testar', async () => {
    const { data, error } = await supabase.rpc('testar_notificacao')
    if (error || !data) erro('Não deu para enviar o teste.')
    else sucesso('Teste enviado. Pode levar alguns segundos.')
  })

  return (
    <Card>
      <CardHead title="Notificações neste aparelho" subtitle="Avisos, mensalidade, graduação e pedidos, mesmo com o app fechado" />
      <div className="card-body">
        {saiComoChrome && (
          <div className="col" style={{ marginBottom: 14 }}>
            <Alert tom="info" icon={Smartphone}>
              Pelo navegador, a notificação sai com a logo dele. Para sair com a logo do GJITSU, instale o
              app e abra pelo ícone. Se o botão de ativar aparecer de novo lá, toque nele.
            </Alert>
            {podeInstalar && (
              <div className="row"><Button variant="primary" icon={Download} onClick={instalar}>Instalar o app</Button></div>
            )}
          </div>
        )}
        {estado === 'instalar' && (
          <div className="col">
            <Alert tom="info" icon={Smartphone}>
              No iPhone, as notificações só funcionam com o app na tela de início. Instale, abra o GJITSU
              pelo ícone e volte aqui para ativar.
            </Alert>
            <div className="row"><Button variant="primary" icon={Smartphone} onClick={instalar}>Como instalar</Button></div>
          </div>
        )}
        {estado === 'bloqueada' && (
          <Alert tom="warn" icon={BellOff}>
            As notificações do GJITSU estão bloqueadas neste aparelho. Libere nas configurações do navegador
            ou do app e abra esta tela de novo.
          </Alert>
        )}
        {estado === 'desligada' && (
          <Button variant="primary" icon={BellRing} loading={ocupado === 'ativar'} onClick={ativar}>Ativar notificações</Button>
        )}
        {estado === 'ligada' && (
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {role === 'ADM' && (
              <Button icon={Send} loading={ocupado === 'testar'} onClick={testar}>Enviar um teste</Button>
            )}
            <Button icon={BellOff} loading={ocupado === 'desativar'} onClick={desativar}>Desativar</Button>
          </div>
        )}
      </div>
    </Card>
  )
}
