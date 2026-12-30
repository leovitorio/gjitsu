import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, CreditCard, TriangleAlert } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { manter, useAoVivo } from '../lib/aoVivo'
import { competencia, moeda, numero } from '../lib/format'
import { Alert, Button } from './ui'

/*
 * O pop-up da mensalidade em atraso.
 *
 * Aparece ao abrir o aplicativo, para quem tem mês vencido em aberto — o seu
 * ou o de um dependente. Quem decide o que está vencido é o banco
 * (public.minhas_pendencias), pela MESMA regra que barra o check-in: a data do
 * vencimento, não o status gravado.
 *
 * TEM botão de fechar, e isto é deliberado — ao contrário do pop-up de avisos,
 * que trava a tela até a confirmação. Ali a academia precisa saber que a
 * pessoa leu; aqui não há nada para confirmar, e prender alguém numa tela por
 * causa de uma dívida seria punição, não aviso. Fechado, ele não volta na
 * mesma sessão: volta no próximo acesso, enquanto o mês continuar em aberto.
 *
 * A ASSINATURA da pendência entra na chave de dispensa. Se um mês novo vencer,
 * ou se um for pago, o conjunto muda e o aviso aparece de novo — em vez de
 * ficar calado porque já foi fechado uma vez.
 */

const CHAVE = 'gjiu.pendencias.vistas'

/** O que está em aberto agora, resumido numa linha só — é a chave de dispensa. */
const assinatura = (linhas) =>
  linhas
    .map((l) => `${l.aluno_id}:${l.academia_id}:${l.meses}:${l.desde}`)
    .sort()
    .join('|')

function jaFechou(assin) {
  try {
    return sessionStorage.getItem(CHAVE) === assin
  } catch {
    // aba anônima, armazenamento bloqueado: sem memória, o aviso reaparece.
    // Reaparecer demais é chato; sumir sem ter sido visto é pior.
    return false
  }
}

export default function PendenciasPopup() {
  const { profile } = useAuth()

  const [linhas, setLinhas] = useState([])
  const [fechado, setFechado] = useState(false)

  const buscar = useCallback(async () => {
    if (!profile?.id) return
    const { data: lista, error } = await supabase.rpc('minhas_pendencias')
    // banco ainda sem a função (schema não rodado): sem pop-up, sem erro na cara
    if (error) return
    setLinhas((l) => manter(l, lista ?? []))
  }, [profile?.id])

  useEffect(() => { buscar() }, [buscar])
  // pagou com o aviso na tela: ele some. Mas não abre por cima de quem já está
  // usando o app; para isso existe o sininho
  useAoVivo(() => { if (linhas.length) buscar() }, ['mensalidades'])

  // o fundo não rola por trás do pop-up
  const aberto = linhas.length > 0 && !fechado && !jaFechou(assinatura(linhas))
  useEffect(() => {
    if (!aberto) return
    const antes = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = antes }
  }, [aberto])

  if (!aberto) return null

  function fechar() {
    try {
      sessionStorage.setItem(CHAVE, assinatura(linhas))
    } catch {
      // sem armazenamento, fecha só nesta montagem — melhor que não fechar
    }
    setFechado(true)
  }

  // a trava do check-in é por academia: basta uma barrar para o aviso valer
  const barra = linhas.filter((l) => l.bloqueia)
  const total = linhas.reduce((s, l) => s + Number(l.total ?? 0), 0)
  const soMinhas = linhas.every((l) => l.sou_eu)

  return createPortal(
    <div className="av-backdrop" role="dialog" aria-modal="true" aria-labelledby="pend-titulo">
      <div className="av-pop">
        <div className="av-pop-head">
          <span className="av-pop-ico">
            <CreditCard size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <b id="pend-titulo">
              {linhas.length === 1 && linhas[0].meses === 1
                ? 'Mensalidade em atraso'
                : 'Mensalidades em atraso'}
            </b>
            <div className="small dim">
              {soMinhas ? 'Há mês vencido em aberto na sua conta.' : 'Há mês vencido em aberto na sua conta ou na de quem você acompanha.'}
            </div>
          </div>
        </div>

        <div className="av-pop-corpo">
          <div className="av-slide">
            <div className="col" style={{ gap: 10 }}>
              {linhas.map((l) => (
                <div key={`${l.aluno_id}-${l.academia_id}`} className="row-tight" style={{ gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="person-name truncate">
                      {l.sou_eu ? 'Você' : l.aluno_nome}
                    </div>
                    {/* sem `truncate`, ao contrário do nome acima: no celular
                        esta linha passa de 300px e o corte comia justamente
                        "2 meses desde ago/2026" — o que o pop-up existe para
                        dizer. O nome da academia pode virar reticências; a
                        dívida, não. Aqui ela quebra em duas linhas. */}
                    <div className="person-meta">
                      {l.academia_nome} · {numero(l.meses)} {l.meses === 1 ? 'mês' : 'meses'} desde {competencia(l.desde)}
                    </div>
                  </div>
                  <b className="small">{moeda(l.total)}</b>
                </div>
              ))}
            </div>

            {linhas.length > 1 && (
              <div className="av-slide-rodape small dim">
                <span>Total em aberto: <b>{moeda(total)}</b></span>
              </div>
            )}
          </div>

          {/* Só aparece onde a academia LIGOU a trava. Dizer que a presença
              está barrada onde ela não está seria assustar à toa — e, pior,
              ensinaria a pessoa a não acreditar no aviso. */}
          {barra.length > 0 && (
            <Alert tom="warn" icon={TriangleAlert}>
              Enquanto houver mês vencido, <b>o check-in não é liberado</b>
              {barra.length < linhas.length
                ? <> em {barra.map((l) => l.academia_nome).join(', ')}</>
                : null}
              : não dá para marcar presença nas aulas. Procure a recepção para regularizar.
            </Alert>
          )}
        </div>

        <div className="av-pop-foot">
          <Button variant="primary" icon={Check} block onClick={fechar}>
            Entendi
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
