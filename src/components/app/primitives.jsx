import { useId } from 'react'
import { CircleAlert, Inbox, Search, X } from 'lucide-react'
import Btn from './Btn.jsx'

export function Card({ children, className = '', padded = true, as: Tag = 'section', ...rest }) {
  return <Tag className={`rounded-sm border border-line bg-white shadow-card ${padded ? 'p-4 sm:p-5' : ''} ${className}`} {...rest}>{children}</Tag>
}
export function CardHeader({ title, subtitle, actions, className = '' }) {
  return (
    <div className={`mb-4 flex flex-wrap items-start justify-between gap-3 ${className}`}>
      <div className="min-w-0"><h2 className="text-base font-bold text-navy">{title}</h2>{subtitle && <p className="mt-0.5 text-sm text-slate">{subtitle}</p>}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function PageHeader({ title, subtitle, actions, eyebrow, back }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {back}
        {eyebrow && <p className="text-xs font-semibold uppercase tracking-[0.16em] text-orange-dark">{eyebrow}</p>}
        <h1 className="text-2xl font-extrabold tracking-tight text-navy sm:text-[1.75rem]">{title}</h1>
        {subtitle && <p className="mt-1 max-w-3xl text-sm text-slate">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

const TONES = {
  slate: 'bg-slate-100 text-slate-700 ring-slate-200', blue: 'bg-blue-50 text-blue-800 ring-blue-200', indigo: 'bg-indigo-50 text-indigo-800 ring-indigo-200',
  orange: 'bg-orange/15 text-orange-dark ring-orange/30', teal: 'bg-teal-50 text-teal-800 ring-teal-200', green: 'bg-green-50 text-green-800 ring-green-200',
  red: 'bg-red-50 text-red-800 ring-red-200', amber: 'bg-amber-50 text-amber-900 ring-amber-200',
}
export function Badge({ tone = 'slate', children, dot = false, className = '' }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${TONES[tone] || TONES.slate} ${className}`}>
      {dot && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}
/** status = value, map = one of the maps in lib/status.js */
export function StatusBadge({ status, map, dot = true }) {
  const m = map?.[status]
  return <Badge tone={m?.tone || 'slate'} dot={dot}>{m?.label || String(status ?? '—').replace(/_/g, ' ')}</Badge>
}

export function Spinner({ className = '' }) {
  return <span role="status" aria-label="Loading" className={`inline-block h-5 w-5 animate-spin rounded-full border-2 border-line border-t-orange ${className}`} />
}
export function Skeleton({ className = '' }) { return <div aria-hidden="true" className={`animate-pulse rounded-sm bg-slate-200/70 ${className}`} /> }
export function SkeletonRows({ rows = 5, cols = 4 }) {
  return (
    <div role="status" aria-label="Loading" className="space-y-3 p-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex gap-4">{Array.from({ length: cols }).map((__, j) => <Skeleton key={j} className="h-5 flex-1" />)}</div>
      ))}
    </div>
  )
}

export function EmptyState({ icon: Icon = Inbox, title, text, action }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-full bg-navy/5 text-navy-2"><Icon size={26} strokeWidth={1.5} aria-hidden="true" /></span>
      <p className="mt-4 font-semibold text-navy">{title}</p>
      {text && <p className="mt-1 max-w-sm text-sm text-slate">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}
export function ErrorState({ error, onRetry, compact = false }) {
  return (
    <div role="alert" className={`flex flex-col items-center text-center ${compact ? 'p-4' : 'px-6 py-12'}`}>
      <CircleAlert size={compact ? 22 : 30} className="text-red-700" aria-hidden="true" />
      <p className="mt-3 font-semibold text-navy">Couldn’t load this</p>
      <p className="mt-1 max-w-md text-sm text-slate">{error?.message || 'Something went wrong.'}</p>
      {onRetry && <Btn size="sm" className="mt-4" onClick={onRetry}>Try again</Btn>}
    </div>
  )
}

export function Avatar({ name = '', url, size = 36 }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?'
  return url
    ? <img src={url} alt="" width={size} height={size} className="rounded-full object-cover" style={{ width: size, height: size }} />
    : <span aria-hidden="true" className="grid shrink-0 place-items-center rounded-full bg-navy text-xs font-bold text-white" style={{ width: size, height: size }}>{initials}</span>
}

/** Definition list in a responsive grid. items: [[label, value]] */
export function Dl({ items, cols = 2, className = '' }) {
  const grid = cols === 3 ? 'sm:grid-cols-2 lg:grid-cols-3' : cols === 1 ? '' : 'sm:grid-cols-2'
  return (
    <dl className={`grid gap-x-6 gap-y-4 ${grid} ${className}`}>
      {items.filter(Boolean).map(([k, v]) => (
        <div key={k} className="min-w-0"><dt className="text-xs font-semibold uppercase tracking-[0.12em] text-slate">{k}</dt><dd className="mt-1 break-words text-sm font-medium text-ink">{v === null || v === undefined || v === '' ? '—' : v}</dd></div>
      ))}
    </dl>
  )
}

export function Tabs({ tabs, value, onChange, className = '' }) {
  return (
    <div role="tablist" className={`flex gap-1 overflow-x-auto border-b border-line ${className}`}>
      {tabs.map((t) => {
        const active = t.value === value
        return (
          <button key={t.value} role="tab" type="button" aria-selected={active} onClick={() => onChange(t.value)}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${active ? 'border-orange text-navy' : 'border-transparent text-slate hover:text-navy'}`}>
            {t.label}{t.count !== undefined && <span className="ml-2 rounded-full bg-slate-100 px-1.5 py-0.5 text-[0.6875rem] text-slate-700">{t.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Filter chips (single select). options: [{value,label,count?}] */
export function Chips({ options, value, onChange, label }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const active = (value ?? '') === o.value
        return (
          <button key={o.value} type="button" aria-pressed={active} onClick={() => onChange(o.value)}
            className={`rounded-full border px-3 py-1 text-sm font-medium transition-colors ${active ? 'border-navy bg-navy text-white' : 'border-slate-300 bg-white text-ink hover:border-navy'}`}>
            {o.label}{o.count !== undefined && <span className={`ml-1.5 text-xs ${active ? 'text-white/70' : 'text-slate'}`}>{o.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

export function SearchInput({ value, onChange, placeholder = 'Search…', className = '' }) {
  const id = useId()
  return (
    <div className={`relative ${className}`}>
      <label htmlFor={id} className="sr-only">{placeholder}</label>
      <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate" aria-hidden="true" />
      <input id={id} type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="min-h-10 w-full rounded-sm border border-slate-300 bg-white pl-9 pr-8 text-sm placeholder:text-slate/70 focus:border-navy-2 focus-visible:outline-offset-0" />
      {value && <button type="button" onClick={() => onChange('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-slate hover:text-navy"><X size={14} /></button>}
    </div>
  )
}

export function Pagination({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (total <= pageSize) return null
  const from = (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm text-slate">
      <p>Showing <strong className="text-ink">{from}–{to}</strong> of <strong className="text-ink">{total}</strong></p>
      <div className="flex items-center gap-2">
        <Btn size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Btn>
        <span aria-current="page">Page {page} / {pages}</span>
        <Btn size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Btn>
      </div>
    </nav>
  )
}

export function Alert({ tone = 'info', title, children, className = '' }) {
  const t = { info: 'border-navy-2 bg-white', warning: 'border-amber-500 bg-amber-50', error: 'border-red-600 bg-red-50', success: 'border-green-600 bg-green-50' }[tone]
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-sm border-l-4 px-4 py-3 text-sm ${t} ${className}`}>
      {title && <p className="font-semibold text-navy">{title}</p>}
      <div className="text-ink">{children}</div>
    </div>
  )
}
