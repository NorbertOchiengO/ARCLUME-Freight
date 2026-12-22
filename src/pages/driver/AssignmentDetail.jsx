import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Navigation, PenLine } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useToast } from '../../contexts/ToastContext.jsx'
import { useDriverBundle } from '../../hooks/useDriverBundle.js'
import { perform } from '../../services/offline/driverActions.js'
import { navigationUrl } from '../../lib/geo.js'
import { fmtDateTime, fmtKg, fmtKm } from '../../lib/format.js'
import { ASSIGNMENT_STATUS, DOC_STATUS_VIEW, DOC_TYPES, SHIPMENT_STATUS, docStatusKey } from '../../lib/status.js'
import { Alert, Badge, Btn, Card, Checkbox, ErrorState, Field, Skeleton, StatusBadge } from '../../components/app/index.js'
import MapView from '../../components/app/MapView.jsx'
import { Big, Row, Section, StaleNote } from './ui.jsx'
import SignDocument from './SignDocument.jsx'

export default function AssignmentDetail() {
  const { id } = useParams()
  const b = useDriverBundle()
  const toast = useToast()
  const [sign, setSign] = useState(null)
  const [ack, setAck] = useState({ checked: false, notes: '', discrepancies: '' })
  const [busy, setBusy] = useState(false)
  if (b.error) return <ErrorState error={b.error} onRetry={b.reload} />
  if (!b.data) return <Skeleton className="h-48" />
  const a = b.data.assignments.find((x) => x.id === id)
  if (!a) return <ErrorState error={{ message: 'That run was not found. It may have been changed or cancelled.' }} />
  const docs = b.data.documents.filter((d) => d.assignment_id === id || a.shipments.some((s) => s.id === d.shipment_id))
  const stops = a.route?.stops || []
  const markers = [
    ...(a.route?.origin_lat != null ? [{ lat: a.route.origin_lat, lng: a.route.origin_lng, label: a.route.origin_name, tone: 'green', text: 'A' }] : []),
    ...stops.filter((s) => s.lat != null).map((s, i) => ({ lat: s.lat, lng: s.lng, label: s.name, tone: 'blue', text: String(i + 1) })),
    ...(a.route?.dest_lat != null ? [{ lat: a.route.dest_lat, lng: a.route.dest_lng, label: a.route.destination_name, tone: 'red', text: 'B' }] : []),
  ]
  const canAck = ['planned', 'confirmed'].includes(a.status)

  async function acknowledge() {
    setBusy(true)
    try {
      const r = await perform('acknowledge_cargo', { p_assignment: id, p_notes: ack.notes || null, p_discrepancies: ack.discrepancies || null }, { label: `Acknowledge cargo ${a.reference}` })
      toast[r.queued ? 'warning' : 'success'](r.queued ? 'Saved on this device — will sync when online.' : 'Cargo acknowledged'); b.reload()
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }

  return (
    <>
      <Link to="/driver/assignments" className="mb-2 inline-flex items-center gap-1 text-sm font-medium text-navy-2"><ArrowLeft size={14} />Runs</Link>
      <Big className="!mb-1">{a.reference}</Big>
      <div className="mb-4 flex flex-wrap items-center gap-2"><StatusBadge status={a.status} map={ASSIGNMENT_STATUS} /><span className="text-sm text-slate">{fmtDateTime(a.scheduled_start)}</span></div>
      <StaleNote stale={b.stale} savedAt={b.savedAt} />
      {a.instructions && <Alert className="mb-4" title="Instructions from dispatch">{a.instructions}</Alert>}
      <Card className="mb-6"><Row label="Vehicle" value={`${a.vehicle?.registration} · ${a.vehicle?.make} ${a.vehicle?.model}`} /><Row label="Max payload" value={fmtKg(a.vehicle?.max_payload_kg)} /><Row label="Route" value={a.route?.name} /><Row label="Distance" value={a.route?.distance_km ? fmtKm(a.route.distance_km) : null} /></Card>

      {a.trip?.status === 'in_progress' || (a.cargo_acknowledged && a.dispatch_confirmed) ? <Btn to="/driver/journey" variant="primary" size="xl" className="mb-6 w-full">{a.trip?.status === 'in_progress' ? 'Continue journey' : 'Go to journey'}</Btn> : null}

      <Section title="Documents">
        {docs.length === 0 ? <p className="text-sm text-slate">Dispatch hasn’t issued documents yet.</p> : <ul className="space-y-2">{docs.map((d) => (
          <li key={d.id} className="rounded-sm border border-line bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-navy">{DOC_TYPES[d.doc_type]} <span className="font-mono text-xs text-slate">{d.reference}</span></span><StatusBadge status={docStatusKey(d)} map={DOC_STATUS_VIEW} /></div>
            {d.review_note && <p className="mt-1 text-sm text-red-800">Note from dispatch: {d.review_note}</p>}
            {d.requires_driver_signature && d.status === 'issued' && (d.doc_type === 'delivery_note' && !a.shipments.find((x) => x.id === d.shipment_id)?.delivery?.submitted_at
              ? <p className="mt-2 text-sm text-slate">You sign this after you deliver. Record the delivery on the Journey screen when you arrive, then come back here to sign.</p>
              : <Btn size="lg" variant="primary" icon={PenLine} className="mt-3 w-full" onClick={() => setSign(d)}>Review & sign</Btn>)}
            {d.status === 'issued' && !d.requires_driver_signature && <p className="mt-1 text-sm text-slate">{d.doc_type === 'cargo_manifest' ? 'This is the cargo list. You confirm it with “Cargo acknowledgement” further down — no signature needed.' : 'For your information — no signature needed.'}</p>}
            {['signed', 'submitted'].includes(d.status) && <p className="mt-1 text-sm text-slate">Signed — waiting for dispatch approval.</p>}
          </li>))}</ul>}
      </Section>

      <Section title={`Cargo (${a.shipments.length} shipment${a.shipments.length === 1 ? '' : 's'})`}>
        <ul className="space-y-3">{a.shipments.map((s) => (
          <li key={s.id}><Card>
            <div className="flex items-center justify-between gap-2"><span className="font-bold text-navy">{s.reference}</span><StatusBadge status={s.status} map={SHIPMENT_STATUS} /></div>
            <p className="mt-1 text-sm">{s.origin_name} → <strong>{s.destination_name}</strong></p>
            <Row label="Customer" value={s.customer_name} /><Row label="Consignee" value={[s.consignee_name, s.consignee_phone].filter(Boolean).join(' · ')} /><Row label="Total" value={`${fmtKg(s.total_weight_kg)} · ${s.total_packages ?? 0} packages`} />
            {s.special_handling && <p className="mt-2 rounded-sm bg-amber-50 p-2 text-sm text-amber-900">⚠ {s.special_handling}</p>}
            <ul className="mt-3 divide-y divide-line border-t border-line text-sm">{s.cargo.map((c) => <li key={c.id} className="flex justify-between gap-3 py-1.5"><span>{c.quantity}× {c.description}{c.hazardous && <Badge tone="red" className="ml-2">Hazardous</Badge>}</span><span className="shrink-0 text-slate">{fmtKg(c.weight_kg)}</span></li>)}</ul>
            {s.containers.length > 0 && <p className="mt-2 text-xs text-slate">Containers: {s.containers.map((k) => `${k.container_no}${k.seal_no ? ` (seal ${k.seal_no})` : ''}`).join(', ')}</p>}
            {s.dest_lat != null && <Btn href={navigationUrl({ lat: s.dest_lat, lng: s.dest_lng })} target="_blank" rel="noopener noreferrer" icon={Navigation} className="mt-3 w-full">Navigate to {s.destination_name}</Btn>}
          </Card></li>))}</ul>
      </Section>

      {canAck && (
        <Section title="Cargo acknowledgement">
          {a.cargo_acknowledged ? <Alert tone="success">You acknowledged the current cargo list. If dispatch changes it, you’ll be asked again.</Alert> : (
            <Card className="space-y-3">
              <p className="text-sm text-slate">Check the cargo and seals against the list above before loading is complete.</p>
              <Checkbox checked={ack.checked} onChange={(e) => setAck({ ...ack, checked: e.target.checked })} label="I have checked the cargo and it matches the list" />
              <Field as="textarea" label="Discrepancies (if any)" value={ack.discrepancies} onChange={(e) => setAck({ ...ack, discrepancies: e.target.value })} />
              <Field as="textarea" label="Notes" value={ack.notes} onChange={(e) => setAck({ ...ack, notes: e.target.value })} />
              <Btn size="lg" variant="primary" className="w-full" loading={busy} disabled={!ack.checked} onClick={acknowledge}>Acknowledge cargo</Btn>
            </Card>)}
        </Section>)}

      {markers.length > 0 && <Section title="Route"><MapView markers={markers} line={a.route?.geometry} height={260} ariaLabel="Planned route" />
        {stops.length > 0 && <ol className="mt-3 space-y-1 text-sm">{stops.map((s, i) => <li key={s.id}><strong>{i + 1}.</strong> {s.name}{s.instructions && <span className="text-slate"> — {s.instructions}</span>}</li>)}</ol>}</Section>}

      {sign && <SignDocument doc={sign} onClose={() => setSign(null)} onDone={b.reload} />}
    </>
  )
}
