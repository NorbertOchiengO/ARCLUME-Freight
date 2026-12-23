import { Link } from 'react-router-dom'
import { useDriverBundle } from '../../hooks/useDriverBundle.js'
import { fmtDateTime } from '../../lib/format.js'
import { ASSIGNMENT_STATUS, DRIVER_RESPONSE } from '../../lib/status.js'
import { EmptyState, ErrorState, Skeleton, StatusBadge } from '../../components/app/index.js'
import { Big, StaleNote } from './ui.jsx'

export default function Assignments() {
  const b = useDriverBundle()
  if (b.error) return <ErrorState error={b.error} onRetry={b.reload} />
  if (!b.data) return <Skeleton className="h-40" />
  const rows = b.data.assignments
  return (
    <>
      <Big>My runs</Big><Link to="/driver/documents" className="-mt-2 mb-4 inline-block text-sm font-semibold text-navy-2 underline">My documents</Link><StaleNote stale={b.stale} savedAt={b.savedAt} />
      {rows.length === 0 ? <EmptyState title="No runs yet" text="Runs assigned to you by dispatch appear here." /> : (
        <ul className="space-y-3">{rows.map((a) => (
          <li key={a.id}><Link to={`/driver/assignments/${a.id}`} className="block rounded-sm border border-line bg-white p-4 shadow-card">
            <div className="flex items-center justify-between"><span className="font-bold text-navy">{a.reference}</span><div className="flex items-center gap-2">{['planned', 'confirmed'].includes(a.status) && a.driver_response && a.driver_response !== 'accepted' && <StatusBadge status={a.driver_response} map={DRIVER_RESPONSE} />}<StatusBadge status={a.status} map={ASSIGNMENT_STATUS} /></div></div>
            <p className="mt-1 text-sm text-slate">{fmtDateTime(a.scheduled_start)} → {fmtDateTime(a.scheduled_end)}</p>
            <p className="mt-1 text-sm">{a.vehicle?.registration} · {a.route?.name || `${a.shipments[0]?.origin_name} → ${a.shipments.at(-1)?.destination_name}`}</p>
          </Link></li>))}</ul>)}
    </>
  )
}
