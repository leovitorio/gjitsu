import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Copy, MessageCircle } from 'lucide-react'
import { useToast } from '../lib/toast'
import { dataHora, linkWhatsapp, moeda, primeiroNome } from '../lib/format'
import { nomeCobranca, verificarPix } from '../lib/assinatura'
import { Button, Modal } from './ui'

/*
 * O Pix na tela: QR Code, copia e cola e a confirmação, que chega sozinha.
 *
 * Enquanto está aberto perguntamos se já caiu; o aviso do Mercado Pago faz o
 * mesmo por fora, então fechar não perde nada. Com `enviarPara` ({ nome,
 * telefone }) quem está vendo é o ADM que cobra, e aparece o botão do WhatsApp.
 */
const PERGUNTAR_A_CADA = 5000

function textoWhatsapp(pix, nome) {
  return [
    `Olá${nome ? `, ${primeiroNome(nome)}` : ''}! Segue o Pix do GJITSU: ${pix.descricao ?? nomeCobranca(pix)}, ${moeda(pix.valor)}.`,
    pix.expira_em && `Vale até ${dataHora(pix.expira_em)}.`,
    'No app do banco, escolha Pix copia e cola e use este código:',
    '',
    pix.copia_cola,
  ].filter((l) => l != null).join('\n')
}

export default function PixModal({ pix, onClose, aoPagar, enviarPara, children }) {
  const { sucesso, erro: toastErro } = useToast()
  const [pago, setPago] = useState(null) // id da cobrança que caiu
  const confirmado = Boolean(pix) && pago === pix.id

  const avisar = useRef(aoPagar)
  useEffect(() => { avisar.current = aoPagar }, [aoPagar])

  const esperando = pix && !confirmado ? pix.id : null
  useEffect(() => {
    if (!esperando) return undefined
    let vivo = true
    let t
    const perguntar = async () => {
      // em segundo plano (no app do banco) não gasta rede; na volta, pergunta
      const r = document.hidden ? null : await verificarPix(esperando).catch(() => null)
      if (!vivo) return
      if (r?.status === 'PAGO') {
        setPago(esperando)
        avisar.current?.(r.valida_ate)
        return
      }
      t = setTimeout(perguntar, PERGUNTAR_A_CADA)
    }
    const voltou = () => {
      if (document.hidden) return
      clearTimeout(t)
      t = setTimeout(perguntar, 300)
    }
    t = setTimeout(perguntar, PERGUNTAR_A_CADA)
    document.addEventListener('visibilitychange', voltou)
    return () => {
      vivo = false
      clearTimeout(t)
      document.removeEventListener('visibilitychange', voltou)
    }
  }, [esperando])

  async function copiar() {
    try {
      await navigator.clipboard.writeText(pix.copia_cola)
      sucesso('Código Pix copiado.')
    } catch {
      toastErro('Não consegui copiar — selecione o código e copie.')
    }
  }

  // sem telefone, o WhatsApp abre perguntando para quem enviar
  const texto = pix && enviarPara ? textoWhatsapp(pix, enviarPara.nome) : null
  const whats = texto && (linkWhatsapp(enviarPara.telefone, texto) ?? `https://wa.me/?text=${encodeURIComponent(texto)}`)

  return (
    <Modal
      open={Boolean(pix)}
      onClose={onClose}
      title={confirmado ? 'Pagamento confirmado' : enviarPara ? 'Pix gerado' : 'Pague com Pix'}
      subtitle={pix && [enviarPara?.nome, nomeCobranca(pix), moeda(pix.valor)].filter(Boolean).join(' · ')}
      largura={440}
      footer={
        <>
          <Button variant={confirmado ? 'primary' : 'ghost'} onClick={onClose}>Fechar</Button>
          {!confirmado && <Button variant={whats ? 'default' : 'primary'} icon={Copy} onClick={copiar}>Copiar código</Button>}
          {!confirmado && whats && (
            <a className="btn btn-primary" href={whats} target="_blank" rel="noreferrer"><MessageCircle size={16} /> WhatsApp</a>
          )}
        </>
      }
    >
      {pix && (
        <div className="modal-body col" style={{ gap: 14, alignItems: 'center', textAlign: 'center' }}>
          {confirmado ? (
            <>
              <CheckCircle2 size={56} style={{ color: 'var(--ok, #1f9d55)' }} />
              <div role="status">{children ?? <p>{enviarPara ? 'O pagamento caiu.' : 'Recebemos o seu pagamento. Obrigado!'}</p>}</div>
            </>
          ) : (
            <>
              {pix.qr_base64 && (
                <img
                  src={`data:image/png;base64,${pix.qr_base64}`}
                  alt="QR Code do Pix"
                  style={{ width: 'min(240px, 100%)', background: '#fff', padding: 10, borderRadius: 12 }}
                />
              )}
              <p className="small">
                {enviarPara
                  ? <>Mostre o QR Code a quem vai pagar ou envie o código <b>Pix copia e cola</b>.</>
                  : <>No app do seu banco, escolha <b>Pix</b> e leia o QR Code, ou use o <b>Pix copia e cola</b>.</>}
              </p>
              <textarea
                className="input small" readOnly rows={3} value={pix.copia_cola} aria-label="Código Pix copia e cola"
                onFocus={(e) => e.target.select()} style={{ width: '100%', flexShrink: 0, resize: 'none', wordBreak: 'break-all' }}
              />
              <p className="small dim" role="status">
                {enviarPara ? 'Pode fechar: você é avisado quando o pagamento cair.' : 'Aguardando o pagamento… A confirmação aparece aqui sozinha.'}
                {pix.expira_em && <><br />Este Pix vale até {dataHora(pix.expira_em)}.</>}
              </p>
            </>
          )}
        </div>
      )}
    </Modal>
  )
}
