// Small shared pieces for the mobile driver screens.
import { CloudOff } from 'lucide-react'
import { fmtRelative } from '../../lib/format.js'

export const Big = ({ children, className = '' }) => <h1 className={`mb-4 text-2xl font-extrabold tracking-tight text-navy ${className}`}>{children}</h1>
export const Section = ({ title, children, action }) => (
  <section className="mb-6"><div className="mb-2 flex items-center justify-between"><h2 className="text-sm font-bold uppercase tracking-[0.12em] text-slate">{title}</h2>{action}</div>{children}</section>
)
export function StaleNote({ stale, savedAt }) {
  if (!stale) return null
  return <p role="status" className="mb-4 flex items-center gap-2 rounded-sm bg-amber-50 px-3 py-2 text-sm text-amber-900"><CloudOff size={16} aria-hidden="true" />Showing the copy saved {fmtRelative(savedAt)}. It may be out of date.</p>
}
export const Row = ({ label, value }) => value ? <div className="flex justify-between gap-4 py-1.5 text-sm"><span className="text-slate">{label}</span><span className="text-right font-medium text-ink">{value}</span></div> : null
