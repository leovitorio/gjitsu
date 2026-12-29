import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Crosshair, Minus, Plus, RotateCw } from 'lucide-react'
import { Alert, Button, Modal } from './ui'

/*
 * Enquadrar a foto antes de salvar.
 *
 * A pessoa arrasta a imagem (mouse ou dedo), aproxima (controle, botões, roda
 * do mouse, pinça no celular), gira e centraliza. Na foto de perfil, o círculo
 * mostra o que o avatar exibe; na foto de produto (`formato="quadrado"`) o
 * quadro inteiro é a foto. O que sai é sempre um JPEG quadrado de 512px,
 * desenhado num canvas com a mesma geometria da tela — o que se vê é o que se
 * salva.
 *
 * A imagem nunca deixa buraco na área: o deslocamento é limitado para que ela
 * sempre cubra o quadro inteiro, em qualquer zoom e giro.
 */

const SAIDA = 512 // lado da foto gravada (px)
const ZOOM_MAX = 4

export default function AjustarFoto({
  arquivo,
  titulo = 'Ajustar foto',
  // 'circulo' (avatar) ou 'quadrado' (produto, anúncio)
  formato = 'circulo',
  salvando = false,
  onCancelar,
  onConfirmar,
}) {
  // lado da área de corte: cabe no celular mais estreito, com a moldura do modal
  const [lado] = useState(() => Math.max(200, Math.min(300, window.innerWidth - 72)))
  const [img, setImg] = useState(null)
  const [zoom, setZoom] = useState(1)
  const [giro, setGiro] = useState(0)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [erro, setErro] = useState(null)

  const areaRef = useRef(null)
  const ponteiros = useRef(new Map())
  const pinca = useRef(null)

  useEffect(() => {
    if (!arquivo) {
      setImg(null)
      return
    }
    const url = URL.createObjectURL(arquivo)
    const el = new Image()
    el.onload = () => {
      setImg({ el, url, w: el.naturalWidth, h: el.naturalHeight })
      setZoom(1)
      setGiro(0)
      setPos({ x: 0, y: 0 })
      setErro(null)
    }
    el.onerror = () => setErro('Não foi possível abrir esta imagem. Tente outra foto.')
    el.src = url
    return () => URL.revokeObjectURL(url)
  }, [arquivo])

  /** Escala que faz a imagem (já girada) cobrir o quadro, vezes o zoom. */
  const escalaPara = useCallback(
    (z, g) => {
      if (!img) return 1
      const deitada = g % 180 !== 0
      const w = deitada ? img.h : img.w
      const h = deitada ? img.w : img.h
      return (lado / Math.min(w, h)) * z
    },
    [img, lado],
  )

  /** Prende o deslocamento para a imagem nunca descobrir o quadro. */
  const limitar = useCallback(
    (p, z, g) => {
      if (!img) return p
      const deitada = g % 180 !== 0
      const w = deitada ? img.h : img.w
      const h = deitada ? img.w : img.h
      const s = escalaPara(z, g)
      const mx = Math.max(0, (w * s - lado) / 2)
      const my = Math.max(0, (h * s - lado) / 2)
      return { x: Math.min(mx, Math.max(-mx, p.x)), y: Math.min(my, Math.max(-my, p.y)) }
    },
    [img, lado, escalaPara],
  )

  const mudarZoom = useCallback(
    (z) => {
      const nz = Math.min(ZOOM_MAX, Math.max(1, z))
      setZoom(nz)
      setPos((p) => limitar(p, nz, giro))
    },
    [limitar, giro],
  )

  function girar() {
    const g = (giro + 90) % 360
    setGiro(g)
    setPos((p) => limitar(p, zoom, g))
  }

  // roda do mouse: o React registra `wheel` como passivo, e aí o
  // preventDefault não segura a rolagem do modal — daí o ouvinte manual
  const zoomRef = useRef(zoom)
  const mudarZoomRef = useRef(mudarZoom)
  useEffect(() => {
    zoomRef.current = zoom
    mudarZoomRef.current = mudarZoom
  })
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const roda = (e) => {
      e.preventDefault()
      mudarZoomRef.current(zoomRef.current * (e.deltaY < 0 ? 1.08 : 1 / 1.08))
    }
    el.addEventListener('wheel', roda, { passive: false })
    return () => el.removeEventListener('wheel', roda)
  }, [img])

  function aoApertar(e) {
    // captura: o arrasto continua mesmo se o dedo sair do quadro. Um ponteiro
    // que o navegador não reconhece lança erro — e o gesto segue sem captura
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* segue */ }
    ponteiros.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (ponteiros.current.size === 2) {
      const [a, b] = [...ponteiros.current.values()]
      pinca.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom }
    }
  }

  function aoMover(e) {
    const antes = ponteiros.current.get(e.pointerId)
    if (!antes) return
    const agora = { x: e.clientX, y: e.clientY }
    ponteiros.current.set(e.pointerId, agora)

    // dois dedos: pinça é zoom, não arrasto
    if (ponteiros.current.size >= 2 && pinca.current) {
      const [a, b] = [...ponteiros.current.values()]
      mudarZoom(pinca.current.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / pinca.current.dist))
      return
    }
    setPos((p) => limitar({ x: p.x + agora.x - antes.x, y: p.y + agora.y - antes.y }, zoom, giro))
  }

  function aoSoltar(e) {
    ponteiros.current.delete(e.pointerId)
    if (ponteiros.current.size < 2) pinca.current = null
  }

  // teclado: setas movem, + e - aproximam
  function tecla(e) {
    const passo = e.shiftKey ? 30 : 8
    const mover = { ArrowLeft: [passo, 0], ArrowRight: [-passo, 0], ArrowUp: [0, passo], ArrowDown: [0, -passo] }[e.key]
    if (mover) {
      e.preventDefault()
      setPos((p) => limitar({ x: p.x + mover[0], y: p.y + mover[1] }, zoom, giro))
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      mudarZoom(zoom + 0.1)
    } else if (e.key === '-') {
      e.preventDefault()
      mudarZoom(zoom - 0.1)
    }
  }

  /** Desenha no canvas exatamente o que está no quadro e devolve o arquivo. */
  async function confirmar() {
    if (!img) return
    const k = SAIDA / lado
    const cv = document.createElement('canvas')
    cv.width = SAIDA
    cv.height = SAIDA
    const ctx = cv.getContext('2d')

    // PNG transparente viraria fundo preto no JPEG
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, SAIDA, SAIDA)
    ctx.imageSmoothingQuality = 'high'

    // a mesma sequência do transform da tela: centro + deslocamento, giro, escala
    ctx.translate(SAIDA / 2 + pos.x * k, SAIDA / 2 + pos.y * k)
    ctx.rotate((giro * Math.PI) / 180)
    const s = escalaPara(zoom, giro) * k
    ctx.scale(s, s)
    ctx.drawImage(img.el, -img.w / 2, -img.h / 2)

    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.9))
    if (!blob) return setErro('Não foi possível gerar a foto. Tente de novo.')
    onConfirmar(new File([blob], 'foto.jpg', { type: 'image/jpeg' }))
  }

  const escala = escalaPara(zoom, giro)

  return (
    <Modal
      open={Boolean(arquivo)}
      onClose={salvando ? undefined : onCancelar}
      title={titulo}
      subtitle="Arraste para posicionar e use o zoom para enquadrar."
      largura={440}
      footer={
        <>
          <Button variant="ghost" onClick={onCancelar} disabled={salvando}>
            Cancelar
          </Button>
          <Button variant="primary" icon={Check} loading={salvando} disabled={!img || Boolean(erro)} onClick={confirmar}>
            Salvar foto
          </Button>
        </>
      }
    >
      <div className="modal-body aj-corpo">
        {erro ? (
          <Alert tom="error">{erro}</Alert>
        ) : (
          <>
            <div
              ref={areaRef}
              className="aj-area"
              style={{ width: lado, height: lado }}
              tabIndex={0}
              role="application"
              aria-label="Área de ajuste da foto. Arraste para mover; setas do teclado movem e + ou - aproximam."
              onPointerDown={aoApertar}
              onPointerMove={aoMover}
              onPointerUp={aoSoltar}
              onPointerCancel={aoSoltar}
              onKeyDown={tecla}
            >
              {img ? (
                <img
                  src={img.url}
                  alt=""
                  draggable={false}
                  className="aj-img"
                  style={{
                    width: img.w,
                    height: img.h,
                    transform: `translate(-50%, -50%) translate(${pos.x}px, ${pos.y}px) rotate(${giro}deg) scale(${escala})`,
                  }}
                />
              ) : (
                <span className="spinner" />
              )}
              <span className={`aj-guia${formato === 'quadrado' ? ' aj-guia-quadrada' : ''}`} aria-hidden="true" />
            </div>

            <div className="aj-zoom">
              <button type="button" className="icon-btn" onClick={() => mudarZoom(zoom - 0.25)} aria-label="Diminuir zoom">
                <Minus size={16} />
              </button>
              <input
                type="range"
                min={1}
                max={ZOOM_MAX}
                step={0.01}
                value={zoom}
                onChange={(e) => mudarZoom(Number(e.target.value))}
                aria-label="Zoom"
              />
              <button type="button" className="icon-btn" onClick={() => mudarZoom(zoom + 0.25)} aria-label="Aumentar zoom">
                <Plus size={16} />
              </button>
            </div>

            <div className="row-tight" style={{ justifyContent: 'center' }}>
              <Button size="sm" variant="ghost" icon={Crosshair} onClick={() => setPos({ x: 0, y: 0 })}>
                Centralizar
              </Button>
              <Button size="sm" variant="ghost" icon={RotateCw} onClick={girar}>
                Girar
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
