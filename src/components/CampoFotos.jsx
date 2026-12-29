import { useRef, useState } from 'react'
import { ImagePlus, Star, X } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import AjustarFoto from './AjustarFoto'
import { useEscolherFoto } from './EscolherFoto'

/*
 * Fotos de um item — produto da loja, anúncio do marketplace — num bucket
 * público do Storage.
 *
 * Cada foto é enquadrada (AjustarFoto) e sobe na hora, para a prévia ser a
 * foto de verdade. Por isso o controle guarda duas listas: o que subiu nesta
 * edição (apagado se a pessoa cancelar) e o que já estava salvo e saiu
 * (apagado só quando o item é salvo — cancelar devolve a foto).
 */

function caminhoNoBucket(bucket, url) {
  const marca = `/${bucket}/`
  const i = String(url).indexOf(marca)
  return i === -1 ? null : String(url).slice(i + marca.length).split('?')[0]
}

/** Apaga do bucket as fotos de um item excluído. */
export async function apagarFotos(bucket, urls) {
  const caminhos = (urls ?? []).map((u) => caminhoNoBucket(bucket, u)).filter(Boolean)
  if (caminhos.length) await supabase.storage.from(bucket).remove(caminhos)
}

/**
 * Estado das fotos de um formulário.
 * `pasta` é a primeira parte do caminho — é por ela que a policy do bucket
 * decide quem pode escrever (a academia, na loja; a pessoa, no anúncio).
 */
export function useCampoFotos({ bucket, pasta, inicial = [] }) {
  const { erro: toastErro } = useToast()
  const [fotos, setFotos] = useState(inicial)
  const [enviando, setEnviando] = useState(false)
  const enviadas = useRef([])
  const removidas = useRef([])

  async function subir(arquivo) {
    setEnviando(true)
    const caminho = `${pasta}/${Date.now()}.jpg`
    const { error } = await supabase.storage
      .from(bucket)
      .upload(caminho, arquivo, { cacheControl: '3600', upsert: false, contentType: 'image/jpeg' })
    setEnviando(false)

    if (error) {
      const msg = String(error.message || '')
      toastErro(
        msg.includes('Bucket not found')
          ? `O bucket "${bucket}" não existe. Rode o schema.sql inteiro no Supabase.`
          : traduzErro(error),
      )
      return false
    }

    const url = supabase.storage.from(bucket).getPublicUrl(caminho).data?.publicUrl
    enviadas.current.push(caminho)
    setFotos((f) => [...f, url])
    return true
  }

  function tirar(url) {
    const c = caminhoNoBucket(bucket, url)
    if (c && enviadas.current.includes(c)) {
      supabase.storage.from(bucket).remove([c])
      enviadas.current = enviadas.current.filter((x) => x !== c)
    } else if (c) {
      removidas.current.push(c)
    }
    setFotos((f) => f.filter((u) => u !== url))
  }

  const capa = (url) => setFotos((f) => [url, ...f.filter((u) => u !== url)])

  /** Cancelou a edição: o que subiu agora não fica órfão no bucket. */
  function descartar() {
    if (enviadas.current.length) supabase.storage.from(bucket).remove(enviadas.current)
    enviadas.current = []
  }

  /** Salvou: as fotos tiradas saem do bucket de vez. */
  function confirmar() {
    if (removidas.current.length) supabase.storage.from(bucket).remove(removidas.current)
    enviadas.current = []
    removidas.current = []
  }

  return { fotos, enviando, subir, tirar, capa, descartar, confirmar }
}

export default function CampoFotos({ ctl, max = 4, rotulo, tituloAjuste = 'Enquadrar a foto' }) {
  const { info } = useToast()
  // escolhidas de uma vez na galeria: enquadradas uma a uma, na ordem
  const [fila, setFila] = useState([])
  const [total, setTotal] = useState(0)
  const ajustando = fila[0] ?? null
  const vagas = max - ctl.fotos.length

  // câmera traseira: é foto de produto
  const escolher = useEscolherFoto({
    multiplo: true,
    onArquivos: (lista) => {
      if (lista.length > vagas) {
        info(vagas === 1 ? 'Cabe só mais 1 foto: ficou a primeira.' : `Cabem só mais ${vagas} fotos: ficaram as ${vagas} primeiras.`)
      }
      const aceitas = lista.slice(0, vagas)
      setFila(aceitas)
      setTotal(aceitas.length)
    },
  })

  // cancelar pula só a foto da vez; as outras da fila seguem
  const proxima = () => setFila((f) => f.slice(1))

  async function aoAjustar(arquivo) {
    if (await ctl.subir(arquivo)) proxima()
  }

  return (
    <div className="col" style={{ gap: 8 }}>
      <span className="field-label">{rotulo ?? `Fotos (até ${max} — a primeira é a capa)`}</span>
      <div className="lj-fotos-form">
        {ctl.fotos.map((u, i) => (
          <div key={u} className="lj-foto-form">
            <img src={u} alt="" />
            {i === 0 ? (
              <span className="lj-capa">Capa</span>
            ) : (
              <button type="button" className="lj-foto-acao lj-foto-capa" onClick={() => ctl.capa(u)} title="Usar como capa" aria-label="Usar como capa">
                <Star size={13} />
              </button>
            )}
            <button type="button" className="lj-foto-acao" onClick={() => ctl.tirar(u)} title="Remover foto" aria-label="Remover foto">
              <X size={13} />
            </button>
          </div>
        ))}
        {ctl.fotos.length < max && (
          <button type="button" className="lj-foto-add" onClick={escolher.abrir} disabled={ctl.enviando}>
            {ctl.enviando ? <span className="spinner spinner-sm" /> : <ImagePlus size={20} />}
            <span className="small">Adicionar</span>
          </button>
        )}
      </div>
      {escolher.elemento}

      <AjustarFoto
        arquivo={ajustando}
        titulo={total > 1 ? `${tituloAjuste} (${total - fila.length + 1} de ${total})` : tituloAjuste}
        formato="quadrado"
        salvando={ctl.enviando}
        onCancelar={proxima}
        onConfirmar={aoAjustar}
      />
    </div>
  )
}
