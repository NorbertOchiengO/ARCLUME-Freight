import { useState } from 'react'
import { useDriverBundle } from '../../hooks/useDriverBundle.js'
import { fmtDate } from '../../lib/format.js'
import { DOC_STATUS_VIEW, DOC_TYPES, docStatusKey } from '../../lib/status.js'
import { EmptyState, ErrorState, Skeleton, StatusBadge } from '../../components/app/index.js'
import { Big, StaleNote } from './ui.jsx'
import DocumentView from './DocumentView.jsx'
import { signGate } from './docGate.js'

/** Every document issued to this driver: open one to read it, sign it (where it needs the driver's signature) and see the signatures on it. */
export default function Documents() {
  const b = useDriverBundle()
  const [viewId, setViewId] = useState(null)
  if (b.error) return <ErrorState error={b.error} onRetry={b.reload} />
  if (!b.data) return <Skeleton className="h-40" />
  const docs = b.data.documents
  const runFor = (d) => b.data.assignments.find((a) => a.id === d.assignment_id || a.shipments.some((s) => s.id === d.shipment_id))
  const open = docs.find((d) => d.id === viewId)
  return (
    <>
      <Big>My documents</Big><StaleNote stale={b.stale} savedAt={b.savedAt} />
      {docs.length === 0 ? <EmptyState title="No documents yet" text="Documents dispatch issues to you appear here." /> : (
        <ul className="space-y-2">{docs.map((d) => { const g = signGate(d, runFor(d)); return (
          <li key={d.id}><button type="button" onClick={() => setViewId(d.id)} className="block w-full rounded-sm border border-line bg-white p-3 text-left shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-navy">{DOC_TYPES[d.doc_type]} <span className="font-mono text-xs text-slate">{d.reference}</span></span><StatusBadge status={docStatusKey(d)} map={DOC_STATUS_VIEW} /></div>
            <p className="mt-1 text-xs text-slate">Issued {fmtDate(d.issued_at)}{g.can ? ' · needs your signature' : ''}</p>
          </button></li>) })}</ul>)}
      {open && <DocumentView doc={open} run={runFor(open)} gate={signGate(open, runFor(open))} onClose={() => setViewId(null)} onChanged={() => b.reload()} />}
    </>
  )
}
