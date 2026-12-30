import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { Building2, CalendarRange, Check, ChevronLeft, ChevronRight, Megaphone, Repeat } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'
import { manter, useAoVivo } from '../lib/aoVivo'
import { data } from '../lib/format'
import { Button } from './ui'

/*
 * O pop-up de avisos.
 *
 * Aparece por cima de qualquer tela enquanto houver aviso no ar que a pessoa
 * não confirmou — e não tem botão de fechar: sai quando o último for
 * confirmado. Com vários, vira carrossel (setas, bolinhas, arrastar, teclado).
 *
 * Quem decide o que é pendente é o banco (meus_avisos_pendentes): período,
 * dias do mês, público, unidade e o ciclo da confirmação.
 */

// sem isto, cada troca de tela viraria uma consulta
const INTERVALO_MIN = 60 * 1000
const INTERVALO_FUNDO = 5 * 60 * 1000

/** O aviso como ele aparece no pop-up — a tela de gestão usa na prévia. */
export function CartaoAviso({ aviso }) {
  return (
    <div className="av-slide">
      <div className="av-slide-origem small dim">
        <Building2 size={13} />
        {aviso.academia_nome}
        {aviso.filial_nome ? ` · ${aviso.filial_nome}` : ''}
      </div>
      <h2 className="av-slide-titulo">{aviso.titulo || 'Título do aviso'}</h2>
      <div className="av-slide-texto">{aviso.mensagem || 'A mensagem do aviso aparece aqui.'}</div>
      <div className="av-slide-rodape small dim">
        {aviso.autor_nome && <span>Por {aviso.autor_nome}</span>}
        {aviso.expira_em && (
          <span>
            <CalendarRange size={13} /> até {data(aviso.expira_em)}
          </span>
        )}
        {aviso.recorrente && (
          <span>
            <Repeat size={13} /> todo mês, dias {aviso.dia_inicio} a {aviso.dia_fim}
          </span>
        )}
      </div>
    </div>
  )
}

export default function AvisosPopup() {
  const { profile } = useAuth()
  const { erro: toastErro } = useToast()
  const location = useLocation()

  const [avisos, setAvisos] = useState([])
  const [atual, setAtual] = useState(0)
  const [confirmando, setConfirmando] = useState(false)
  const ultimaBusca = useRef(0)
  const toque = useRef(null)

  const buscar = useCallback(
    async (forcar = false) => {
      if (!profile?.id) return
      if (!forcar && Date.now() - ultimaBusca.current < INTERVALO_MIN) return
      ultimaBusca.current = Date.now()

      const { data: lista, error } = await supabase.rpc('meus_avisos_pendentes')
      // banco ainda sem a função (schema não rodado): sem pop-up, sem erro na cara
      if (error) return
      setAvisos((l) => manter(l, lista ?? []))
    },
    [profile?.id],
  )

  // ao entrar, a cada troca de tela (com intervalo mínimo), ao voltar ao app,
  // de tempos em tempos e quando a tela de gestão publica um aviso
  useEffect(() => { buscar(true) }, [buscar])
  useEffect(() => { buscar() }, [location.pathname, buscar])
  // a academia publicou, editou ou tirou do ar: aparece (ou some) na hora
  useAoVivo(() => buscar(true), ['avisos', 'aviso_leituras', 'academia_membros'])
  useEffect(() => {
    const voltou = () => { if (document.visibilityState === 'visible') buscar() }
    const publicou = () => buscar(true)
    const id = setInterval(() => buscar(true), INTERVALO_FUNDO)
    document.addEventListener('visibilitychange', voltou)
    window.addEventListener('gjiu:avisos', publicou)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', voltou)
      window.removeEventListener('gjiu:avisos', publicou)
    }
  }, [buscar])

  const total = avisos.length
  const aberto = total > 0
  const indice = Math.min(atual, Math.max(0, total - 1))

  const proximo = useCallback(() => setAtual((i) => (i + 1) % Math.max(1, total)), [total])
  const anterior = useCallback(() => setAtual((i) => (i - 1 + Math.max(1, total)) % Math.max(1, total)), [total])

  // o fundo não rola por trás do pop-up
  useEffect(() => {
    if (!aberto) return
    const antes = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = antes }
  }, [aberto])

  // setas do teclado passam os avisos
  useEffect(() => {
    if (total < 2) return
    const tecla = (e) => {
      if (e.key === 'ArrowRight') proximo()
      if (e.key === 'ArrowLeft') anterior()
    }
    document.addEventListener('keydown', tecla)
    return () => document.removeEventListener('keydown', tecla)
  }, [total, proximo, anterior])

  async function confirmar() {
    const a = avisos[indice]
    if (!a) return
    setConfirmando(true)
    const { error } = await supabase.rpc('confirmar_leitura_aviso', { p_aviso: a.aviso_id })
    setConfirmando(false)
    if (error) return toastErro(traduzErro(error))

    // sai da lista; o índice fica no mesmo lugar, que agora mostra o seguinte
    setAvisos((l) => l.filter((x) => x.aviso_id !== a.aviso_id))

    // o selo da barra lateral acompanha na hora: sem isto ele só cairia na
    // sondagem seguinte, e a pessoa veria "1" logo após ter confirmado
    window.dispatchEvent(new Event('gjiu:avisos'))
  }

  if (!aberto) return null
  const a = avisos[indice]

  return createPortal(
    <div className="av-backdrop" role="dialog" aria-modal="true" aria-labelledby="av-titulo">
      <div className="av-pop">
        <div className="av-pop-head">
          <span className="av-pop-ico">
            <Megaphone size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <b id="av-titulo">{total === 1 ? 'Aviso da academia' : `${total} avisos da academia`}</b>
            <div className="small dim">Leia e confirme a leitura para continuar.</div>
          </div>
          {total > 1 && (
            <span className="small dim" aria-live="polite">
              {indice + 1} / {total}
            </span>
          )}
        </div>

        <div
          className="av-pop-corpo"
          onTouchStart={(e) => { toque.current = e.touches[0].clientX }}
          onTouchEnd={(e) => {
            if (toque.current == null || total < 2) return
            const dx = e.changedTouches[0].clientX - toque.current
            toque.current = null
            if (Math.abs(dx) > 50) (dx < 0 ? proximo : anterior)()
          }}
        >
          <CartaoAviso key={a.aviso_id} aviso={a} />
        </div>

        {total > 1 && (
          <div className="av-nav">
            <button className="icon-btn" onClick={anterior} aria-label="Aviso anterior">
              <ChevronLeft size={18} />
            </button>
            <div className="av-dots">
              {avisos.map((x, i) => (
                <button
                  key={x.aviso_id}
                  className={`av-dot${i === indice ? ' on' : ''}`}
                  onClick={() => setAtual(i)}
                  aria-label={`Aviso ${i + 1}: ${x.titulo}`}
                  aria-current={i === indice}
                />
              ))}
            </div>
            <button className="icon-btn" onClick={proximo} aria-label="Próximo aviso">
              <ChevronRight size={18} />
            </button>
          </div>
        )}

        <div className="av-pop-foot">
          <Button variant="primary" icon={Check} block loading={confirmando} onClick={confirmar}>
            Li e estou ciente
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
