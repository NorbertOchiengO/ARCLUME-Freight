import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react'

const ToastCtx = createContext(null)
const ICONS = { success: CircleCheck, error: CircleAlert, info: Info, warning: TriangleAlert }
const TONES = {
  success: 'border-green-600 bg-green-50 text-green-900',
  error: 'border-red-600 bg-red-50 text-red-900',
  info: 'border-navy-2 bg-white text-ink',
  warning: 'border-amber-500 bg-amber-50 text-amber-900',
}

export function ToastProvider({ children }) {
  const [items, setItems] = useState([])
  const idRef = useRef(0)
  const dismiss = useCallback((id) => setItems((xs) => xs.filter((x) => x.id !== id)), [])
  const push = useCallback((type, message, opts = {}) => {
    const id = ++idRef.current
    setItems((xs) => [...xs.slice(-3), { id, type, message, title: opts.title }])
    if (opts.duration !== 0) setTimeout(() => dismiss(id), opts.duration ?? (type === 'error' ? 7000 : String(message).length > 80 ? 15000 : 4500))
    return id
  }, [dismiss])
  const api = useMemo(() => ({
    success: (m, o) => push('success', m, o), error: (m, o) => push('error', m?.message || m, o), info: (m, o) => push('info', m, o), warning: (m, o) => push('warning', m, o), dismiss,
  }), [push, dismiss])

  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex flex-col items-center gap-2 p-4 sm:items-end" role="region" aria-label="Notifications" aria-live="polite">
        {items.map((t) => {
          const Icon = ICONS[t.type]
          return (
            <div key={t.id} className={`pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-sm border-l-4 px-4 py-3 text-sm shadow-lg ${TONES[t.type]}`} role={t.type === 'error' ? 'alert' : 'status'}>
              <Icon size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">{t.title && <p className="font-semibold">{t.title}</p>}<p className="break-words">{t.message}</p></div>
              <button type="button" onClick={() => dismiss(t.id)} className="shrink-0 rounded-sm p-0.5 hover:bg-black/5" aria-label="Dismiss notification"><X size={16} /></button>
            </div>
          )
        })}
      </div>
    </ToastCtx.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastCtx)
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>')
  return ctx
}
