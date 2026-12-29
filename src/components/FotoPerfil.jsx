import { useState } from 'react'
import { Camera, Maximize2, X } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { primeiroNome } from '../lib/format'
import { ampliarFoto } from '../lib/ampliarFoto'
import { caminhoAvatar, esquecerFoto } from '../lib/fotos'
import { TERMOS_VERSAO } from '../lib/constants'
import { Avatar } from './ui'
import AjustarFoto from './AjustarFoto'
import { useEscolherFoto } from './EscolherFoto'

/**
 * Avatar clicável com upload para o bucket `avatares` do Supabase Storage.
 * Com foto, o clique a amplia, e "Trocar foto" fica lá dentro; sem foto, o
 * clique já escolhe uma.
 *
 * Sem `perfil`, trabalha no usuário logado (e atualiza o contexto de auth, para
 * a foto trocar na barra lateral na hora). Com `perfil`, trabalha em outro
 * perfil que você administra — um dependente — e avisa por `onTrocou`.
 *
 * A pasta no bucket é sempre o id do PERFIL, não o da conta: é o que permite
 * ao dependente ter foto própria (ver public.pode_gerir_pasta_avatar).
 */
export default function FotoPerfil({ perfil, size = 'xl', onTrocou }) {
  const { profile, atualizarPerfil } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()
  const [enviando, setEnviando] = useState(false)
  // o arquivo escolhido, aberto para enquadrar antes de subir
  const [ajustando, setAjustando] = useState(null)
  // câmera frontal: é foto de rosto
  const escolher = useEscolherFoto({ camera: 'user', onArquivos: ([arquivo]) => setAjustando(arquivo) })

  const proprio = !perfil
  const alvo = perfil ?? profile

  /** Grava a URL no perfil certo: o meu passa pelo contexto, o do outro não. */
  async function salvarUrl(url) {
    if (proprio) return atualizarPerfil({ avatar_url: url })

    const { error } = await supabase.from('profiles').update({ avatar_url: url }).eq('id', alvo.id)
    if (error) return { erro: traduzErro(error) }

    onTrocou?.()
    return { ok: true }
  }

  /*
   * A foto de um DEPENDENTE só entra com autorização de quem responde por ele
   * (LGPD, art. 14) — e o banco recusa a gravação sem ela. Perguntamos uma vez,
   * na primeira foto; depois disso o consentimento já está registrado e a
   * pergunta não volta. A minha própria foto não precisa: subi-la é o ato.
   */
  async function autorizarImagem() {
    if (proprio || alvo?.consentimento_imagem) return true

    const ok = await confirmar({
      titulo: `Autorizar a foto de ${primeiroNome(alvo?.nome)}?`,
      mensagem:
        'A foto fica guardada em área restrita e aparece para quem acompanha os treinos dele — ' +
        'a direção e os professores da academia. Ninguém de fora enxerga.',
      consequencias: [
        'Você pode remover a foto e cancelar esta autorização quando quiser',
        'A autorização fica registrada com a data, como a lei pede',
      ],
      confirmar: 'Autorizar e enviar',
    })
    if (!ok) return false

    const { error } = await supabase.rpc('registrar_consentimento', {
      p_finalidade: 'IMAGEM',
      p_versao: TERMOS_VERSAO,
      p_titular: alvo.id,
      p_origem: 'DEPENDENTE',
    })
    if (error) {
      toastErro(traduzErro(error))
      return false
    }
    return true
  }

  /** Sobe a foto já enquadrada (o JPEG quadrado que o AjustarFoto gera). */
  async function enviar(arquivo) {
    if (!(await autorizarImagem())) return

    setEnviando(true)

    const caminho = `${alvo.id}/${Date.now()}.jpg`

    const { error: erroUpload } = await supabase.storage
      .from('avatares')
      .upload(caminho, arquivo, { cacheControl: '3600', upsert: true, contentType: 'image/jpeg' })

    // falhou: a janela de ajuste continua aberta, para tentar de novo
    if (erroUpload) {
      setEnviando(false)
      const msg = String(erroUpload.message || '')
      if (msg.includes('Bucket not found')) {
        return toastErro('O bucket "avatares" não existe. Rode a seção 11 do schema.sql ou crie pelo painel do Supabase.')
      }
      return toastErro(traduzErro(erroUpload))
    }

    const { data } = supabase.storage.from('avatares').getPublicUrl(caminho)
    const url = data?.publicUrl

    // remove a foto anterior para não acumular lixo no bucket
    const anterior = caminhoAvatar(alvo.avatar_url)
    if (anterior && anterior !== caminho) {
      await supabase.storage.from('avatares').remove([anterior])
    }
    // a URL assinada da foto velha ainda estaria em cache por uma hora
    esquecerFoto(alvo.avatar_url)

    const r = await salvarUrl(url)
    setEnviando(false)

    if (r?.erro) return toastErro(r.erro)
    setAjustando(null)
    sucesso(proprio ? 'Foto de perfil atualizada.' : `Foto de ${primeiroNome(alvo.nome)} atualizada.`)
  }

  async function remover() {
    const ok = await confirmar({
      titulo: proprio ? 'Remover sua foto de perfil?' : `Remover a foto de ${alvo.nome}?`,
      mensagem: proprio
        ? 'Você volta a aparecer com as iniciais do seu nome.'
        : 'Ele volta a aparecer com as iniciais do nome.',
      confirmar: 'Remover foto',
    })
    if (!ok) return

    setEnviando(true)
    const caminho = caminhoAvatar(alvo.avatar_url)
    if (caminho) await supabase.storage.from('avatares').remove([caminho])
    esquecerFoto(alvo.avatar_url)

    const r = await salvarUrl(null)
    setEnviando(false)
    if (r?.erro) return toastErro(r.erro)
    sucesso('Foto removida.')
  }

  // avatar pequeno (lista de dependentes) pede botão de remover proporcional
  const mini = size === 'md' || size === 'sm'

  return (
    <div className={`foto-perfil${mini ? ' foto-mini' : ''}`}>
      <button
        type="button"
        className="foto-alvo"
        onClick={() =>
          alvo?.avatar_url
            ? ampliarFoto({
                nome: alvo.nome,
                url: alvo.avatar_url,
                acao: { rotulo: 'Trocar foto', onClick: escolher.abrir },
              })
            : escolher.abrir()
        }
        disabled={enviando}
        aria-label={alvo?.avatar_url ? 'Ver ou trocar a foto' : 'Adicionar foto'}
        title={alvo?.avatar_url ? 'Ver ou trocar a foto' : 'Adicionar foto'}
      >
        <Avatar nome={alvo?.nome} url={alvo?.avatar_url} size={size} ampliar={false} />
        <span className="foto-overlay">
          {enviando ? <span className="spinner spinner-sm" /> : alvo?.avatar_url ? <Maximize2 size={mini ? 14 : 18} /> : <Camera size={mini ? 14 : 18} />}
        </span>
      </button>

      {alvo?.avatar_url && !enviando && (
        <button
          type="button"
          className="foto-remover"
          onClick={remover}
          aria-label="Remover foto"
          title="Remover foto"
        >
          <X size={13} />
        </button>
      )}

      {escolher.elemento}

      <AjustarFoto
        arquivo={ajustando}
        titulo={proprio ? 'Ajustar sua foto' : `Ajustar a foto de ${primeiroNome(alvo?.nome)}`}
        salvando={enviando}
        onCancelar={() => setAjustando(null)}
        onConfirmar={enviar}
      />
    </div>
  )
}
