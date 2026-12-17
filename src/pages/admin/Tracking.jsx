import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Radio, TriangleAlert } from 'lucide-react'
import { Alert, Badge, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton, Timeline } from '../../components/app/index.js'
import MapView from '../../components/app/MapView.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { liveFleet, subscribeFleet, tripEvents } from '../../services/tracking/trackingService.js'
import { EVENT_LABELS, SHIPMENT_STATUS } from '../../lib/status.js'
import { fmtRelative, fmtTime } from '../../lib/format.js'

const STALE_MIN = 10
const ageMin = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / 60000 : Infinity)

export default function Tracking() {
  const { data, loading, error, reload, setData } = useQuery(liveFleet, [])
  const [selected, setSelected] = useState(null)
  const [live, setLive] = useState(false)
  const [, tick] = useState(0)
  const reloadRef = useRef(reload)
  reloadRef.current = reload

  // Realtime: a new GPS point patches the vehicle in place; trip changes (start/finish) refetch the list.
  useEffect(() => {
    let off = () => {}
    try {
      off = subscribeFleet({
        onPoint: (p) => setData((rows) => (rows || []).map((r) => (r.trip_id === p.trip_id ? { ...r, last_lat: p.lat, last_lng: p.lng, last_accuracy_m: p.accuracy_m, last_ping_at: p.recorded_at } : r))),
        onTripChange: () => reloadRef.current(),
        onEvent: (e) => setEvents((ev) => (ev && ev.some((x) => x.id === e.id) ? ev : ev ? [...ev, e] : ev)),
      })
      setLive(true)
    } catch { setLive(false) }
    const t = setInterval(() => tick((n) => n + 1), 30000) // refresh "last seen" ages
    return () => { off(); clearInterval(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const rows = data || []
  const sel = rows.find((r) => r.trip_id === selected) || null
  const [events, setEvents] = useState(null)
  useEffect(() => {
    setEvents(null)
    if (!selected) return
    let ok = true
    tripEvents(selected).then((e) => ok && setEvents(e)).catch(() => ok && setEvents([]))
    return () => { ok = false }
  }, [selected])

  const markers = useMemo(() => {
    const out = rows.filter((r) => r.last_lat != null).map((r) => ({
      id: r.trip_id, lat: r.last_lat, lng: r.last_lng, tone: ageMin(r.last_ping_at) > STALE_MIN ? 'slate' : r.trip_id === selected ? 'orange' : 'navy', text: '▶',
      label: `${r.registration_number} · ${r.driver_name}`, onClick: () => setSelected(r.trip_id),
    }))
    if (sel) (sel.shipments || []).forEach((s) => { if (s.dest_lat != null) out.push({ id: s.id, lat: s.dest_lat, lng: s.dest_lng, tone: 'green', text: '●', label: `${s.reference} → ${s.destination}` }) })
    return out
  }, [rows, sel, selected])
  const line = Array.isArray(sel?.route_geometry) ? sel.route_geometry : undefined
  const onFit = useCallback(() => {}, [])
  void onFit

  return (
    <>
      <PageHeader title="Live tracking" eyebrow="Operations" subtitle="Vehicles on an active journey. Positions only exist while a driver has an authorised trip running."
        actions={<Badge tone={live ? 'green' : 'slate'} dot>{live ? 'Realtime connected' : 'Realtime unavailable'}</Badge>} />
      <Alert tone="info" className="mb-4" title="How tracking works">
        Positions come from the driver’s phone while the app is open on an active trip. Browsers and phones can pause location access when the screen is locked or the app is in the background, so gaps are normal.
        Where the last position is older than {STALE_MIN} minutes the vehicle is shown grey and flagged; journey events (checkpoints, delays, arrivals) continue to be recorded as a fallback.
      </Alert>
      {error ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
          <Card padded={false} className="max-h-[36rem] overflow-y-auto">
            <div className="border-b border-line p-4"><p className="font-bold text-navy">{rows.length} active journey{rows.length === 1 ? '' : 's'}</p></div>
            {loading && !rows.length ? <div className="space-y-3 p-4"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
              : rows.length === 0 ? <EmptyState icon={Radio} title="No vehicles on the road" text="When a driver starts a journey it will appear here." />
              : (
                <ul className="divide-y divide-line">
                  {rows.map((r) => {
                    const stale = ageMin(r.last_ping_at) > STALE_MIN
                    return (
                      <li key={r.trip_id}>
                        <button type="button" onClick={() => setSelected(r.trip_id === selected ? null : r.trip_id)} aria-pressed={r.trip_id === selected}
                          className={`block w-full p-4 text-left hover:bg-warm ${r.trip_id === selected ? 'bg-orange/10' : ''}`}>
                          <div className="flex items-center justify-between gap-2"><span className="font-semibold text-navy">{r.registration_number}</span><span className="text-xs text-slate">{r.assignment_reference}</span></div>
                          <p className="text-sm">{r.driver_name}</p>
                          <p className={`mt-1 flex items-center gap-1 text-xs ${stale ? 'font-semibold text-amber-800' : 'text-slate'}`}>
                            {stale && <TriangleAlert size={13} aria-hidden="true" />}
                            {r.last_ping_at ? `Last seen ${fmtRelative(r.last_ping_at)}` : 'No position received yet'}{stale && r.last_ping_at ? ' — may be backgrounded' : ''}
                          </p>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
          </Card>
          <div className="space-y-4">
            <MapView markers={markers} line={line} height={420} ariaLabel="Live fleet map" fit={!selected} />
            {sel && (
              <Card>
                <CardHeader title={`${sel.registration_number} · ${sel.driver_name}`} subtitle={`${sel.trip_reference} · started ${fmtTime(sel.started_at)} · ${sel.route_name || 'No route'}`} />
                {sel.last_accuracy_m != null && <p className="mb-3 text-xs text-slate">Position accuracy ±{Math.round(sel.last_accuracy_m)} m</p>}
                <h3 className="mb-2 text-sm font-bold text-navy">Shipments</h3>
                <ul className="mb-5 space-y-1.5 text-sm">
                  {(sel.shipments || []).map((s) => <li key={s.id} className="flex flex-wrap items-center gap-2"><Link className="font-semibold underline" to={`/admin/shipments/${s.id}`}>{s.reference}</Link><span className="text-slate">{s.destination}</span><Badge tone={SHIPMENT_STATUS[s.status]?.tone}>{SHIPMENT_STATUS[s.status]?.label || s.status}</Badge></li>)}
                </ul>
                <h3 className="mb-2 text-sm font-bold text-navy">Journey events</h3>
                {events === null ? <Skeleton className="h-16" /> : (
                  <Timeline empty="No events recorded yet." items={[...events].reverse().map((e) => ({ id: e.id, title: EVENT_LABELS[e.event_type] || e.event_type, at: e.occurred_at, meta: e.cause ? `Cause: ${e.cause.replace(/_/g, ' ')}` : undefined, body: e.note }))} />
                )}
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  )
}
