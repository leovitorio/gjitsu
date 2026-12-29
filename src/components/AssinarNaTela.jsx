import { useEffect, useRef, useState } from 'react'
import { Check, Eraser, Undo2 } from 'lucide-react'
import CorDaTinta, { TINTA_PADRAO } from './CorDaTinta'
import { Button, Modal } from './ui'

// tamanho do desenho, fixo: girar o celular muda a escala na tela, não o traço
const L = 1500
const A = 600
const ESPESSURA = 9

function riscar(x, pontos, cor) {
  x.strokeStyle = cor
  x.fillStyle = cor
  x.lineWidth = ESPESSURA
  x.lineCap = 'round'
  x.lineJoin = 'round'
  x.beginPath()
  if (pontos.length === 1) {
    // um toque só é o pingo do i
    x.arc(pontos[0][0], pontos[0][1], ESPESSURA * 0.7, 0, Math.PI * 2)
    x.fill()
    return
  }
  // passa pelo meio de cada par de pontos: a curva sai lisa, sem quinas
  x.moveTo(...pontos[0])
  for (let i = 1; i < pontos.length - 1; i++) {
    const [px, py] = pontos[i]
    const [qx, qy] = pontos[i + 1]
    x.quadraticCurveTo(px, py, (px + qx) / 2, (py + qy) / 2)
  }
  x.lineTo(...pontos[pontos.length - 1])
  x.stroke()
}

/** Assinar com o dedo, a caneta ou o mouse. Devolve a imagem, em preto, em `aoUsar(blob)`: quem pinta é a tela do certificado. */
export default function AssinarNaTela({ onClose, aoUsar, cor, aoMudarCor }) {
  const tela = useRef(null)
  const atual = useRef(null) // { id, pontos } do traço em andamento
  const tracos = useRef([])
  const [quantos, setQuantos] = useState(0)
  const [salvando, setSalvando] = useState(false)

  function redesenhar(tinta = cor) {
    const x = tela.current.getContext('2d')
    x.fillStyle = '#fff'
    x.fillRect(0, 0, L, A)
    for (const t of tracos.current) riscar(x, t, tinta)
    if (atual.current) riscar(x, atual.current.pontos, tinta)
  }
  useEffect(() => { redesenhar(cor) }, [cor]) // eslint-disable-line react-hooks/exhaustive-deps

  function ponto(e) {
    const r = tela.current.getBoundingClientRect()
    return [((e.clientX - r.left) / r.width) * L, ((e.clientY - r.top) / r.height) * A]
  }

  function comecar(e) {
    // um dedo por vez: a palma apoiada na tela não vira risco
    if (atual.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    e.preventDefault()
    tela.current.setPointerCapture(e.pointerId)
    atual.current = { id: e.pointerId, pontos: [ponto(e)] }
    redesenhar()
  }

  function mover(e) {
    if (atual.current?.id !== e.pointerId) return
    // o navegador junta vários pontos num evento só; todos fazem a curva melhor
    const juntos = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const p of juntos.length ? juntos : [e]) atual.current.pontos.push(ponto(p))
    redesenhar()
  }

  function terminar(e) {
    if (atual.current?.id !== e.pointerId) return
    tracos.current.push(atual.current.pontos)
    atual.current = null
    setQuantos(tracos.current.length)
    redesenhar()
  }

  function voltar(tudo) {
    tracos.current = tudo ? [] : tracos.current.slice(0, -1)
    setQuantos(tracos.current.length)
    redesenhar()
  }

  async function usar() {
    setSalvando(true)
    redesenhar(TINTA_PADRAO)
    const blob = await new Promise((ok) => tela.current.toBlob(ok, 'image/png'))
    await aoUsar(blob)
    setSalvando(false)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Assinar"
      subtitle="Com o dedo no celular ou com o mouse no computador"
      largura={720}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" icon={Check} loading={salvando} disabled={!quantos} onClick={usar}>Usar assinatura</Button>
        </>
      }
    >
      <div className="modal-body">
        {/* a largura segue a altura da tela: com o celular deitado, o quadro cabe inteiro */}
        <div style={{ position: 'relative', width: 'min(100%, 105vh)', margin: '0 auto' }}>
          <canvas
            ref={tela} width={L} height={A} aria-label="Espaço para assinar"
            onPointerDown={comecar} onPointerMove={mover} onPointerUp={terminar} onPointerCancel={terminar}
            style={{ width: '100%', aspectRatio: `${L} / ${A}`, display: 'block', background: '#fff', borderRadius: 10, touchAction: 'none', cursor: 'crosshair', userSelect: 'none', WebkitUserSelect: 'none' }}
          />
          <div style={{ position: 'absolute', left: '8%', right: '8%', bottom: '22%', borderBottom: '1px dashed #b9bcc4', pointerEvents: 'none' }} />
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Button size="sm" icon={Undo2} disabled={!quantos} onClick={() => voltar(false)}>Desfazer</Button>
          <Button size="sm" icon={Eraser} disabled={!quantos} onClick={() => voltar(true)}>Limpar</Button>
          <CorDaTinta value={cor} onChange={aoMudarCor} />
          <span className="small dim">No celular, deitado fica maior.</span>
        </div>
      </div>
    </Modal>
  )
}
