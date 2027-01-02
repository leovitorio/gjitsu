import { CreditCard, Lock } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useAcademia } from '../lib/academia'
import { AVISAR_DONO, diasParaVencer, ultimoDia } from '../lib/assinatura'
import { data as fmtData, hojeISO } from '../lib/format'
import { Alert } from './ui'

/**
 * Faixa no alto das telas. Para o dono da assinatura: vencendo, vencida ou
 * bloqueada. Para o resto da equipe, só quando a academia está bloqueada — é o
 * que explica por que nada grava. Quem decide o bloqueio é o banco.
 */
export default function AvisoAssinatura() {
  const { academia, cotaAcademias: c } = useAcademia()
  const { pathname } = useLocation()
  if (pathname === '/assinatura') return null

  const ativa = ['ATIVA', 'TESTE'].includes(c?.status)
  const dias = c?.assinante && ativa ? diasParaVencer(c.valida_ate) : null
  const pagar = <Link to="/assinatura"><b>{ativa ? 'Pagar com Pix' : 'Ver minha assinatura'}</b></Link>
  let tom = 'error'
  let texto = null

  if (c?.bloqueada) {
    texto = <>Sua academia está <b>só para consulta</b>: a assinatura do GJITSU {ativa ? 'não foi paga' : 'não está ativa'}. {pagar}</>
  } else if (academia?.soConsulta) {
    texto = <>Esta academia está <b>só para consulta</b>: a assinatura do GJITSU não está em dia. Fale com o Mestre ADM.</>
  } else if (dias != null && dias < 0) {
    const limite = ultimoDia(c.bloqueia_em)
    texto = (
      <>
        Sua assinatura do GJITSU <b>venceu em {fmtData(c.valida_ate)}</b>.
        {limite && <> Pague {limite === hojeISO() ? <b>hoje</b> : <>até <b>{fmtData(limite)}</b></>} para o acesso não ser bloqueado.</>} {pagar}
      </>
    )
  } else if (dias != null && dias <= AVISAR_DONO) {
    tom = 'warn'
    texto = <>Sua assinatura do GJITSU <b>{dias === 0 ? 'vence hoje' : dias === 1 ? 'vence amanhã' : `vence em ${dias} dias`}</b>. {pagar}</>
  }
  if (!texto) return null

  return (
    <div className="page" style={{ paddingBottom: 0, minHeight: 0, flex: 'none' }}>
      <Alert tom={tom} icon={c?.bloqueada || academia?.soConsulta ? Lock : CreditCard}>{texto}</Alert>
    </div>
  )
}
