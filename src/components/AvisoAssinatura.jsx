import { CreditCard } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useAcademia } from '../lib/academia'
import { diasParaVencer } from '../lib/assinatura'
import { Alert } from './ui'

const AVISAR_COM = 7 // dias

/** Faixa no alto das telas, só para o dono da assinatura: vencendo ou vencida. */
export default function AvisoAssinatura() {
  const { cotaAcademias: c } = useAcademia()
  const { pathname } = useLocation()
  const dias = c?.assinante && ['ATIVA', 'TESTE'].includes(c.status) ? diasParaVencer(c.valida_ate) : null
  if (dias == null || dias > AVISAR_COM || pathname === '/assinatura') return null

  const quando = dias < 0 ? 'está vencida' : dias === 0 ? 'vence hoje' : dias === 1 ? 'vence amanhã' : `vence em ${dias} dias`
  return (
    <div className="page" style={{ paddingBottom: 0, minHeight: 0, flex: 'none' }}>
      <Alert tom={dias < 0 ? 'error' : 'warn'} icon={CreditCard}>
        Sua assinatura do GJITSU <b>{quando}</b>. <Link to="/assinatura"><b>Pagar com Pix</b></Link>
      </Alert>
    </div>
  )
}
