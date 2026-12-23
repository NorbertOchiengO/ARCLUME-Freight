import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Navigation, PenLine } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useToast } from '../../contexts/ToastContext.jsx'
import { useDriverBundle } from '../../hooks/useDriverBundle.js'
import { perform } from '../../services/offline/driverActions.js'
import { navigationUrl } from '../../lib/geo.js'
import { fmtDateTime, fmtKg, fmtKm } from '../../lib/format.js'
import { ASSIGNMENT_STATUS, DOC_STATUS_VIEW, DOC_TYPES, SHIPMENT_STATUS, docStatusKey } from '../../lib/status.js'
import { Alert, Badge, Btn, Card, Checkbox, ErrorState, Field, Modal, Skeleton, StatusBadge } from '../../components/app/index.js'
import MapView from '../../components/app/MapView.jsx'
import { Big, Row, Section, StaleNote } from './ui.jsx'
import DocumentView from './DocumentView.jsx'
import { signGate } from './docGate.js'

export default function AssignmentDetail() {
  const { id } = useParams()
  const b = useDriverBundle()
  const toast = useToast()
  const [viewId, setViewId] = useState(null)
  const [ack, setAck] = useState({ checked: false, notes: '', discrepancies: '' })
  const [busy, setBusy] = useState(false)
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const asked = useRef(new Set())
  // Once the run is accepted the dispatch note must exist. Normally accepting issues it; this covers runs accepted earlier.
  useEffect(() => {
    const run = b.data?.assignments.find((x) => x.id === id)
    if (!run || run.driver_response !== 'accepted' || !['planned', 'confirmed'].includes(run.status)) return
    const has = b.data.documents.some((d) => d.assignment_id === id && d.doc_type === 'dispatch_note' && d.status !== 'void')
    if (has || asked.current.has(id) || !navigator.onLine) return
    asked.current.add(id)
    perform('ensure_dispatch_note', { p_assignment: id }, { label: 'Get dispatch note' }).then(() => b.reload()).catch(() => asked.current.delete(id))
  }, [b.data, id])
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

  async function respond(accept) {
    setBusy(true)
    try {
      const r = await perform('respond_assignment', { p_assignment: id, p_accept: accept, p_reason: accept ? null : reason.trim() }, { label: `${accept ? 'Accept' : 'Decline'} run ${a.reference}` })
      toast[r.queued ? 'warning' : 'success'](r.queued ? 'Saved on this device — will sync when online.' : accept ? 'Run accepted' : 'Run declined — dispatch has been told')
      setDeclining(false); setReason(''); b.reload()
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }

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

      {canAck && a.driver_response === 'pending' && (
        <Card className="mb-6 border-2 border-orange-300">
          <h2 className="font-bold text-navy">New run — will you take it?</h2>
          <p className="mt-1 text-sm text-slate">Accept to confirm you can do this run. After that you review the cargo, sign the dispatch note and start the journey. If you can’t do it, decline and tell dispatch why so they can reassign it.</p>
          <div className="mt-3 grid grid-cols-2 gap-3"><Btn size="lg" onClick={() => setDeclining(true)}>Decline</Btn><Btn size="lg" variant="primary" loading={busy} onClick={() => respond(true)}>Accept run</Btn></div>
        </Card>)}
      {canAck && a.driver_response === 'declined' && (
        <Alert className="mb-6" tone="warning" title="You declined this run">
          “{a.driver_decline_reason}”. Dispatch will reassign or cancel it. Changed your mind? <button type="button" className="font-semibold underline" onClick={() => respond(true)}>Accept it instead</button>
        </Alert>)}
      {canAck && a.driver_response === 'accepted' && (() => {
        const dn = docs.find((d) => d.doc_type === 'dispatch_note')
        const steps = [
          ['Accepted the run', true],
          ['Cargo manifest signed', !!a.cargo_acknowledged],
          ['Dispatch note signed', !!dn && ['submitted', 'approved', 'signed'].includes(dn.status)],
          ['Dispatch approved', !!a.dispatch_confirmed],
        ]
        const ready = steps.every(([, ok]) => ok)
        return (
          <Card className="mb-6">
            <h2 className="mb-2 font-bold text-navy">Before you leave</h2>
            <ul className="space-y-1 text-sm">{steps.map(([t, ok]) => <li key={t} className={ok ? 'text-green-700' : 'text-slate'}>{ok ? '✓' : '○'} {t}</li>)}</ul>
            {!dn && <p className="mt-2 text-sm text-slate">Getting your dispatch note… <button type="button" className="font-semibold underline" onClick={() => { asked.current.delete(id); perform('ensure_dispatch_note', { p_assignment: id }, { label: 'Get dispatch note' }).then(() => b.reload()).catch((e) => toast.error(e)) }}>Tap to retry</button></p>}
            <Btn to={ready ? '/driver/journey' : undefined} variant="primary" size="xl" className="mt-3 w-full" disabled={!ready}>Start run</Btn>
            {!ready && <p className="mt-2 text-xs text-slate">Start run unlocks when every step above is done.</p>}
          </Card>)
      })()}

      {a.trip?.status === 'in_progress' ? <Btn to="/driver/journey" variant="primary" size="xl" className="mb-6 w-full">Continue journey</Btn> : null}

      <Section title="Documents">
        {docs.length === 0 ? <p className="text-sm text-slate">Dispatch hasn’t issued documents yet.</p> : <ul className="space-y-2">{docs.map((d) => (
          <li key={d.id} className="rounded-sm border border-line bg-white p-3">
            <button type="button" onClick={() => setViewId(d.id)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left" aria-label={`Open ${DOC_TYPES[d.doc_type]} ${d.reference}`}><span className="font-semibold text-navy">{DOC_TYPES[d.doc_type]} <span className="font-mono text-xs text-slate">{d.reference}</span></span><StatusBadge status={docStatusKey(d)} map={DOC_STATUS_VIEW} /></button>
            {d.review_note && <p className="mt-1 text-sm text-red-800">Note from dispatch: {d.review_note}</p>}
            {(() => { const g = signGate(d, a); return g.can
              ? <Btn size="lg" variant="primary" icon={PenLine} className="mt-3 w-full" onClick={() => setViewId(d.id)}>Review & sign</Btn>
              : g.hint ? <p className="mt-2 text-sm text-slate">{g.hint}</p> : <button type="button" onClick={() => setViewId(d.id)} className="mt-1 text-sm font-medium text-navy-2 underline">View document</button> })()}
            {d.status === 'issued' && !d.requires_driver_signature && <p className="mt-1 text-sm text-slate">For your information — no signature needed.</p>}
            {d.status === 'signed' && <p className="mt-1 text-sm text-green-700">✓ Signed by you.</p>}
            {d.status === 'submitted' && <p className="mt-1 text-sm text-slate">Signed — waiting for dispatch approval.</p>}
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
              <p className="text-sm text-slate">Signing the cargo manifest above already confirms the cargo. Use this form only to report a problem with the cargo or to add notes.</p>
              <Checkbox checked={ack.checked} onChange={(e) => setAck({ ...ack, checked: e.target.checked })} label="I have checked the cargo against the list" />
              <Field as="textarea" label="Discrepancies (if any)" value={ack.discrepancies} onChange={(e) => setAck({ ...ack, discrepancies: e.target.value })} />
              <Field as="textarea" label="Notes" value={ack.notes} onChange={(e) => setAck({ ...ack, notes: e.target.value })} />
              <Btn size="lg" variant="primary" className="w-full" loading={busy} disabled={!ack.checked} onClick={acknowledge}>Acknowledge cargo</Btn>
            </Card>)}
        </Section>)}

      {markers.length > 0 && <Section title="Route"><MapView markers={markers} line={a.route?.geometry} height={260} ariaLabel="Planned route" />
        {stops.length > 0 && <ol className="mt-3 space-y-1 text-sm">{stops.map((s, i) => <li key={s.id}><strong>{i + 1}.</strong> {s.name}{s.instructions && <span className="text-slate"> — {s.instructions}</span>}</li>)}</ol>}</Section>}

      {declining && (
        <Modal open onClose={() => setDeclining(false)} title={`Decline ${a.reference}`} size="sm"
          footer={<><Btn onClick={() => setDeclining(false)}>Back</Btn><Btn variant="primary" loading={busy} disabled={reason.trim().length < 3} onClick={() => respond(false)}>Decline run</Btn></>}>
          <Field as="textarea" label="Why can’t you take it?" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. vehicle fault, off duty, too far" />
          <p className="mt-2 text-xs text-slate">Dispatch is notified straight away and will reassign or cancel the run.</p>
        </Modal>)}

      {viewId && docs.find((d) => d.id === viewId) && <DocumentView doc={docs.find((d) => d.id === viewId)} run={a} gate={signGate(docs.find((d) => d.id === viewId), a)} onClose={() => setViewId(null)} onChanged={() => b.reload()} />}
    </>
  )
}
