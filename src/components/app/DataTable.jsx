import { Card, EmptyState, ErrorState, Pagination, SkeletonRows } from './primitives.jsx'

/**
 * columns: [{ key, header, render?(row), className?, hideOnMobile?, align? }]
 * On small screens rows collapse to labelled cards (`mobileTitle` picks the heading column).
 */
export default function DataTable({ columns, rows, loading, error, onRetry, empty, onRowClick, rowKey = 'id', page, pageSize, total, onPage, mobileTitle, caption, toolbar, rowClass }) {
  const body = () => {
    if (error) return <ErrorState error={error} onRetry={onRetry} />
    if (loading && !rows?.length) return <SkeletonRows rows={6} cols={Math.min(columns.length, 5)} />
    if (!rows?.length) return empty || <EmptyState title="Nothing here yet" />
    return (
      <>
        <div className={`hidden overflow-x-auto md:block ${loading ? 'opacity-60 transition-opacity' : ''}`}>
          <table className="w-full min-w-[640px] text-left text-sm">
            {caption && <caption className="sr-only">{caption}</caption>}
            <thead className="border-b border-line bg-warm text-xs uppercase tracking-[0.08em] text-slate">
              <tr>{columns.map((c) => <th key={c.key} scope="col" className={`px-4 py-3 font-semibold ${c.align === 'right' ? 'text-right' : ''} ${c.className || ''}`}>{c.header}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r[rowKey]} className={`${onRowClick ? 'cursor-pointer hover:bg-warm focus-within:bg-warm' : ''} ${rowClass ? rowClass(r) : ''}`}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}>
                  {columns.map((c, i) => (
                    <td key={c.key} className={`px-4 py-3 align-middle ${c.align === 'right' ? 'text-right tabular-nums' : ''} ${c.className || ''}`}>
                      {onRowClick && i === 0
                        ? <button type="button" onClick={(e) => { e.stopPropagation(); onRowClick(r) }} className="text-left font-semibold text-navy hover:underline">{c.render ? c.render(r) : r[c.key]}</button>
                        : c.render ? c.render(r) : (r[c.key] ?? '—')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="divide-y divide-line md:hidden">
          {rows.map((r) => {
            const main = columns.find((c) => c.key === (mobileTitle || columns[0].key))
            return (
              <li key={r[rowKey]} className={onRowClick ? 'active:bg-warm' : ''}>
                <div className="space-y-2 p-4" onClick={onRowClick ? () => onRowClick(r) : undefined} role={onRowClick ? 'button' : undefined} tabIndex={onRowClick ? 0 : undefined}
                  onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(r) } : undefined}>
                  <div className="font-semibold text-navy">{main.render ? main.render(r) : r[main.key]}</div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                    {columns.filter((c) => c !== main && !c.hideOnMobile).map((c) => (
                      <div key={c.key} className="min-w-0"><dt className="text-[0.6875rem] uppercase tracking-wide text-slate">{c.header}</dt><dd className="truncate">{c.render ? c.render(r) : (r[c.key] ?? '—')}</dd></div>
                    ))}
                  </dl>
                </div>
              </li>
            )
          })}
        </ul>
      </>
    )
  }
  return (
    <Card padded={false} className="overflow-hidden">
      {toolbar && <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">{toolbar}</div>}
      <div aria-busy={loading ? 'true' : 'false'}>{body()}</div>
      {onPage && total > 0 && <Pagination page={page} pageSize={pageSize} total={total} onPage={onPage} />}
    </Card>
  )
}
