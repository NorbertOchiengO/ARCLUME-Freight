import { useMemo, useState } from 'react'
import { MapPin, Plus, Search, Trash2 } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { cancelRoute, getRoute, listRoutes, saveRoute } from '../../services/routes/routesService.js'
import { listVehicles } from '../../services/vehicles/vehiclesService.js'
import { planRoute } from '../../services/routes/routingProvider.js'
import { geocodingEnabled, searchPlace } from '../../services/routes/geocoder.js'
import { fmtDateTime, fmtDuration, fmtKm, titleCase } from '../../lib/format.js'
import { Alert, Badge, Btn, ConfirmDialog, DataTable, EmptyState, Field, FormGrid, Modal, PageHeader, Spinner } from '../../components/app/index.js'
import MapView from '../../components/app/MapView.jsx'

const STATUS_TONE = { draft: 'slate', planned: 'blue', active: 'orange', completed: 'green', cancelled: 'slate' }
const STOP_TYPES = ['pickup', 'delivery', 'waypoint', 'rest']

/** target: 'origin' | 'dest' | stop index. Clicking the map sets coordinates for the chosen target. */
function Editor({ routeId, onClose, onSaved }) {
  const existing = useQuery(() => (routeId ? getRoute(routeId) : Promise.resolve(null)), [routeId])
  const { busy, run } = useAction()
  const [f, setF] = useState(null)
  const [stops, setStops] = useState([])
  const [target, setTarget] = useState('origin')
  const [plan, setPlan] = useState(null)
  const [vehicleId, setVehicleId] = useState('')
  const vehicles = useQuery(() => listVehicles({ pageSize: 100 }).then((r) => r.data), [])
  const [planning, setPlanning] = useState(false)
  const [q, setQ] = useState('')
  const [hits, setHits] = useState([])
  const [searchErr, setSearchErr] = useState('')

  const base = { name: '', origin_name: '', origin_lat: '', origin_lng: '', destination_name: '', dest_lat: '', dest_lng: '', distance_km: '', est_duration_min: '', geometry: null, routing_provider: 'manual', delivery_instructions: '', status: 'draft' }
  if (!f && (!routeId || existing.data)) { const { stops: s = [], ...rest } = existing.data || {}; setF({ ...base, ...rest }); setStops(s) }

  const num = (x) => (x === '' || x === null || x === undefined ? null : Number(x))
  const points = useMemo(() => {
    if (!f) return []
    const p = []
    if (num(f.origin_lat) !== null) p.push({ lat: num(f.origin_lat), lng: num(f.origin_lng), name: 'Origin' })
    stops.forEach((s) => { if (num(s.lat) !== null) p.push({ lat: num(s.lat), lng: num(s.lng), name: s.name }) })
    if (num(f.dest_lat) !== null) p.push({ lat: num(f.dest_lat), lng: num(f.dest_lng), name: 'Destination' })
    return p
  }, [f, stops])

  if (!f) return <Modal open onClose={onClose} title="Route"><div className="grid place-items-center py-10"><Spinner /></div></Modal>

  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value, ...(['origin_lat', 'origin_lng', 'dest_lat', 'dest_lng'].includes(k) ? { geometry: null } : {}) }))
  const apply = ({ lat, lng, name }) => {
    const r = (n) => Math.round(n * 1e6) / 1e6
    if (target === 'origin') setF((x) => ({ ...x, origin_lat: r(lat), origin_lng: r(lng), origin_name: x.origin_name || name || '', geometry: null }))
    else if (target === 'dest') setF((x) => ({ ...x, dest_lat: r(lat), dest_lng: r(lng), destination_name: x.destination_name || name || '', geometry: null }))
    else setStops((xs) => xs.map((s, i) => (i === target ? { ...s, lat: r(lat), lng: r(lng), name: s.name || name || '' } : s)))
    setPlan(null)
  }
  async function doSearch() {
    setSearchErr('')
    try { setHits(await searchPlace(q)) } catch (e) { setSearchErr(e.message) }
  }
  async function doPlan() {
    setPlanning(true)
    try {
      const r = await planRoute(points, { vehicleId, fromVehiclePosition: !!vehicleId })
      setPlan(r)
      setF((x) => ({ ...x, distance_km: r.distance_km, est_duration_min: r.duration_min, geometry: r.geometry, routing_provider: r.provider }))
    } catch (e) { setPlan({ error: e.message }) } finally { setPlanning(false) }
  }
  async function submit(e) {
    e.preventDefault()
    if (await run(() => saveRoute({ ...f, status: f.status === 'draft' && f.geometry ? 'planned' : f.status }, stops), { success: 'Route saved' })) { onSaved(); onClose() }
  }
  const markers = [
    ...(num(f.origin_lat) !== null ? [{ lat: num(f.origin_lat), lng: num(f.origin_lng), label: `Origin: ${f.origin_name}`, tone: 'green', text: 'A' }] : []),
    ...stops.filter((s) => num(s.lat) !== null).map((s, i) => ({ lat: num(s.lat), lng: num(s.lng), label: s.name || `Stop ${i + 1}`, tone: 'blue', text: String(i + 1) })),
    ...(num(f.dest_lat) !== null ? [{ lat: num(f.dest_lat), lng: num(f.dest_lng), label: `Destination: ${f.destination_name}`, tone: 'red', text: 'B' }] : []),
  ]
  const valid = f.name.trim() && f.origin_name.trim() && f.destination_name.trim()
  const targets = [['origin', 'Origin'], ...stops.map((s, i) => [i, `Stop ${i + 1}`]), ['dest', 'Destination']]
  return (
    <Modal open onClose={onClose} size="xl" title={routeId ? `Edit ${f.name}` : 'New route'} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="route-form" loading={busy} disabled={!valid}>Save route</Btn></>}>
      <form id="route-form" onSubmit={submit} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="space-y-4">
          <FormGrid cols={1}>
            <Field label="Route name" required value={f.name} onChange={set('name')} />
            <Field label="Origin" required value={f.origin_name} onChange={set('origin_name')} />
            <Field label="Destination" required value={f.destination_name} onChange={set('destination_name')} />
          </FormGrid>
          <div>
            <div className="mb-2 flex items-center justify-between"><p className="text-sm font-semibold text-navy">Stops</p>
              <Btn size="sm" icon={Plus} onClick={() => { setStops((s) => [...s, { stop_type: 'waypoint', name: '', lat: '', lng: '' }]); setTarget(stops.length) }}>Add stop</Btn></div>
            {stops.length === 0 ? <p className="text-sm text-slate">No intermediate stops.</p> : <ul className="space-y-2">{stops.map((s, i) => (
              <li key={i} className="flex gap-2 rounded-sm border border-line p-2">
                <Field aria-label={`Stop ${i + 1} name`} placeholder={`Stop ${i + 1} name`} className="flex-1" value={s.name} onChange={(e) => setStops((xs) => xs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <select aria-label={`Stop ${i + 1} type`} value={s.stop_type} onChange={(e) => setStops((xs) => xs.map((x, j) => (j === i ? { ...x, stop_type: e.target.value } : x)))} className="rounded-sm border border-slate-300 bg-white px-1 text-sm">{STOP_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</select>
                <Btn variant="danger-outline" aria-label={`Remove stop ${i + 1}`} icon={Trash2} onClick={() => { setStops((xs) => xs.filter((_, j) => j !== i)); setTarget('origin'); setPlan(null) }} />
              </li>))}</ul>}
          </div>
          <Field as="textarea" label="Delivery instructions" value={f.delivery_instructions || ''} onChange={set('delivery_instructions')} />
          <div className="rounded-sm border border-line bg-warm p-3 text-sm">
            <p className="font-semibold text-navy">Distance & time</p>
            <p>{f.distance_km ? `${fmtKm(f.distance_km)} · ${fmtDuration(f.est_duration_min)}` : 'Not planned yet'}{f.routing_provider && f.distance_km ? <Badge className="ml-2" tone={f.routing_provider === 'estimate' ? 'amber' : 'green'}>{f.routing_provider === 'estimate' ? 'Estimate only' : f.routing_provider}</Badge> : null}</p>
            <Field as="select" label="Plan for vehicle (optional)" value={vehicleId} onChange={(e) => { setVehicleId(e.target.value); setPlan(null) }}
              options={[{ value: '', label: 'No vehicle: generic route' }, ...(vehicles.data || []).map((v) => ({ value: v.id, label: `${v.registration_number}${v.make ? ` · ${v.make}` : ''}` }))]}
              hint="Truck-aware providers use the vehicle's recorded weight, height and axles." />
            {plan?.note && <p className="mt-1 text-xs text-amber-900">{plan.note}</p>}
            {plan?.restrictions_note && <p className="mt-1 text-xs text-amber-900">{plan.restrictions_note}</p>}
            {plan?.truck_aware && <p className="mt-1 text-xs text-slate">Truck-aware route. Used: {plan.vehicle_params_used.join(', ') || 'no vehicle data'}. {plan.vehicle_params_missing.length ? `Not known: ${plan.vehicle_params_missing.join(', ')} (not sent).` : ''}</p>}
            {plan?.deadhead && (plan.deadhead.available
              ? <p className="mt-1 text-xs text-slate">Empty leg to the first stop: {fmtKm(plan.deadhead.distance_km)} · {fmtDuration(plan.deadhead.duration_min)} from the last recorded position ({fmtDateTime(plan.deadhead.position_as_of)}).</p>
              : <p className="mt-1 text-xs text-slate">Empty leg: {plan.deadhead.reason}</p>)}{plan?.error && <p className="mt-1 text-xs text-red-700">{plan.error}</p>}
            <Btn size="sm" className="mt-2" icon={MapPin} loading={planning} disabled={points.length < 2} onClick={doPlan}>Plan route</Btn>
            {points.length < 2 && <p className="mt-1 text-xs text-slate">Set origin and destination on the map to plan.</p>}
          </div>
        </div>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Click the map to set">
            <span className="text-sm text-slate">Click map to set:</span>
            {targets.map(([k, l]) => <Btn key={String(k)} size="sm" variant={target === k ? 'secondary' : 'outline'} onClick={() => setTarget(k)} aria-pressed={target === k}>{l}</Btn>)}
          </div>
          {geocodingEnabled && (
            <div><div className="flex gap-2"><Field aria-label="Search for a place" placeholder="Search place, then pick a result" className="flex-1" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch() } }} /><Btn icon={Search} onClick={doSearch} disabled={q.trim().length < 3}>Search</Btn></div>
              {searchErr && <p className="mt-1 text-xs text-red-700">{searchErr}</p>}
              {hits.length > 0 && <ul className="mt-1 divide-y divide-line rounded-sm border border-line bg-white text-sm">{hits.map((h) => <li key={`${h.lat},${h.lng}`}><button type="button" className="w-full px-3 py-2 text-left hover:bg-warm" onClick={() => { apply(h); setHits([]) }}>{h.name}</button></li>)}</ul>}</div>
          )}
          {!geocodingEnabled && <p className="text-xs text-slate">Place search isn’t configured (VITE_GEOCODER_URL); click the map or enter coordinates.</p>}
          <MapView markers={markers} line={f.geometry} onMapClick={(p) => apply(p)} height={380} fit={!!points.length} ariaLabel="Route map. Click to set the selected point." />
          <FormGrid><Field label="Origin lat" value={f.origin_lat ?? ''} onChange={set('origin_lat')} /><Field label="Origin lng" value={f.origin_lng ?? ''} onChange={set('origin_lng')} /><Field label="Destination lat" value={f.dest_lat ?? ''} onChange={set('dest_lat')} /><Field label="Destination lng" value={f.dest_lng ?? ''} onChange={set('dest_lng')} /></FormGrid>
        </div>
      </form>
    </Modal>
  )
}

export default function Routes() {
  const { can } = useAuth()
  const { data, loading, error, reload } = useQuery(() => listRoutes(), [])
  const [edit, setEdit] = useState(null)
  const [cancel, setCancel] = useState(null)
  const columns = [
    { key: 'name', header: 'Route', render: (r) => <>{r.name} <span className="font-mono text-xs text-slate">{r.reference}</span></> },
    { key: 'path', header: 'From → To', render: (r) => `${r.origin_name} → ${r.destination_name}` },
    { key: 'distance_km', header: 'Distance', align: 'right', render: (r) => fmtKm(r.distance_km) },
    { key: 'est_duration_min', header: 'Time', align: 'right', render: (r) => fmtDuration(r.est_duration_min) },
    { key: 'stops', header: 'Stops', align: 'right', render: (r) => r.route_stops?.[0]?.count ?? 0 },
    { key: 'status', header: 'Status', render: (r) => <Badge tone={STATUS_TONE[r.status]} dot>{titleCase(r.status)}</Badge> },
    { key: 'actions', header: '', render: (r) => can('routes.manage') && <span className="flex gap-1" onClick={(e) => e.stopPropagation()}><Btn size="sm" onClick={() => setEdit(r.id)}>Edit</Btn>{r.status !== 'cancelled' && <Btn size="sm" variant="danger-outline" onClick={() => setCancel(r)}>Cancel</Btn>}</span> },
  ]
  return (
    <>
      <PageHeader title="Routes" subtitle="Plan routes and stops. Distances come from the configured routing provider; without one they are clearly marked estimates." actions={can('routes.manage') && <Btn variant="primary" icon={Plus} onClick={() => setEdit('new')}>New route</Btn>} />
      <DataTable columns={columns} rows={data} loading={loading} error={error} onRetry={reload} mobileTitle="name" caption="Routes" empty={<EmptyState title="No routes yet" text="Create a route to reuse it across runs." />} />
      {edit && <Editor routeId={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={reload} />}
      <ConfirmDialog open={!!cancel} onClose={() => setCancel(null)} tone="danger" title={`Cancel ${cancel?.name}`} message="Cancelled routes can’t be used for new runs." confirmLabel="Cancel route" onConfirm={async () => { await cancelRoute(cancel.id); reload() }} />
    </>
  )
}
