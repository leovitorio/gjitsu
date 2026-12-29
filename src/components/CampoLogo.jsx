import { useRef, useState } from 'react'
import { ImageUp, X } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { Button } from './ui'
import LogoFilial from './LogoFilial'

const LIMITE_MB = 2
const TIPOS = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']

/**
 * Envia a logo da unidade para o bucket `logos`, na pasta do id da filial.
 * Sem `filialId` (filial ainda não criada) o envio fica bloqueado com um aviso.
 */
export default function CampoLogo({ filialId, valor, academiaUrl, onChange }) {
  const { sucesso, erro: toastErro } = useToast()
  const inputRef = useRef(null)
  const [enviando, setEnviando] = useState(false)

  async function enviar(e) {
    const arquivo = e.target.files?.[0]
    e.target.value = ''
    if (!arquivo) return

    if (!TIPOS.includes(arquivo.type)) {
      return toastErro('Formato não aceito. Use JPG, PNG, WebP ou SVG.')
    }
    if (arquivo.size > LIMITE_MB * 1024 * 1024) {
      return toastErro(`A imagem tem ${(arquivo.size / 1048576).toFixed(1)} MB. O limite é ${LIMITE_MB} MB.`)
    }

    setEnviando(true)
    const ext = (arquivo.name.split('.').pop() || 'png').toLowerCase()
    const caminho = `${filialId}/${Date.now()}.${ext}`

    const { error } = await supabase.storage
      .from('logos')
      .upload(caminho, arquivo, { cacheControl: '3600', upsert: true, contentType: arquivo.type })

    if (error) {
      setEnviando(false)
      if (String(error.message || '').includes('Bucket not found')) {
        return toastErro('O bucket "logos" não existe. Rode a seção 11 do schema.sql.')
      }
      return toastErro(traduzErro(error))
    }

    const { data } = supabase.storage.from('logos').getPublicUrl(caminho)

    // troca de logo: apaga a anterior para não acumular no bucket
    const anterior = extrairCaminho(valor)
    if (anterior && anterior !== caminho) {
      await supabase.storage.from('logos').remove([anterior])
    }

    setEnviando(false)
    onChange(data?.publicUrl ?? null)
    sucesso('Logo atualizada. Salve a filial para confirmar.')
  }

  async function remover() {
    const caminho = extrairCaminho(valor)
    if (caminho) await supabase.storage.from('logos').remove([caminho])
    onChange(null)
  }

  return (
    <div className="row" style={{ gap: 14 }}>
      <LogoFilial url={valor} academiaUrl={academiaUrl} size={58} alt="Logo da unidade" />

      <div className="col" style={{ gap: 6, flex: 1, minWidth: 180 }}>
        <div className="row-tight">
          <Button
            size="sm"
            icon={ImageUp}
            loading={enviando}
            disabled={!filialId}
            onClick={() => inputRef.current?.click()}
          >
            {valor ? 'Trocar logo' : 'Enviar logo'}
          </Button>
          {valor && (
            <Button size="sm" variant="ghost" icon={X} onClick={remover} disabled={enviando}>
              Remover
            </Button>
          )}
        </div>
        <span className="small dim">
          {filialId
            ? 'Sem logo própria, a unidade usa a da academia — e, na falta dela, a do app.'
            : 'Salve a filial primeiro para poder enviar a logo dela.'}
        </span>
      </div>

      <input ref={inputRef} type="file" accept={TIPOS.join(',')} onChange={enviar} hidden />
    </div>
  )
}

function extrairCaminho(url) {
  if (!url) return null
  const marca = '/logos/'
  const i = String(url).indexOf(marca)
  return i === -1 ? null : String(url).slice(i + marca.length).split('?')[0]
}
