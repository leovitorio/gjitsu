import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Award, Bell, BellRing, CalendarPlus, CreditCard, Megaphone, MessageSquare, ShoppingBag, Ticket, X,
} from 'lucide-react'
import { useAlertasPessoais } from '../lib/alertas'
import { competencia, data, moeda } from '../lib/format'
import AlertasModal from './AlertasModal'

/*
 * O sininho: o que está em aberto e o histórico das notificações, em qualquer
 * tela e para todos, com ou sem notificação ativada no celular.
 *
 * Abrir marca o histórico como lido. O que está em aberto só sai quando for
 * resolvido (confirmar o aviso, ler o feedback, pagar a mensalidade).
 */

const ICONE = {
  aviso: Megaphone,
  feedback: MessageSquare,
  graduacao: Award,
  'lista-graduacao': Award,
  'convite-graduacao': Award,
  mensalidade: CreditCard,
  assinatura: CreditCard,
  cobranca: CreditCard,
  pedido: ShoppingBag,
  solicitacao: Ticket,
  decisao: Ticket,
  experimental: CalendarPlus,
}

function quando(v) {
  const min = Math.floor((Date.now() - new Date(v)) / 60_000)
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  if (min < 24 * 60) return `há ${Math.floor(min / 60)} h`
  if (min < 48 * 60) return 'ontem'
  return data(v, { day: '2-digit', month: '2-digit' })
}

/** `aoAtivar`: liga as notificações neste aparelho; só vem quando dá para ligar. */
export default function Sininho({ aoAtivar }) {
  const alertas = useAlertasPessoais()
  const { historico, emAberto, total, marcarLidas } = alertas
  const [aberto, setAberto] = useState(false)
  // o que era novo ao abrir continua destacado até fechar, mesmo já marcado como lido
  const [novas, setNovas] = useState(() => new Set())
  const [verAlerta, setVerAlerta] = useState(null)
  const botao = useRef(null)
  const painel = useRef(null)
  const navigate = useNavigate()
  const { pathname } = useLocation()

  useEffect(() => setAberto(false), [pathname])

  useEffect(() => {
    if (!aberto) return setNovas(new Set())
    const naoLidas = historico.filter((n) => !n.lida).map((n) => n.id)
    if (!naoLidas.length) return
    setNovas((s) => new Set([...s, ...naoLidas]))
    marcarLidas()
  }, [aberto, historico, marcarLidas])

  useEffect(() => {
    if (!aberto) return
    painel.current?.focus()
    const fora = (e) => {
      if (!painel.current?.contains(e.target) && !botao.current?.contains(e.target)) setAberto(false)
    }
    const tecla = (e) => {
      if (e.key !== 'Escape') return
      setAberto(false)
      botao.current?.focus()
    }
    document.addEventListener('pointerdown', fora)
    document.addEventListener('keydown', tecla)
    return () => {
      document.removeEventListener('pointerdown', fora)
      document.removeEventListener('keydown', tecla)
    }
  }, [aberto])

  const abrirAlerta = (chave) => { setAberto(false); setVerAlerta(chave) }

  return (
    <>
      <button
        ref={botao}
        type="button"
        className={`icon-btn sino${total ? ' com-novas' : ''}`}
        aria-label={total ? `Notificações: ${total} para ver` : 'Notificações'}
        aria-expanded={aberto}
        onClick={() => setAberto((v) => !v)}
      >
        <Bell size={18} />
        {total > 0 && (
          <span key={total} className={`sino-num${alertas.pendencias.length ? ' atrasado' : ''}`}>{total > 9 ? '9+' : total}</span>
        )}
      </button>

      {aberto && createPortal(
        <div ref={painel} className="sino-painel" role="dialog" aria-label="Notificações" tabIndex={-1}>
          <div className="sino-topo">
            <b>Notificações</b>
            <button type="button" className="icon-btn" onClick={() => setAberto(false)} aria-label="Fechar">
              <X size={17} />
            </button>
          </div>

          <div className="sino-lista">
            {emAberto > 0 && <span className="sino-secao">Em aberto</span>}
            {alertas.pendencias.map((p) => (
              <Item
                key={`p-${p.aluno_id}-${p.academia_id}`}
                icone={CreditCard}
                tom="atrasado"
                titulo={p.sou_eu ? 'Mensalidade em atraso' : `Mensalidade em atraso de ${p.aluno_nome}`}
                corpo={`${p.academia_nome} · ${moeda(p.total)} desde ${competencia(p.desde)}`}
                onClick={() => abrirAlerta(`p-${p.aluno_id}-${p.academia_id}`)}
              />
            ))}
            {alertas.feedbacks.map((f) => (
              <Item
                key={f.id}
                icone={MessageSquare}
                titulo="Novo feedback do professor"
                corpo={f.mensagem}
                quando={quando(f.created_at)}
                onClick={() => abrirAlerta(`f-${f.id}`)}
              />
            ))}
            {alertas.avisos.map((a) => (
              <Item
                key={a.aviso_id}
                icone={Megaphone}
                titulo={a.titulo}
                corpo={a.mensagem}
                onClick={() => abrirAlerta(`a-${a.aviso_id}`)}
              />
            ))}

            {emAberto > 0 && historico.length > 0 && <span className="sino-secao">Recebidas</span>}
            {historico.map((n) => (
              <Item
                key={n.id}
                icone={ICONE[n.tipo] ?? Bell}
                nova={novas.has(n.id) || !n.lida}
                titulo={n.titulo}
                corpo={n.corpo}
                quando={quando(n.criada_em)}
                onClick={() => {
                  setAberto(false)
                  if (n.url?.startsWith('/')) navigate(n.url)
                }}
              />
            ))}

            {!emAberto && !historico.length && (
              <div className="sino-vazio">
                <Bell size={22} />
                <span>Nenhuma notificação por enquanto.</span>
              </div>
            )}
          </div>

          {aoAtivar && (
            <button type="button" className="sino-ativar" onClick={aoAtivar}>
              <BellRing size={16} />
              <span>Receber também com o app fechado</span>
              <b>Ativar</b>
            </button>
          )}
        </div>,
        document.body,
      )}

      {verAlerta && (
        <AlertasModal
          avisos={alertas.avisos}
          pendencias={alertas.pendencias}
          feedbacks={alertas.feedbacks}
          inicio={verAlerta}
          onFechar={() => setVerAlerta(null)}
        />
      )}
    </>
  )
}

function Item({ icone: Icone, tom = '', nova = false, titulo, corpo, quando: tempo, onClick }) {
  return (
    <button type="button" className={`sino-item${nova ? ' nova' : ''}`} onClick={onClick}>
      <span className={`sino-ico ${tom}`}><Icone size={17} /></span>
      <span className="sino-texto">
        <b>{titulo}</b>
        {corpo && <span>{corpo}</span>}
        {tempo && <small>{tempo}</small>}
      </span>
      {nova && <i className="sino-ponto" aria-label="nova" />}
    </button>
  )
}
