import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import {
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  MessageSquare,
  TriangleAlert,
  X,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { competencia, dataHora, moeda, numero } from '../lib/format'
import { Alert, Badge, Button } from './ui'
import { CartaoAviso } from './AvisosPopup'

/*
 * O modal que um item "em aberto" do sininho abre: um carrossel com TUDO que
 * está em aberto.
 *
 * A ordem é pendência de mensalidade, feedback e aviso — a mensalidade é a que
 * barra a presença no tatame, e o feedback é pessoal. É a mesma ordem da lista
 * do sininho (components/Sininho.jsx).
 *
 * Ao contrário do AvisosPopup, este FECHA a qualquer momento: aqui a pessoa
 * entrou por vontade própria, clicando. O pop-up automático é que exige a
 * confirmação antes de sair da frente.
 *
 * O FEEDBACK aparece aqui, mas não é marcado como lido aqui: quem marca é a
 * abertura de Meu perfil (MeusFeedbacks). O rodapé leva para lá. Marcar na
 * passagem do carrossel apagaria o aviso de um retorno que a pessoa só
 * entreviu — e ela nunca mais saberia que ele era novo.
 *
 * A navegação (setas, bolinhas, arrastar, teclado) repete a do AvisosPopup de
 * propósito, em vez de os dois dividirem um componente: lá ela serve a um fluxo
 * obrigatório, com rodapé fixo de confirmação, e aqui a um passeio voluntário
 * por três tipos de conteúdo diferentes. Unir os dois exigiria parametrizar
 * quase tudo, e o resultado seria mais difícil de ler do que as duas cópias.
 */

const TOM_FB = { ELOGIO: 'ok', ATENCAO: 'warn', COMPORTAMENTO: 'info', DESEMPENHO: 'brand' }
const ROTULO_FB = {
  ELOGIO: 'Elogio',
  ATENCAO: 'Atenção',
  COMPORTAMENTO: 'Comportamento',
  DESEMPENHO: 'Desempenho',
}

/** `inicio`: a chave do slide que abre primeiro (o item tocado no sininho). */
export default function AlertasModal({ avisos, pendencias, feedbacks = [], inicio, onFechar }) {
  const { erro: toastErro } = useToast()
  const navegar = useNavigate()

  const [atual, setAtual] = useState(null)
  const [confirmando, setConfirmando] = useState(false)
  // some do carrossel na hora, sem esperar a releitura do banco
  const [confirmados, setConfirmados] = useState(() => new Set())
  const toque = useRef(null)

  const slides = [
    ...pendencias.map((p) => ({
      tipo: 'pendencia',
      chave: `p-${p.aluno_id}-${p.academia_id}`,
      dado: p,
    })),
    ...feedbacks.map((f) => ({ tipo: 'feedback', chave: `f-${f.id}`, dado: f })),
    ...avisos
      .filter((a) => !confirmados.has(a.aviso_id))
      .map((a) => ({ tipo: 'aviso', chave: `a-${a.aviso_id}`, dado: a })),
  ]

  const total = slides.length
  // enquanto ninguém passou de slide, vale o que foi tocado
  const primeiro = Math.max(0, slides.findIndex((s) => s.chave === inicio))
  const indice = Math.min(atual ?? primeiro, Math.max(0, total - 1))
  const slide = slides[indice]

  const proximo = useCallback(() => setAtual((indice + 1) % Math.max(1, total)), [indice, total])
  const anterior = useCallback(() => setAtual((indice - 1 + Math.max(1, total)) % Math.max(1, total)), [indice, total])

  // confirmou o último aviso e não sobrou nada: fecha sozinho, em vez de
  // deixar um modal vazio na tela
  useEffect(() => {
    if (total === 0) onFechar()
  }, [total, onFechar])

  // o fundo não rola por trás do modal
  useEffect(() => {
    const antes = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = antes }
  }, [])

  // setas passam os slides; Esc fecha
  useEffect(() => {
    const tecla = (e) => {
      if (e.key === 'Escape') return onFechar()
      if (total < 2) return
      if (e.key === 'ArrowRight') proximo()
      if (e.key === 'ArrowLeft') anterior()
    }
    document.addEventListener('keydown', tecla)
    return () => document.removeEventListener('keydown', tecla)
  }, [total, proximo, anterior, onFechar])

  if (!slide) return null

  async function confirmar() {
    if (slide.tipo !== 'aviso') return
    setConfirmando(true)
    const { error } = await supabase.rpc('confirmar_leitura_aviso', {
      p_aviso: slide.dado.aviso_id,
    })
    setConfirmando(false)
    if (error) return toastErro(traduzErro(error))

    setConfirmados((s) => new Set(s).add(slide.dado.aviso_id))
    // o selo da barra lateral e o pop-up acompanham na hora
    window.dispatchEvent(new Event('gjiu:avisos'))
  }

  function irParaPerfil() {
    onFechar()
    navegar('/perfil')
  }

  const cabecalho = {
    aviso: { icone: <Bell size={18} />, texto: 'Aviso da academia.' },
    feedback: { icone: <MessageSquare size={18} />, texto: 'Feedback do seu professor.' },
    pendencia: { icone: <CreditCard size={18} />, texto: 'Mensalidade em atraso.' },
  }[slide.tipo]

  return createPortal(
    <div
      className="av-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="alertas-titulo"
      onClick={(e) => { if (e.target === e.currentTarget) onFechar() }}
    >
      <div className="av-pop">
        <div className="av-pop-head">
          <span className="av-pop-ico">{cabecalho.icone}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <b id="alertas-titulo">
              {total === 1 ? 'Você tem 1 pendência' : `Você tem ${total} pendências`}
            </b>
            <div className="small dim">{cabecalho.texto}</div>
          </div>
          {total > 1 && (
            <span className="small dim" aria-live="polite">
              {indice + 1} / {total}
            </span>
          )}
          <button className="icon-btn" onClick={onFechar} aria-label="Fechar">
            <X size={17} />
          </button>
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
          {slide.tipo === 'aviso' ? (
            <CartaoAviso key={slide.chave} aviso={slide.dado} />
          ) : slide.tipo === 'feedback' ? (
            <div className="av-slide" key={slide.chave}>
              <div className="row-tight" style={{ gap: 6 }}>
                <Badge tom={TOM_FB[slide.dado.tipo] ?? 'brand'}>
                  {ROTULO_FB[slide.dado.tipo] ?? slide.dado.tipo}
                </Badge>
              </div>
              {/* sem `truncate`: o feedback É o conteúdo. Cortá-lo em
                  reticências deixaria o slide sem a única coisa que importa */}
              <div className="av-slide-texto" style={{ whiteSpace: 'pre-wrap' }}>
                {slide.dado.mensagem}
              </div>
              <div className="av-slide-rodape small dim">
                <span>
                  {slide.dado.autor?.nome || 'Professor'} · {dataHora(slide.dado.created_at)}
                </span>
              </div>
            </div>
          ) : (
            <>
              <div className="av-slide" key={slide.chave}>
                <div className="row-tight" style={{ gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="person-name truncate">
                      {slide.dado.sou_eu ? 'Você' : slide.dado.aluno_nome}
                    </div>
                    {/* sem `truncate`: no celular o corte comia justamente o
                        "2 meses desde ago/2026", que é o que interessa */}
                    <div className="person-meta">
                      {slide.dado.academia_nome} · {numero(slide.dado.meses)}{' '}
                      {slide.dado.meses === 1 ? 'mês' : 'meses'} desde {competencia(slide.dado.desde)}
                    </div>
                  </div>
                  <b className="small">{moeda(slide.dado.total)}</b>
                </div>
              </div>

              {/* só onde a academia LIGOU a trava: dizer que a presença está
                  barrada onde ela não está ensinaria a não acreditar no aviso */}
              {slide.dado.bloqueia && (
                <Alert tom="warn" icon={TriangleAlert}>
                  Enquanto houver mês vencido, <b>o check-in não é liberado</b> em{' '}
                  {slide.dado.academia_nome}: não dá para marcar presença nas aulas. Procure a
                  recepção para regularizar.
                </Alert>
              )}
            </>
          )}
        </div>

        {total > 1 && (
          <div className="av-nav">
            <button className="icon-btn" onClick={anterior} aria-label="Anterior">
              <ChevronLeft size={18} />
            </button>
            <div className="av-dots">
              {slides.map((s, i) => (
                <button
                  key={s.chave}
                  className={`av-dot${i === indice ? ' on' : ''}`}
                  onClick={() => setAtual(i)}
                  aria-label={
                    s.tipo === 'aviso'
                      ? `Aviso: ${s.dado.titulo}`
                      : s.tipo === 'feedback'
                        ? 'Feedback do professor'
                        : `Mensalidade: ${s.dado.academia_nome}`
                  }
                  aria-current={i === indice}
                />
              ))}
            </div>
            <button className="icon-btn" onClick={proximo} aria-label="Próximo">
              <ChevronRight size={18} />
            </button>
          </div>
        )}

        <div className="av-pop-foot">
          {slide.tipo === 'aviso' ? (
            <Button variant="primary" icon={Check} block loading={confirmando} onClick={confirmar}>
              Li e estou ciente
            </Button>
          ) : slide.tipo === 'feedback' ? (
            <Button variant="primary" icon={MessageSquare} block onClick={irParaPerfil}>
              Ler em Meu perfil
            </Button>
          ) : (
            <Button variant="default" block onClick={onFechar}>
              Fechar
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
