import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Trash2, X } from 'lucide-react'

/*
 * Confirmação em modal, no lugar do confirm() do navegador.
 * Uso:
 *   const confirmar = useConfirm()
 *   if (!(await confirmar({ titulo: '…', item: 'Nome' }))) return
 *
 * `digitar`: para o que não tem volta (excluir academia, filial), a pessoa
 * precisa escrever o nome antes de o botão liberar — um clique distraído não
 * apaga uma rede inteira. Maiúsculas, acentos e espaços sobrando não contam.
 */

const ConfirmContext = createContext(null)

const PADRAO = {
  titulo: 'Confirmar ação',
  mensagem: null,
  item: null,
  consequencias: [],
  confirmar: 'Confirmar',
  cancelar: 'Cancelar',
  tom: 'danger',
  icone: null,
  digitar: null,
}

// "Leon  Jiu-Jitsu " e "leon jiu-jitsu" são o mesmo nome para quem digita
const normalizar = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

export function ConfirmProvider({ children }) {
  const [estado, setEstado] = useState(null)
  const [texto, setTexto] = useState('')
  const resolveRef = useRef(null)
  const cancelarRef = useRef(null)
  const digitarRef = useRef(null)

  const confirmar = useCallback(
    (opcoes = {}) =>
      new Promise((resolve) => {
        resolveRef.current = resolve
        setTexto('')
        setEstado({ ...PADRAO, ...opcoes })
      }),
    [],
  )

  const responder = useCallback((valor) => {
    resolveRef.current?.(valor)
    resolveRef.current = null
    setEstado(null)
  }, [])

  useEffect(() => {
    if (!estado) return
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        responder(false)
      }
    }
    document.addEventListener('keydown', onKey)
    const anterior = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    // foco no botão seguro: evita apagar algo com um Enter distraído. Com
    // nome a digitar, o foco vai para o campo — o botão está travado mesmo
    const t = setTimeout(() => (estado.digitar ? digitarRef : cancelarRef).current?.focus(), 40)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = anterior
      clearTimeout(t)
    }
  }, [estado, responder])

  const Icone = estado?.icone ?? (estado?.tom === 'danger' ? Trash2 : AlertTriangle)
  const travado = Boolean(estado?.digitar) && normalizar(texto) !== normalizar(estado.digitar)

  return (
    <ConfirmContext.Provider value={confirmar}>
      {children}

      {estado &&
        createPortal(
          <div
            className="confirm-backdrop"
            onMouseDown={(e) => e.target === e.currentTarget && responder(false)}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-titulo"
          >
            <div className="confirm-card">
              <button className="confirm-fechar" onClick={() => responder(false)} aria-label="Fechar">
                <X size={17} />
              </button>

              <span className={`confirm-ico confirm-ico-${estado.tom}`}>
                <Icone size={23} />
              </span>

              <h3 id="confirm-titulo">{estado.titulo}</h3>

              {estado.item && <div className="confirm-item">{estado.item}</div>}

              {estado.mensagem && <p className="confirm-msg">{estado.mensagem}</p>}

              {estado.consequencias?.length > 0 && (
                <ul className="confirm-lista">
                  {estado.consequencias.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              )}

              {estado.digitar && (
                <label style={{ display: 'grid', gap: 6, width: '100%', textAlign: 'left' }}>
                  <span className="confirm-msg" style={{ margin: 0 }}>
                    Para confirmar, digite <b>{estado.digitar}</b>
                  </span>
                  <input
                    ref={digitarRef}
                    className="input"
                    value={texto}
                    onChange={(e) => setTexto(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !travado) {
                        e.preventDefault()
                        responder(true)
                      }
                    }}
                    placeholder={estado.digitar}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                  />
                </label>
              )}

              <div className="confirm-acoes">
                <button ref={cancelarRef} className="btn" onClick={() => responder(false)}>
                  {estado.cancelar}
                </button>
                <button
                  className={`btn ${estado.tom === 'danger' ? 'btn-destrutivo' : 'btn-primary'}`}
                  onClick={() => responder(true)}
                  disabled={travado}
                  title={travado ? `Digite "${estado.digitar}" para liberar` : undefined}
                >
                  {estado.confirmar}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </ConfirmContext.Provider>
  )
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext)
  if (!ctx) throw new Error('useConfirm precisa estar dentro de <ConfirmProvider>')
  return ctx
}
