import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, X } from 'lucide-react'
import { ouvirAmpliarFoto } from '../lib/ampliarFoto'
import { urlFoto } from '../lib/fotos'

/** O modal da foto ampliada. Montado uma vez, em main.jsx. */
export default function FotoAmpliada() {
  const [foto, setFoto] = useState(null)
  const [src, setSrc] = useState(null)
  const [falhou, setFalhou] = useState(false)
  const fecharRef = useRef(null)

  useEffect(() => ouvirAmpliarFoto(setFoto), [])

  useEffect(() => {
    if (!foto) return undefined
    let vivo = true
    setSrc(null)
    setFalhou(false)
    // assina de novo se o link da tela já venceu (vale uma hora)
    urlFoto(foto.url).then((u) => {
      if (!vivo) return
      if (u) setSrc(u)
      else setFalhou(true)
    })

    const focoAntes = document.activeElement
    const rolagemAntes = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    fecharRef.current?.focus()

    // na captura: o Escape fecha só a foto, e não o modal que está atrás dela
    const aoTeclar = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setFoto(null)
    }
    window.addEventListener('keydown', aoTeclar, true)

    return () => {
      vivo = false
      window.removeEventListener('keydown', aoTeclar, true)
      document.body.style.overflow = rolagemAntes
      focoAntes?.focus?.({ preventScroll: true })
    }
  }, [foto])

  if (!foto) return null

  const fechar = () => setFoto(null)

  return createPortal(
    <div
      className="foto-ampliada"
      role="dialog"
      aria-modal="true"
      aria-label={foto.nome ? `Foto de ${foto.nome}` : 'Foto'}
      // um dropdown aberto atrás fecha com mousedown no documento: não chega lá
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.target === e.currentTarget && fechar()}
    >
      <div className="foto-ampliada-caixa">
        <div className="foto-ampliada-topo">
          <strong className="truncate">{foto.nome}</strong>
          <button ref={fecharRef} type="button" className="icon-btn" onClick={fechar} aria-label="Fechar">
            <X size={17} />
          </button>
        </div>

        <div className="foto-ampliada-quadro">
          {falhou ? (
            <span className="small muted">Não foi possível abrir a foto.</span>
          ) : src ? (
            <img src={src} alt={foto.nome ? `Foto de ${foto.nome}` : 'Foto'} onError={() => setFalhou(true)} />
          ) : (
            <span className="spinner" />
          )}
        </div>

        {foto.acao && (
          <button
            type="button"
            className="btn btn-block"
            onClick={() => {
              fechar()
              foto.acao.onClick()
            }}
          >
            <Camera size={16} /> {foto.acao.rotulo}
          </button>
        )}
      </div>
    </div>,
    document.body,
  )
}
