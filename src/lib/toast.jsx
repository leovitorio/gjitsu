import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react'

const ToastContext = createContext(null)

const ICONES = {
  ok: CheckCircle2,
  error: AlertTriangle,
  info: Info,
}

export function ToastProvider({ children }) {
  const [itens, setItens] = useState([])

  const remover = useCallback((id) => {
    setItens((atual) => atual.filter((t) => t.id !== id))
  }, [])

  const mostrar = useCallback((texto, tipo = 'ok', ms = 4000) => {
    const id = crypto.randomUUID()
    setItens((atual) => [...atual, { id, texto, tipo }])
    setTimeout(() => remover(id), ms)
  }, [remover])

  const valor = useMemo(
    () => ({
      toast: mostrar,
      sucesso: (t) => mostrar(t, 'ok'),
      erro: (t) => mostrar(t, 'error', 6000),
      info: (t) => mostrar(t, 'info'),
    }),
    [mostrar],
  )

  return (
    <ToastContext.Provider value={valor}>
      {children}
      <div className="toast-wrap" role="status" aria-live="polite">
        {itens.map((t) => {
          const Icone = ICONES[t.tipo] ?? Info
          return (
            <div key={t.id} className={`toast toast-${t.tipo}`} onClick={() => remover(t.id)}>
              <Icone size={17} />
              <span>{t.texto}</span>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast precisa estar dentro de <ToastProvider>')
  return ctx
}
