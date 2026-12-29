import { useEffect, useRef, useState } from 'react'
import { Camera, Images } from 'lucide-react'
import { useToast } from '../lib/toast'
import { Button, Modal } from './ui'

/*
 * De onde vem a foto: câmera ou galeria.
 *
 * No celular, "Tirar foto" é um <input capture> — abre a câmera nativa, com a
 * qualidade e os controles do aparelho. No computador o `capture` é ignorado
 * (abriria o seletor de arquivos de novo), então a câmera é a webcam, num
 * modal com prévia ao vivo. Sem câmera nenhuma, o botão vai direto para a
 * galeria: escolher entre uma opção só seria um clique a mais.
 *
 * Quem chama recebe File[] já validado; o enquadramento (AjustarFoto) segue
 * com ele.
 */

// limite do arquivo ESCOLHIDO. O que sobe para o bucket é o recorte do
// AjustarFoto — JPEG de 512px, poucas centenas de KB —, então uma foto de
// celular grande pode ser escolhida sem estourar o limite de 2 MB do bucket.
export const FOTO_LIMITE_MB = 15
export const FOTO_TIPOS = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

/** Devolve a mensagem de recusa, ou null se o arquivo serve. */
export function validarFoto(arquivo) {
  if (!FOTO_TIPOS.includes(arquivo.type)) {
    return 'Formato não aceito. Use JPG, PNG, WebP ou GIF.'
  }
  if (arquivo.size > FOTO_LIMITE_MB * 1024 * 1024) {
    return `A imagem tem ${(arquivo.size / 1048576).toFixed(1)} MB. O limite é ${FOTO_LIMITE_MB} MB.`
  }
  return null
}

// dedo como ponteiro principal: celular ou tablet, onde o `capture` funciona
const toque = () => Boolean(window.matchMedia?.('(pointer: coarse)').matches)

/**
 * `camera`: 'user' (frontal, foto de rosto) ou 'environment' (traseira, produto).
 * `multiplo`: a galeria aceita várias de uma vez (a câmera é sempre uma).
 *
 * Devolve `abrir` — para o onClick do botão — e `elemento`, que precisa estar
 * na árvore (os inputs escondidos e os modais).
 */
export function useEscolherFoto({ camera = 'environment', multiplo = false, onArquivos }) {
  const { erro: toastErro } = useToast()
  const galeriaRef = useRef(null)
  const cameraRef = useRef(null)
  const [escolhendo, setEscolhendo] = useState(false)
  const [webcam, setWebcam] = useState(false)
  // celular sempre tem câmera; no computador, pergunta ao navegador
  const [temCamera, setTemCamera] = useState(toque)

  useEffect(() => {
    if (toque()) return
    navigator.mediaDevices
      ?.enumerateDevices?.()
      .then((ds) => setTemCamera(ds.some((d) => d.kind === 'videoinput')))
      .catch(() => {})
  }, [])

  function entregar(lista) {
    const validos = []
    for (const a of lista) {
      const recusa = validarFoto(a)
      if (recusa) toastErro(lista.length > 1 ? `${a.name}: ${recusa}` : recusa)
      else validos.push(a)
    }
    if (validos.length) onArquivos(validos)
  }

  function aoEscolher(e) {
    const lista = Array.from(e.target.files ?? [])
    e.target.value = '' // permite reescolher o mesmo arquivo
    if (lista.length) entregar(lista)
  }

  // o click() tem de sair direto do clique da pessoa: o navegador só abre o
  // seletor de arquivos em resposta a um gesto
  function abrir() {
    if (temCamera) setEscolhendo(true)
    else galeriaRef.current?.click()
  }

  function tirarFoto() {
    setEscolhendo(false)
    if (toque()) cameraRef.current?.click()
    else setWebcam(true)
  }

  function escolherGaleria() {
    setEscolhendo(false)
    galeriaRef.current?.click()
  }

  const elemento = (
    <>
      <input ref={galeriaRef} type="file" accept={FOTO_TIPOS.join(',')} multiple={multiplo} hidden onChange={aoEscolher} />
      <input ref={cameraRef} type="file" accept="image/*" capture={camera} hidden onChange={aoEscolher} />

      <Modal open={escolhendo} onClose={() => setEscolhendo(false)} title="Adicionar foto" largura={380}>
        <div className="modal-body col" style={{ gap: 10 }}>
          <Button block size="lg" icon={Camera} onClick={tirarFoto}>
            Tirar foto
          </Button>
          <Button block size="lg" icon={Images} onClick={escolherGaleria}>
            {multiplo ? 'Escolher da galeria (uma ou várias)' : 'Escolher da galeria'}
          </Button>
        </div>
      </Modal>

      <Webcam
        aberto={webcam}
        camera={camera}
        onFechar={() => setWebcam(false)}
        onFoto={(arquivo) => {
          setWebcam(false)
          entregar([arquivo])
        }}
      />
    </>
  )

  return { abrir, elemento }
}

/** A webcam do computador, com prévia ao vivo e um botão de capturar. */
function Webcam({ aberto, camera, onFechar, onFoto }) {
  const videoRef = useRef(null)
  const [erro, setErro] = useState(null)
  const [pronto, setPronto] = useState(false)
  // a frontal aparece espelhada, como num espelho — e sai do mesmo jeito:
  // o que se vê é o que vai para o enquadramento
  const espelhar = camera === 'user'

  useEffect(() => {
    if (!aberto) return
    let stream = null
    let cancelado = false
    setErro(null)
    setPronto(false)

    if (!navigator.mediaDevices?.getUserMedia) {
      setErro('Este navegador não dá acesso à câmera. Escolha uma foto da galeria.')
      return
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: camera, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false })
      .then((s) => {
        // fechou antes de a câmera responder: desliga na hora
        if (cancelado) return s.getTracks().forEach((t) => t.stop())
        stream = s
        if (videoRef.current) videoRef.current.srcObject = s
      })
      .catch((e) =>
        setErro(
          e?.name === 'NotAllowedError'
            ? 'O navegador bloqueou a câmera. Libere o acesso no cadeado ao lado do endereço e tente de novo.'
            : 'Não foi possível abrir a câmera deste aparelho.',
        ),
      )

    // a luz da câmera apaga assim que o modal fecha
    return () => {
      cancelado = true
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [aberto, camera])

  function capturar() {
    const v = videoRef.current
    if (!v?.videoWidth) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    const ctx = c.getContext('2d')
    if (espelhar) {
      ctx.translate(c.width, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(v, 0, 0)
    c.toBlob((b) => b && onFoto(new File([b], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' })), 'image/jpeg', 0.92)
  }

  return (
    <Modal
      open={aberto}
      onClose={onFechar}
      title="Tirar foto"
      largura={560}
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>Cancelar</Button>
          <Button variant="primary" icon={Camera} disabled={!pronto} onClick={capturar}>
            Capturar
          </Button>
        </>
      }
    >
      <div className="modal-body">
        {erro ? (
          <p className="small muted">{erro}</p>
        ) : (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={() => setPronto(true)}
            style={{
              display: 'block',
              width: '100%',
              maxHeight: '60vh',
              objectFit: 'contain',
              background: '#000',
              borderRadius: 'var(--r)',
              transform: espelhar ? 'scaleX(-1)' : undefined,
            }}
          />
        )}
      </div>
    </Modal>
  )
}
