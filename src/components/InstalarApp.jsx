import { useEffect, useState } from 'react'
import { Download, Plus, Share, Smartphone, X } from 'lucide-react'
import { ehIOS, useInstalar } from '../lib/instalar'
import { Modal } from './ui'

/*
 * Botão suspenso "Instalar o app" — só para quem ainda não instalou.
 *
 *  - Chrome, Edge e Samsung Internet (Android e computador) avisam, pelo
 *    evento `beforeinstallprompt`, que o app pode ser instalado — e não avisam
 *    quando ele já está. O botão abre o pedido nativo de instalação.
 *  - O iPhone não tem esse evento nem instalação por botão: ali o botão abre
 *    o passo a passo do Safari (Compartilhar → Adicionar à Tela de Início).
 *
 * Aberto como app (pelo ícone da tela de início), nada aparece. Quem fecha o
 * botão não o vê de novo por 14 dias — mas o menu lateral continua com
 * "Instalar o app" (src/lib/instalar.js guarda o estado dos dois). O passo a
 * passo do iPhone mora aqui, e abre tanto pelo botão quanto pelo menu.
 */

const CHAVE = 'gjiu.instalar.dispensado'
const PAUSA = 14 * 24 * 60 * 60 * 1000

function dispensadoRecente() {
  try {
    const t = Number(localStorage.getItem(CHAVE))
    return Boolean(t) && Date.now() - t < PAUSA
  } catch {
    return false
  }
}

export default function InstalarApp() {
  const { disponivel, ajuda, instalar, fecharAjuda } = useInstalar()
  const [dispensado, setDispensado] = useState(dispensadoRecente)
  // o iPhone não avisa nada: o botão aparece depois de um instante, para não
  // disputar a atenção com a tela abrindo
  const [pronto, setPronto] = useState(() => !ehIOS())

  useEffect(() => {
    if (pronto) return undefined
    const espera = setTimeout(() => setPronto(true), 1500)
    return () => clearTimeout(espera)
  }, [pronto])

  function dispensar() {
    try {
      localStorage.setItem(CHAVE, String(Date.now()))
    } catch {
      // sem armazenamento, o botão some só nesta visita
    }
    setDispensado(true)
  }

  async function aoClicar() {
    // recusou o pedido do navegador: o botão descansa pelos 14 dias
    if ((await instalar()) === 'dismissed') dispensar()
  }

  return (
    <>
      {disponivel && pronto && !dispensado && (
        <div className="instalar" role="region" aria-label="Instalar o aplicativo">
          <button type="button" className="instalar-btn" onClick={aoClicar}>
            <Download size={17} /> Instalar o app
          </button>
          <button type="button" className="instalar-fechar" onClick={dispensar} aria-label="Agora não" title="Agora não">
            <X size={14} />
          </button>
        </div>
      )}

      <Modal
        open={ajuda}
        onClose={fecharAjuda}
        title="Instalar no iPhone"
        subtitle="Três toques e o GJITSU fica na Tela de Início, como um app."
        largura={440}
      >
        <div className="modal-body">
          <ol className="instalar-passos">
            <li>
              <span className="instalar-n">1</span>
              <span>Toque em <b>Compartilhar</b> <Share size={15} className="instalar-ico" /> na barra do Safari.</span>
            </li>
            <li>
              <span className="instalar-n">2</span>
              <span>Role e escolha <b>Adicionar à Tela de Início</b> <Plus size={15} className="instalar-ico" />.</span>
            </li>
            <li>
              <span className="instalar-n">3</span>
              <span>Toque em <b>Adicionar</b>. O GJITSU passa a abrir em tela cheia, com ícone próprio.</span>
            </li>
          </ol>
          <p className="small dim">
            <Smartphone size={13} className="instalar-ico" /> No iPad, o Compartilhar fica no alto da tela. Não achou a
            opção? Abra o site no Safari.
          </p>
        </div>
      </Modal>
    </>
  )
}
