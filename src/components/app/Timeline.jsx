import { fmtDateTime } from '../../lib/format.js'

/** Vertical timeline. items: [{id, title, meta?, at?, tone?, body?}] */
export default function Timeline({ items, empty = 'No history yet.' }) {
  if (!items?.length) return <p className="text-sm text-slate">{empty}</p>
  return (
    <ol className="relative ml-2 border-l-2 border-line">
      {items.map((it, i) => (
        <li key={it.id ?? i} className="relative pb-5 pl-6 last:pb-0">
          <span aria-hidden="true" className={`absolute -left-[7px] top-1.5 h-3 w-3 rounded-full border-2 border-white ${i === 0 ? 'bg-orange' : 'bg-navy-2'}`} />
          <p className="text-sm font-semibold text-navy">{it.title}</p>
          {(it.at || it.meta) && <p className="text-xs text-slate">{it.at && <time dateTime={it.at}>{fmtDateTime(it.at)}</time>}{it.at && it.meta && ' · '}{it.meta}</p>}
          {it.body && <p className="mt-1 text-sm text-ink">{it.body}</p>}
        </li>
      ))}
    </ol>
  )
}
