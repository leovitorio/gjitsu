import { forwardRef, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Inbox, Loader2, X } from 'lucide-react'
import { FAIXA_MAP } from '../lib/constants'
import { iniciais } from '../lib/format'
import { urlFoto } from '../lib/fotos'
import { ampliarFoto } from '../lib/ampliarFoto'
import SelectMenu from './SelectMenu'

/* ------------------------------- Botão --------------------------------- */
export function Button({
  children,
  variant = 'default',
  size,
  icon: Icon,
  loading = false,
  block = false,
  className = '',
  // O padrão do HTML é `submit`: dentro de um <form>, qualquer botão auxiliar
  // (buscar CEP, enviar logo, localizar no mapa) acabava salvando o formulário.
  // Quem envia declara `type="submit"`.
  type = 'button',
  ...props
}) {
  const variantes = {
    default: '',
    primary: 'btn-primary',
    accent: 'btn-accent',
    ghost: 'btn-ghost',
    danger: 'btn-danger',
  }
  const classes = [
    'btn',
    variantes[variant] ?? '',
    size === 'sm' ? 'btn-sm' : size === 'lg' ? 'btn-lg' : '',
    block ? 'btn-block' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <button type={type} className={classes} disabled={loading || props.disabled} {...props}>
      {loading ? <Loader2 size={16} className="spin-icon" style={{ animation: 'spin 0.8s linear infinite' }} /> : Icon ? <Icon size={16} /> : null}
      {children}
    </button>
  )
}

/* ------------------------------- Campos -------------------------------- */
export function Field({ label, hint, error, children, span2 = false }) {
  return (
    <div className={`field${span2 ? ' span-2' : ''}`}>
      {label && <label className="field-label">{label}</label>}
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </div>
  )
}

/*
 * Enter NÃO salva: quem grava é o botão.
 *
 * Dentro de um <form>, o Enter num campo de texto dispara o submit implícito
 * do HTML. Num formulário de vários campos isso salva pela metade sem querer —
 * basta o dedo escorregar preenchendo o nome. O guarda mora aqui porque todo
 * campo do aplicativo passa por este componente; a tela de entrar é a exceção
 * declarada (`enviaComEnter`), onde o Enter é o que todo mundo espera.
 */
export const Input = forwardRef(function Input(
  { label, hint, error, icon: Icon, span2, enviaComEnter = false, onKeyDown, ...props },
  ref,
) {
  const id = useId()

  const aoTeclar = (e) => {
    if (!enviaComEnter && e.key === 'Enter') e.preventDefault()
    onKeyDown?.(e)
  }

  const campo = <input id={id} ref={ref} className="input" onKeyDown={aoTeclar} {...props} />

  return (
    <Field label={label} hint={hint} error={error} span2={span2}>
      {Icon ? (
        <div className="input-icon">
          <Icon size={16} />
          {campo}
        </div>
      ) : (
        campo
      )}
    </Field>
  )
})

/** Dropdown do design system. Aceita children <option> como o select nativo. */
export function Select({ label, hint, error, children, span2, options, placeholder, buscavel, ...props }) {
  return (
    <Field label={label} hint={hint} error={error} span2={span2}>
      <SelectMenu
        options={options}
        placeholder={placeholder}
        buscavel={buscavel}
        aria-label={label}
        {...props}
      >
        {children}
      </SelectMenu>
    </Field>
  )
}

export { SelectMenu }

export function Textarea({ label, hint, error, span2, ...props }) {
  return (
    <Field label={label} hint={hint} error={error} span2={span2}>
      <textarea className="textarea" {...props} />
    </Field>
  )
}

export function Switch({ label, checked, onChange, ...props }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={onChange} {...props} />
      <span className="switch-track" />
      {label && <span className="small">{label}</span>}
    </label>
  )
}

/* ------------------------------- Cartão -------------------------------- */
export function Card({ children, className = '', hover = false, ...props }) {
  return (
    <div className={`card${hover ? ' card-hover' : ''} ${className}`} {...props}>
      {children}
    </div>
  )
}

export function CardHead({ title, subtitle, children }) {
  return (
    <div className="card-head">
      <div>
        <h3>{title}</h3>
        {subtitle && <div className="small muted" style={{ marginTop: 2 }}>{subtitle}</div>}
      </div>
      {children && <div className="row-tight">{children}</div>}
    </div>
  )
}

/* -------------------------------- Stat --------------------------------- */
export function Stat({ label, value, icon: Icon, foot, tom = 'accent' }) {
  const tons = {
    accent: { bg: 'var(--accent-soft)', fg: 'var(--accent)' },
    brand: { bg: 'var(--brand-soft)', fg: 'var(--brand-2)' },
    ok: { bg: 'var(--ok-soft)', fg: 'var(--ok)' },
    warn: { bg: 'var(--warn-soft)', fg: 'var(--warn)' },
    danger: { bg: 'var(--danger-soft)', fg: 'var(--danger)' },
    info: { bg: 'var(--info-soft)', fg: 'var(--info)' },
  }
  const cor = tons[tom] ?? tons.accent

  return (
    <Card className="stat" hover>
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        {Icon && (
          <span className="stat-icon" style={{ background: cor.bg, color: cor.fg }}>
            <Icon size={19} />
          </span>
        )}
      </div>
      <div className="stat-value">{value}</div>
      {foot && <div className="stat-foot">{foot}</div>}
    </Card>
  )
}

/* ------------------------------- Badge --------------------------------- */
export function Badge({ children, tom, className = '', ...props }) {
  const map = {
    ok: 'badge-ok',
    warn: 'badge-warn',
    danger: 'badge-danger',
    info: 'badge-info',
    brand: 'badge-brand',
    accent: 'badge-accent',
  }
  // ...props para que quem usa possa passar style, title ou aria-label
  return <span className={`badge ${map[tom] ?? ''} ${className}`} {...props}>{children}</span>
}

export function StatusBadge({ status }) {
  const map = {
    ATIVO: 'ok',
    ATIVA: 'ok',
    PAGA: 'ok',
    REALIZADA: 'ok',
    PENDENTE: 'warn',
    AGENDADA: 'info',
    TRANCADA: 'warn',
    INATIVO: undefined,
    CONCLUIDA: 'info',
    SUSPENSO: 'danger',
    ATRASADA: 'danger',
    CANCELADA: 'danger',
    ISENTA: 'accent',
  }
  const label = String(status ?? '—')
  return <Badge tom={map[label]}>{label.charAt(0) + label.slice(1).toLowerCase()}</Badge>
}

/* ------------------------------- Avatar -------------------------------- */
/*
 * A foto de perfil vive num bucket FECHADO (LGPD: rosto de aluno, e de
 * criança, não fica em link público). Por isso o <img> não recebe mais o que
 * está gravado no cadastro: recebe uma URL assinada, pedida aqui e válida por
 * uma hora. Enquanto ela não chega — e sempre que a pessoa não pode ver aquela
 * foto — ficam as iniciais, que é o que já aparecia para quem não tem foto.
 *
 * Nenhuma tela precisou mudar: quem usa <Avatar url={...} /> continua passando
 * o mesmo valor de antes.
 *
 * Clicar na foto a abre em tamanho grande, em qualquer tela. O clique para
 * aqui: numa foto dentro de um botão ou de um rótulo (o seletor de pessoa, o
 * menu do usuário), a foto amplia e o resto do botão continua fazendo o de
 * sempre. Sem foto, não há o que ampliar e o clique segue o caminho normal.
 * `ampliar={false}` é para quem cuida do clique por conta própria (FotoPerfil).
 */
export function Avatar({ nome, url, size = 'md', ampliar = true }) {
  const ref = useRef(null)
  const [src, setSrc] = useState(null)
  // dentro de outro controle não vira um segundo botão para o teclado
  const [aninhado, setAninhado] = useState(true)

  useEffect(() => {
    setAninhado(Boolean(ref.current?.closest('button, a, label')))
  }, [])

  useEffect(() => {
    let vivo = true
    setSrc(null)
    if (!url) return undefined
    urlFoto(url).then((assinada) => { if (vivo) setSrc(assinada) })
    return () => { vivo = false }
  }, [url])

  const ativo = Boolean(ampliar && src)

  function abrir(e) {
    e.preventDefault() // num <label>, não marca a caixinha
    e.stopPropagation()
    ampliarFoto({ nome, url })
  }

  const botao = ativo && !aninhado
    ? {
        role: 'button',
        tabIndex: 0,
        'aria-label': nome ? `Ampliar a foto de ${nome}` : 'Ampliar a foto',
        onKeyDown: (e) => (e.key === 'Enter' || e.key === ' ') && abrir(e),
      }
    : {}

  return (
    <span
      ref={ref}
      className={`avatar avatar-${size}${ativo ? ' avatar-ampliavel' : ''}`}
      title={nome || undefined}
      onClick={ativo ? abrir : undefined}
      {...botao}
    >
      {src ? (
        // foto que não abre (link vencido, arquivo apagado, sem permissão)
        // volta a ser as iniciais — nunca o ícone de imagem quebrada
        <img src={src} alt={nome || ''} onError={() => setSrc(null)} />
      ) : (
        iniciais(nome)
      )}
    </span>
  )
}

/* -------------------------------- Faixa -------------------------------- */
export function Belt({ faixa, graus = 0, comTexto = true }) {
  if (!faixa) return <span className="dim small">—</span>
  const info = FAIXA_MAP[faixa] ?? { label: faixa, cor: '#64748b' }
  // o teto de graus é da própria faixa: 4 nas coloridas, 6 na preta, 1 na coral
  const marcas = Math.min(Math.max(graus, 0), info.graus ?? 4)

  return (
    <span className="belt">
      <span className="belt-bar" style={{ background: info.cor }}>
        {/* a ponteira alarga na preta: são 6 graus no mesmo espaço de 4 */}
        <span
          className="belt-tip"
          style={{ background: info.ponta ?? '#111827', width: marcas > 4 ? 20 : undefined }}
        >
          {/* posição em porcentagem: os graus se distribuem sozinhos, quantos forem */}
          {Array.from({ length: marcas }).map((_, i) => (
            <i key={i} className="belt-degree" style={{ left: `${((i + 0.5) * 100) / marcas}%` }} />
          ))}
        </span>
      </span>
      {comTexto && (
        <span>
          {info.label}
          {graus > 0 && <span className="dim"> · {graus}º</span>}
        </span>
      )}
    </span>
  )
}

/* -------------------------------- Modal -------------------------------- */
/*
 * Pilha dos modais abertos. Existe modal dentro de modal (corrigir uma
 * graduação a partir da ficha do aluno, por exemplo), e os dois escutam o
 * Escape no `document` — sem a pilha, uma tecla fecharia os dois de uma vez.
 * Só o do topo responde.
 */
const modaisAbertos = []

export function Modal({ open, onClose, title, subtitle, children, footer, largura = 660 }) {
  const ref = useRef(null)
  const eu = useRef({})

  useEffect(() => {
    if (!open) return
    const meu = eu.current
    modaisAbertos.push(meu)

    const onKey = (e) => {
      if (e.key !== 'Escape') return
      if (modaisAbertos[modaisAbertos.length - 1] !== meu) return
      onClose?.()
    }

    document.addEventListener('keydown', onKey)
    const anterior = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = anterior
      const i = modaisAbertos.indexOf(meu)
      if (i >= 0) modaisAbertos.splice(i, 1)
    }
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}
      role="dialog"
      aria-modal="true"
    >
      <div className="modal" ref={ref} style={{ width: `min(${largura}px, 100%)` }}>
        <div className="modal-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3>{title}</h3>
            {subtitle && <div className="small muted" style={{ marginTop: 2 }}>{subtitle}</div>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar">
            <X size={17} />
          </button>
        </div>
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/* ------------------------------ Segmented ------------------------------ */
export function Segmented({ value, onChange, options }) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button
          key={o.valor}
          role="tab"
          aria-selected={value === o.valor}
          className={value === o.valor ? 'active' : ''}
          onClick={() => onChange(o.valor)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/* ------------------------------- Vazio --------------------------------- */
export function Empty({ icon: Icon = Inbox, title, children, action }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon size={25} />
      </span>
      <h4>{title}</h4>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

/* ----------------------------- Carregando ------------------------------ */
export function Loading({ texto = 'Carregando…', altura = 200 }) {
  return (
    <div style={{ display: 'grid', placeItems: 'center', gap: 12, minHeight: altura, color: 'var(--text-3)' }}>
      <span className="spinner" />
      <span className="small">{texto}</span>
    </div>
  )
}

export function Skeletons({ linhas = 4, altura = 56 }) {
  return (
    <div className="col">
      {Array.from({ length: linhas }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height: altura }} />
      ))}
    </div>
  )
}

/* ------------------------------ Tabela --------------------------------- */
/**
 * `larga`: a tabela tem colunas demais para caber num tablet (cinco com botões
 * de ação, ou sete de dinheiro). Com ela, o modo cartão entra em 960px em vez
 * de 620px — sem isso a tabela só cabe de lado, e a coluna de ações fica fora
 * da borda visível.
 */
export function TableWrap({ children, cards = true, larga = false }) {
  const classes = ['table-wrap', cards && 'table-cards', cards && larga && 'table-cards-lg']
    .filter(Boolean)
    .join(' ')
  return <div className={classes}>{children}</div>
}

/* ----------------------------- Progresso ------------------------------- */
export function Progress({ valor = 0, max = 100 }) {
  const pct = Math.max(0, Math.min(100, max ? (valor / max) * 100 : 0))
  return (
    <div className="progress" title={`${Math.round(pct)}%`}>
      <span style={{ width: `${pct}%` }} />
    </div>
  )
}

/* ------------------------------- Alerta -------------------------------- */
export function Alert({ tom = 'info', icon: Icon, children }) {
  return (
    <div className={`alert alert-${tom}`}>
      {Icon && <Icon size={17} />}
      <div>{children}</div>
    </div>
  )
}
