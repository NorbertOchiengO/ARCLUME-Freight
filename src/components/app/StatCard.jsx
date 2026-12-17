import { Link } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import { Skeleton } from './primitives.jsx'

const ACCENT = { default: 'bg-navy/5 text-navy-2', orange: 'bg-orange/15 text-orange-dark', green: 'bg-green-50 text-green-700', red: 'bg-red-50 text-red-700', amber: 'bg-amber-50 text-amber-700', blue: 'bg-blue-50 text-blue-700' }

/** Clickable KPI tile. Pass `to` to drill into the filtered records. */
export default function StatCard({ label, value, hint, icon: Icon, to, tone = 'default', loading }) {
  const inner = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate">{label}</p>
        {Icon && <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-sm ${ACCENT[tone]}`}><Icon size={18} aria-hidden="true" /></span>}
      </div>
      {loading ? <Skeleton className="mt-3 h-8 w-20" /> : <p className="mt-2 text-3xl font-extrabold tabular-nums tracking-tight text-navy">{value ?? '—'}</p>}
      <div className="mt-1 flex items-center justify-between text-xs text-slate"><span>{hint}</span>{to && <ArrowUpRight size={14} aria-hidden="true" className="opacity-0 transition-opacity group-hover:opacity-100" />}</div>
    </>
  )
  const cls = 'group block rounded-sm border border-line bg-white p-4 shadow-card'
  return to ? <Link to={to} className={`${cls} transition-shadow hover:border-navy-2/40 hover:shadow-md`} aria-label={`${label}: ${value ?? 'unavailable'}. View records`}>{inner}</Link> : <div className={cls}>{inner}</div>
}
