import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search } from 'lucide-react'

/* ------------------------------------------------------------------ *
 * Dropdown próprio: o <select> nativo não aceita estilo no painel e
 * no Windows abre com a aparência do sistema, destoando do app.
 * Aceita `options` OU children <option>, para funcionar como o nativo.
 * Em `options`, `conteudo` (opcional) é o que se VÊ no lugar do texto — foto
 * e faixa de uma pessoa, por exemplo. A busca continua sendo pelo `label`.
 * ------------------------------------------------------------------ */

const semAcento = (s) =>
  String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

function textoDe(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textoDe).join('')
  if (isValidElement(node)) return textoDe(node.props.children)
  return ''
}

function extrairOpcoes(options, children) {
  if (options?.length) {
    return options.map((o) => (typeof o === 'object' ? o : { value: o, label: String(o) }))
  }
  const saida = []
  const percorrer = (nodes) =>
    Children.forEach(nodes, (filho) => {
      if (!isValidElement(filho)) return
      if (filho.type === 'option') {
        saida.push({
          value: filho.props.value ?? textoDe(filho.props.children),
          label: textoDe(filho.props.children),
          disabled: filho.props.disabled,
        })
      } else if (filho.props?.children) {
        percorrer(filho.props.children)
      }
    })
  percorrer(children)
  return saida
}

export default function SelectMenu({
  value,
  onChange,
  options,
  children,
  placeholder = 'Selecione…',
  disabled = false,
  buscavel,
  className = '',
  style,
  name,
  'aria-label': ariaLabel,
}) {
  const opcoes = useMemo(() => extrairOpcoes(options, children), [options, children])
  const [aberto, setAberto] = useState(false)
  const [busca, setBusca] = useState('')
  const [ativo, setAtivo] = useState(-1)
  const [caixa, setCaixa] = useState(null)
  const [paraCima, setParaCima] = useState(false)

  const triggerRef = useRef(null)
  const painelRef = useRef(null)
  const buscaRef = useRef(null)
  const listaId = useId()

  const comBusca = buscavel ?? opcoes.length > 7
  const selecionada = opcoes.find((o) => String(o.value) === String(value ?? ''))

  const filtradas = useMemo(() => {
    if (!busca.trim()) return opcoes
    const termo = semAcento(busca)
    return opcoes.filter((o) => semAcento(o.label).includes(termo))
  }, [opcoes, busca])

  const medir = useCallback(() => {
    const el = triggerRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const abaixo = window.innerHeight - r.bottom
    const acima = r.top
    const cima = abaixo < 280 && acima > abaixo
    setParaCima(cima)
    setCaixa({
      left: r.left,
      top: r.bottom + 6,
      bottom: window.innerHeight - r.top + 6,
      width: r.width,
      espaco: Math.max(160, (cima ? acima : abaixo) - 16),
    })
  }, [])

  useLayoutEffect(() => {
    if (!aberto) return
    medir()
    const onScroll = () => medir()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [aberto, medir])

  useEffect(() => {
    if (!aberto) return
    const onClique = (e) => {
      if (painelRef.current?.contains(e.target) || triggerRef.current?.contains(e.target)) return
      fechar()
    }
    document.addEventListener('mousedown', onClique)
    return () => document.removeEventListener('mousedown', onClique)
  }, [aberto])

  useEffect(() => {
    if (aberto && comBusca) buscaRef.current?.focus()
  }, [aberto, comBusca])

  // mantém a opção ativa visível durante a navegação por teclado
  useEffect(() => {
    if (!aberto || ativo < 0) return
    painelRef.current
      ?.querySelector(`[data-idx="${ativo}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [ativo, aberto])

  function abrir() {
    if (disabled) return
    const i = filtradas.findIndex((o) => String(o.value) === String(value ?? ''))
    setAtivo(i)
    setBusca('')
    setAberto(true)
  }

  function fechar(devolverFoco = false) {
    setAberto(false)
    setBusca('')
    setAtivo(-1)
    if (devolverFoco) triggerRef.current?.focus()
  }

  function escolher(opcao) {
    if (opcao?.disabled) return
    onChange?.({ target: { value: opcao ? opcao.value : '', name } })
    fechar(true)
  }

  function mover(passo) {
    if (!filtradas.length) return
    setAtivo((atual) => {
      let i = atual
      for (let n = 0; n < filtradas.length; n += 1) {
        i = (i + passo + filtradas.length) % filtradas.length
        if (!filtradas[i].disabled) return i
      }
      return atual
    })
  }

  function onKeyDown(e) {
    if (!aberto) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault()
        abrir()
      }
      return
    }

    switch (e.key) {
      case 'Escape':
        e.preventDefault()
        fechar(true)
        break
      case 'ArrowDown':
        e.preventDefault()
        mover(1)
        break
      case 'ArrowUp':
        e.preventDefault()
        mover(-1)
        break
      case 'Home':
        e.preventDefault()
        setAtivo(0)
        break
      case 'End':
        e.preventDefault()
        setAtivo(filtradas.length - 1)
        break
      case 'Enter':
        e.preventDefault()
        if (ativo >= 0) escolher(filtradas[ativo])
        break
      case 'Tab':
        fechar()
        break
      default:
        break
    }
  }

  const painel =
    aberto && caixa
      ? createPortal(
          <div
            ref={painelRef}
            className={`sel-panel${paraCima ? ' sel-panel-up' : ''}`}
            style={{
              left: caixa.left,
              width: caixa.width,
              maxHeight: caixa.espaco,
              ...(paraCima ? { bottom: caixa.bottom } : { top: caixa.top }),
            }}
            role="listbox"
            id={listaId}
            onKeyDown={onKeyDown}
          >
            {comBusca && (
              <div className="sel-search">
                <Search size={15} />
                <input
                  ref={buscaRef}
                  value={busca}
                  onChange={(e) => {
                    setBusca(e.target.value)
                    setAtivo(0)
                  }}
                  placeholder="Buscar…"
                  aria-label="Buscar opção"
                />
              </div>
            )}

            <div className="sel-list">
              {filtradas.length === 0 ? (
                <div className="sel-empty">Nada encontrado</div>
              ) : (
                filtradas.map((o, i) => {
                  const escolhida = String(o.value) === String(value ?? '')
                  return (
                    <button
                      type="button"
                      key={`${o.value}-${i}`}
                      data-idx={i}
                      role="option"
                      aria-selected={escolhida}
                      disabled={o.disabled}
                      className={`sel-opt${escolhida ? ' on' : ''}${i === ativo ? ' ativo' : ''}`}
                      onMouseEnter={() => setAtivo(i)}
                      onClick={() => escolher(o)}
                    >
                      <span className={o.conteudo ? undefined : 'truncate'}>{o.conteudo ?? o.label}</span>
                      {escolhida && <Check size={15} />}
                    </button>
                  )
                })
              )}
            </div>
          </div>,
          document.body,
        )
      : null

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className={`sel-trigger${aberto ? ' aberto' : ''}${selecionada?.conteudo ? ' com-conteudo' : ''} ${className}`}
        style={style}
        disabled={disabled}
        onClick={() => (aberto ? fechar() : abrir())}
        onKeyDown={onKeyDown}
        aria-haspopup="listbox"
        aria-expanded={aberto}
        aria-controls={aberto ? listaId : undefined}
        aria-label={ariaLabel}
      >
        <span className={selecionada?.conteudo ? undefined : `truncate${selecionada ? '' : ' sel-placeholder'}`}>
          {selecionada ? selecionada.conteudo ?? selecionada.label : placeholder}
        </span>
        <ChevronDown size={16} className="sel-chevron" />
      </button>
      {painel}
    </>
  )
}
