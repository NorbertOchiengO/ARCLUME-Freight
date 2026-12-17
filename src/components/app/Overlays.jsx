import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import Btn from './Btn.jsx'
import Field from './Field.jsx'

function useOverlay(open, onClose) {
  const ref = useRef(null)
  const prev = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    prev.current = document.activeElement
    const el = ref.current
    const focusables = () => el?.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') || []
    ;(focusables()[0] || el)?.focus()
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose() }
      if (e.key === 'Tab') { // keep focus inside the dialog
        const f = [...focusables()]
        if (!f.length) return
        const first = f[0]; const last = f[f.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; prev.current?.focus?.() }
  }, [open, onClose])
  return ref
}

export function Modal({ open, onClose, title, children, footer, size = 'md' }) {
  const ref = useOverlay(open, onClose)
  if (!open) return null
  const w = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' }[size]
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-navy/50" onClick={onClose} aria-hidden="true" />
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={`relative flex max-h-[92vh] w-full flex-col rounded-t-md bg-white shadow-2xl sm:rounded-sm ${w}`}>
        <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-4"><h2 className="text-lg font-bold text-navy">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-sm p-1.5 text-slate hover:bg-navy/5 hover:text-navy"><X size={18} /></button></div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-warm px-5 py-3">{footer}</div>}
      </div>
    </div>, document.body)
}

export function Drawer({ open, onClose, title, subtitle, children, width = 'max-w-2xl', footer }) {
  const ref = useOverlay(open, onClose)
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-navy/50" onClick={onClose} aria-hidden="true" />
      <aside ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={`relative flex h-full w-full flex-col bg-white shadow-2xl ${width}`}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4"><div className="min-w-0"><h2 className="truncate text-lg font-bold text-navy">{title}</h2>{subtitle && <p className="text-sm text-slate">{subtitle}</p>}</div>
          <button type="button" onClick={onClose} aria-label="Close panel" className="rounded-sm p-1.5 text-slate hover:bg-navy/5 hover:text-navy"><X size={18} /></button></div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-warm px-5 py-3">{footer}</div>}
      </aside>
    </div>, document.body)
}

/**
 * Confirmation with an optional required reason (used for cancellations, corrections, rejections, voids…).
 * `onConfirm(reason)` may be async; the dialog stays open and shows the error if it throws.
 */
export function ConfirmDialog({ open, onClose, title, message, confirmLabel = 'Confirm', tone = 'primary', reasonLabel, reasonRequired = true, minReason = 3, onConfirm }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { if (open) { setReason(''); setErr(''); setBusy(false) } }, [open])
  const needs = reasonLabel && reasonRequired && reason.trim().length < minReason
  async function go() {
    setBusy(true); setErr('')
    try { await onConfirm(reason.trim()); onClose() } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={title} size="sm"
      footer={<><Btn onClick={onClose} disabled={busy}>Cancel</Btn><Btn variant={tone === 'danger' ? 'danger' : 'primary'} onClick={go} loading={busy} disabled={needs}>{confirmLabel}</Btn></>}>
      {message && <div className="text-sm text-ink">{message}</div>}
      {reasonLabel && <Field as="textarea" label={reasonLabel} required={reasonRequired} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-4" />}
      {err && <p role="alert" className="mt-3 rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">{err}</p>}
    </Modal>
  )
}
