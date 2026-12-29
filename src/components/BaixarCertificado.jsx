import { useState } from 'react'
import { FileDown } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { Button } from './ui'

/** Os dados dos certificados destas graduações (public.certificados confere quem pode). */
export async function dadosDosCertificados(ids) {
  const { data, error } = await supabase.rpc('certificados', { p_ids: ids })
  if (error) throw new Error(traduzErro(error))
  if (!data?.length) throw new Error('O certificado desta graduação não está disponível.')
  return data
}

/** Baixa o certificado de uma graduação. A declarada pela própria pessoa não tem. */
export default function BaixarCertificado({ graduacao, compacto = false }) {
  const { erro: toastErro } = useToast()
  const [gerando, setGerando] = useState(false)
  if (!graduacao.academia_id) return null

  async function baixar() {
    setGerando(true)
    try {
      const [dados, { baixarPdf }] = await Promise.all([dadosDosCertificados([graduacao.id]), import('../lib/certificado')])
      await baixarPdf(dados)
    } catch (e) {
      toastErro(e.message)
    }
    setGerando(false)
  }

  return compacto
    ? <button type="button" className="icon-btn" title="Baixar certificado" aria-label="Baixar certificado" disabled={gerando} onClick={baixar}><FileDown size={15} /></button>
    : <Button size="sm" icon={FileDown} loading={gerando} onClick={baixar}>Certificado</Button>
}
