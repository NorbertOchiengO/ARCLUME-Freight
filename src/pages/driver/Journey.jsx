import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Flag, MapPinCheck, Navigation, Play, Radio, TriangleAlert } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useToast } from '../../contexts/ToastContext.jsx'
import { useDriverBundle } from '../../hooks/useDriverBundle.js'
import { perform, newId } from '../../services/offline/driverActions.js'
import { createGpsTracker, currentPosition } from '../../services/tracking/gpsTracker.js'
import { navigationUrl } from '../../lib/geo.js'
import { fmtRelative, fmtTime } from '../../lib/format.js'
import { DELAY_CAUSES, SHIPMENT_STATUS } from '../../lib/status.js'
import { Alert, Badge, Btn, Card, Checkbox, EmptyState, ErrorState, Field, FormGrid, Modal, PhotoPicker, SignaturePad, Skeleton, StatusBadge, UnitField } from '../../components/app/index.js'
import { Big, Row, Section, StaleNote } from './ui.jsx'
import { ownPath } from '../../services/supabase/helpers.js'

// All writes use perform(): sent now when online, otherwise saved on the device and replayed in order with idempotency keys.
function useDo(reload) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const act = async (name, args, opts, okMsg) => {
    setBusy(true)
    try {
      const pos = opts?.position === false ? null : await currentPosition(4000)
      const full = typeof args === 'function' ? args(pos) : args
      const r = await perform(name, { ...full, p_client_id: full.p_client_id ?? newId() }, opts)
      toast[r.queued ? 'warning' : 'success'](r.queued ? 'Saved on this device — not yet synced. It will send when you are back online.' : okMsg)
      reload()
      return r
    } catch (e) { toast.error(e); return null } finally { setBusy(false) }
  }
  return { busy, act }
}

function DeliveryWizard({ trip, shipment, onClose, onDone }) {
  const { profile } = useAuth()
  const toast = useToast()
  const pad = useRef(null)
  const total = shipment.total_packages || 0
  const [f, setF] = useState({ outcome: 'delivered', delivered: total, rejected: 0, cargo_condition: 'good', recipient_name: shipment.consignee_name || '', recipient_phone: shipment.consignee_phone || '', remarks: '', code: '' })
  const [method, setMethod] = useState('signature')
  const items = shipment.cargo || []
  const [chk, setChk] = useState({ inspected: false, condition: false, items: {} })
  const [sigEmpty, setSigEmpty] = useState(true)
  const [photos, setPhotos] = useState([])
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const failed = f.outcome === 'failed'
  const delivered = failed ? 0 : Number(f.delivered); const rejected = failed ? 0 : Number(f.rejected)
  const missing = failed ? total : total - delivered - rejected
  const mismatch = !failed && (missing < 0 || (f.outcome === 'delivered' && (rejected > 0 || missing > 0)))
  // The recipient inspects first; only then can they sign. A ticked row means "this matches what was ordered".
  const goodsMatch = items.every((i) => chk.items[i.id] === true)
  const inspectionDone = failed || (chk.inspected && chk.condition)
  const proof = failed || (inspectionDone && (method === 'signature' ? !sigEmpty : f.code.trim().length >= 4))
  const needsRemarks = !failed && !goodsMatch && f.remarks.trim().length < 3
  const ok = !mismatch && proof && !needsRemarks && (failed ? f.remarks.trim().length >= 3 : f.recipient_name.trim().length >= 2 && delivered > 0)

  async function submit() {
    setBusy(true)
    try {
      const cid = newId(); const uploads = []
      let sigPath = null
      if (!failed && method === 'signature') { const blob = await pad.current.toBlob(); sigPath = ownPath(profile.id, `rcpt-${cid}.png`); uploads.push({ bucket: 'delivery-evidence', path: sigPath, blob }) }
      const evidence = photos.map((p, i) => { const path = ownPath(profile.id, `ev-${cid}-${i}.jpg`); uploads.push({ bucket: 'delivery-evidence', path, blob: p }); return path })
      const usesCode = !failed && method === 'code'
      const r = await perform('submit_delivery', { p: { trip_id: trip.id, shipment_id: shipment.id, outcome: f.outcome, delivered_quantity: delivered, rejected_quantity: rejected, missing_quantity: Math.max(0, missing),
        cargo_condition: f.cargo_condition, recipient_name: f.recipient_name, recipient_phone: f.recipient_phone, remarks: f.remarks, verification_code: usesCode ? f.code : null, recipient_signature_path: sigPath, recipient_checks: failed ? null : { inspected: chk.inspected, condition_checked: chk.condition, goods_match: goodsMatch, items: items.map((i) => ({ id: i.id, ok: chk.items[i.id] === true })) }, evidence_paths: evidence, client_submission_id: cid } },
        { label: `Delivery ${shipment.reference}`, uploads, queueable: !usesCode })
      toast[r.queued ? 'warning' : 'success'](r.queued ? 'Delivery saved on this device — not yet synced.' : 'Delivery submitted for review')
      onDone(); onClose()
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={`Deliver ${shipment.reference}`} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" size="lg" loading={busy} disabled={!ok} onClick={submit}>Submit delivery</Btn></>}>
      <div className="space-y-4">
        <Field as="select" label="Outcome" value={f.outcome} onChange={(e) => { const o = e.target.value; setF((x) => ({ ...x, outcome: o, delivered: o === 'delivered' ? total : x.delivered, rejected: o === 'delivered' ? 0 : x.rejected })) }}
          options={[{ value: 'delivered', label: 'Delivered in full' }, { value: 'partial', label: 'Partially delivered' }, { value: 'failed', label: 'Could not deliver' }]} />
        {!failed && <FormGrid cols={3}>
          <Field label={`Delivered (of ${total})`} type="number" min="0" max={total} value={f.delivered} onChange={set('delivered')} />
          <Field label="Rejected" type="number" min="0" value={f.rejected} onChange={set('rejected')} />
          <Field label="Missing" value={Math.max(0, missing)} readOnly disabled />
        </FormGrid>}
        {mismatch && <Alert tone="warning">{f.outcome === 'delivered' ? 'Rejected or missing items mean this is a partial delivery.' : 'Quantities exceed the shipment total.'}</Alert>}
        {!failed && <Field as="select" label="Condition on delivery" value={f.cargo_condition} onChange={set('cargo_condition')} options={[['good', 'Good'], ['minor_damage', 'Minor damage'], ['major_damage', 'Major damage'], ['wet', 'Wet'], ['other', 'Other']].map(([value, label]) => ({ value, label }))} />}
        {!failed && (
          <fieldset className="rounded-sm border-2 border-orange-300 bg-orange-50/40 p-3">
            <legend className="px-1 text-sm font-bold text-navy">Hand the device to the recipient — inspect before signing</legend>
            <p className="mb-2 text-sm text-slate">The recipient checks the shipment, how it looks, and whether these are the goods they ordered. They can only sign after this.</p>
            {items.length > 0 && <ul className="mb-2 divide-y divide-line rounded-sm border border-line bg-white">{items.map((i) => (
              <li key={i.id} className="px-3 py-2"><Checkbox checked={chk.items[i.id] === true} onChange={(e) => setChk((x) => ({ ...x, items: { ...x.items, [i.id]: e.target.checked } }))} label={`${i.quantity}× ${i.description} — present and as ordered`} /></li>))}</ul>}
            <div className="space-y-2">
              <Checkbox checked={chk.inspected} onChange={(e) => setChk((x) => ({ ...x, inspected: e.target.checked }))} label="I have inspected the shipment: the packages, labels and seals" />
              <Checkbox checked={chk.condition} onChange={(e) => setChk((x) => ({ ...x, condition: e.target.checked }))} label={`I agree the condition recorded above (${({ good: 'Good', minor_damage: 'Minor damage', major_damage: 'Major damage', wet: 'Wet', other: 'Other' })[f.cargo_condition]}) is correct`} />
            </div>
            {!goodsMatch && items.length > 0 && <Alert className="mt-2" tone="warning">Something isn’t ticked, so it is recorded as not matching the order. Explain what is wrong in Remarks below.</Alert>}
          </fieldset>)}
        {!failed && <FormGrid><Field label="Recipient name" required value={f.recipient_name} onChange={set('recipient_name')} /><Field label="Recipient phone" type="tel" value={f.recipient_phone} onChange={set('recipient_phone')} /></FormGrid>}
        <Field as="textarea" label={failed ? 'Why could it not be delivered?' : goodsMatch ? 'Remarks (optional)' : 'Remarks — what does not match the order?'} required={failed || !goodsMatch} value={f.remarks} onChange={set('remarks')} />
        {!failed && (
          <fieldset><legend className="mb-2 text-sm font-semibold text-navy">Recipient confirmation</legend>
            <div className="mb-3 flex gap-2" role="radiogroup">{[['signature', 'Signature'], ['code', 'Delivery code']].map(([k, l]) => <Btn key={k} role="radio" aria-checked={method === k} variant={method === k ? 'secondary' : 'outline'} onClick={() => setMethod(k)}>{l}</Btn>)}</div>
            {!inspectionDone ? <p className="rounded-sm bg-slate/10 p-3 text-sm text-slate">Complete the inspection above to unlock the signature.</p> : method === 'signature' ? <SignaturePad ref={pad} onChange={setSigEmpty} label="Recipient signs here" /> : <Field label="6-digit code from the recipient" inputMode="numeric" value={f.code} onChange={set('code')} hint="Checked by the server — needs a connection." />}
          </fieldset>)}
        <div><p className="mb-2 text-sm font-semibold text-navy">Photos (optional)</p><PhotoPicker value={photos} onChange={setPhotos} /></div>
      </div>
    </Modal>
  )
}

function EventModal({ kind, trip, onClose, onDone }) {
  const [cause, setCause] = useState('traffic'); const [note, setNote] = useState('')
  const { busy, act } = useDo(onDone)
  const delay = kind === 'delay'
  async function submit() { if (await act('record_trip_event', (pos) => ({ p_trip: trip.id, p_type: kind, p_cause: delay ? cause : null, p_note: note || null, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_accuracy: pos?.accuracy ?? null, p_occurred_at: new Date().toISOString() }), { label: delay ? 'Delay' : 'Checkpoint' }, delay ? 'Delay reported to dispatch' : 'Checkpoint logged')) onClose() }
  return (
    <Modal open onClose={onClose} size="sm" title={delay ? 'Report a delay' : 'Log a checkpoint'} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" size="lg" loading={busy} disabled={delay && note.trim().length < 2} onClick={submit}>{delay ? 'Report delay' : 'Log checkpoint'}</Btn></>}>
      <div className="space-y-4">{delay && <Field as="select" label="Cause" value={cause} onChange={(e) => setCause(e.target.value)} options={DELAY_CAUSES.map(([value, label]) => ({ value, label }))} />}
        <Field as="textarea" label={delay ? 'What happened?' : 'Note (optional)'} required={delay} value={note} onChange={(e) => setNote(e.target.value)} /></div>
    </Modal>
  )
}

export default function Journey() {
  const [sp] = useSearchParams()
  const b = useDriverBundle()
  const { act, busy } = useDo(() => b.reload())
  const [odo, setOdo] = useState('')
  const [live, setLive] = useState(true)
  const [modal, setModal] = useState(null)
  const [gps, setGps] = useState(null)
  const tracker = useRef(null)

  const run = useMemo(() => {
    const list = b.data?.assignments || []
    const want = sp.get('run')
    return list.find((a) => a.id === want) || list.find((a) => a.trip?.status === 'in_progress') || list.find((a) => a.trip && a.status !== 'completed' && a.status !== 'cancelled') || null
  }, [b.data, sp])
  const trip = run?.trip
  const inProgress = trip?.status === 'in_progress'
  const liveMode = inProgress && trip.tracking_mode === 'live'
  const settings = b.data?.settings

  // Live tracking exists ONLY while this journey is in progress and the driver opted in.
  useEffect(() => {
    if (!liveMode || !trip) return undefined
    const t = createGpsTracker({ tripId: trip.id, intervalSeconds: settings?.gps_interval_seconds, minDistanceM: settings?.gps_min_distance_m, onStatus: setGps })
    tracker.current = t
    t.start()
    return () => { t.stop(); tracker.current = null; setGps(null) }
  }, [liveMode, trip?.id, settings?.gps_interval_seconds, settings?.gps_min_distance_m]) // eslint-disable-line react-hooks/exhaustive-deps

  if (b.error) return <ErrorState error={b.error} onRetry={b.reload} />
  if (!b.data) return <Skeleton className="h-48" />
  if (!run || !trip) return <><Big>Journey</Big><EmptyState title="No journey ready" text="A journey becomes available once dispatch confirms the run and you have signed the dispatch note and acknowledged the cargo." action={<Btn to="/driver/assignments" variant="primary">View my runs</Btn>} /></>

  const blockers = []
  if (!run.dispatch_confirmed) blockers.push('Dispatch note must be signed by you and approved by dispatch.')
  if (!run.cargo_acknowledged) blockers.push('Acknowledge the cargo list first.')
  const pending = run.shipments.filter((s) => s.status !== 'cancelled' && !s.delivery?.submitted_at)

  const start = () => act('start_trip', (pos) => ({ p_trip: trip.id, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_accuracy: pos?.accuracy ?? null, p_odometer: odo === '' ? null : Number(odo), p_live_tracking: live, p_occurred_at: new Date().toISOString() }), { label: `Start ${run.reference}` }, 'Journey started')
  const arrive = (s) => act('record_arrival', (pos) => ({ p_trip: trip.id, p_shipment: s.id, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_accuracy: pos?.accuracy ?? null, p_occurred_at: new Date().toISOString() }), { label: `Arrived ${s.reference}` }, 'Arrival recorded')
  const end = () => act('end_trip', (pos) => ({ p_trip: trip.id, p_odometer: odo === '' ? null : Number(odo), p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_occurred_at: new Date().toISOString() }), { label: `End ${run.reference}` }, 'Journey completed')
  const toggleTracking = (on) => { if (!on) tracker.current?.flush?.(); return act('record_trip_event', (pos) => ({ p_trip: trip.id, p_type: on ? 'tracking_started' : 'tracking_stopped', p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_occurred_at: new Date().toISOString() }), { label: 'Tracking' }, on ? 'Tracking noted' : 'Tracking stopped') }

  if (!inProgress) {
    return (
      <>
        <Big>Start journey</Big><StaleNote stale={b.stale} savedAt={b.savedAt} />
        <Card className="space-y-4">
          <p className="font-bold text-navy">{run.reference} · {run.vehicle?.registration}</p>
          {blockers.length > 0 ? <Alert tone="warning" title="Not ready yet">{blockers.join(' ')} <Link className="underline" to={`/driver/assignments/${run.id}`}>Open run</Link></Alert> : trip.status === 'completed' ? <Alert tone="success">This journey is complete.</Alert> : (
            <>
              <UnitField kind="distance" label="Odometer at start" inputMode="decimal" value={odo} onChange={setOdo} />
              <div className="rounded-sm border border-line p-3"><Checkbox checked={live} onChange={(e) => setLive(e.target.checked)} label="Share my live location with dispatch during this journey"
                hint="Only while this journey is active and this screen is open. It stops automatically when the journey ends. If you decline, your checkpoints and arrivals still keep dispatch informed." /></div>
              <Btn size="xl" variant="primary" icon={Play} className="w-full" loading={busy} onClick={start}>Start journey</Btn>
            </>)}
        </Card>
      </>
    )
  }

  return (
    <>
      <Big>Journey in progress</Big><StaleNote stale={b.stale} savedAt={b.savedAt} />
      {liveMode ? (
        <div role="status" className="mb-4 rounded-sm border-2 border-orange bg-orange/10 p-3">
          <p className="flex items-center gap-2 font-bold text-navy"><Radio size={18} className="animate-pulse text-orange-dark" aria-hidden="true" />Live location is ON for this journey</p>
          <p className="mt-1 text-sm">{gps?.error || (gps?.lastFix ? `Last GPS fix ${fmtRelative(gps.lastFix)}${gps.pending ? ` · ${gps.pending} waiting to send` : ''}` : 'Waiting for a GPS fix…')}</p>
          <p className="mt-1 text-xs text-slate">Keep this screen open and unlocked — phones may pause location in the background. Checkpoints below always work.</p>
          <Btn size="sm" className="mt-2" onClick={() => toggleTracking(false)}>Stop sharing location</Btn>
        </div>
      ) : <Alert className="mb-4">Live location is off. Use checkpoints and arrival buttons to keep dispatch informed.</Alert>}

      <div className="mb-6 grid grid-cols-2 gap-3">
        <Btn size="lg" icon={Flag} onClick={() => setModal({ t: 'checkpoint' })}>Checkpoint</Btn>
        <Btn size="lg" icon={TriangleAlert} onClick={() => setModal({ t: 'delay' })}>Report delay</Btn>
        <Btn size="lg" variant="danger-outline" to="/driver/incidents" className="col-span-2">Report breakdown / accident</Btn>
      </div>

      <Section title="Shipments">
        <ul className="space-y-3">{run.shipments.map((s) => {
          const submitted = !!s.delivery?.submitted_at && s.delivery.document_status !== 'rejected'
          return (
            <li key={s.id}><Card>
              <div className="flex items-center justify-between gap-2"><span className="font-bold text-navy">{s.reference}</span><StatusBadge status={s.status} map={SHIPMENT_STATUS} /></div>
              <p className="mt-1 text-sm">To <strong>{s.destination_name}</strong></p><Row label="ETA" value={fmtTime(s.est_arrival)} />
              {s.delivery?.document_status === 'rejected' && <Alert tone="error" className="mt-2" title="Delivery sent back">{s.delivery.review_note}</Alert>}
              {submitted && <Badge tone="green" className="mt-2">Delivery submitted ({s.delivery.outcome})</Badge>}
              <div className="mt-3 grid gap-2">
                {s.dest_lat != null && !submitted && <Btn href={navigationUrl({ lat: s.dest_lat, lng: s.dest_lng })} target="_blank" rel="noopener noreferrer" icon={Navigation}>Navigate</Btn>}
                {['dispatched', 'in_transit', 'delayed'].includes(s.status) && <Btn size="lg" variant="primary" icon={MapPinCheck} loading={busy} onClick={() => arrive(s)}>I’ve arrived</Btn>}
                {s.status === 'arrived' && !submitted && <Btn size="lg" variant="primary" onClick={() => setModal({ t: 'deliver', s })}>Complete delivery</Btn>}
                {s.delivery?.document_status === 'rejected' && <Btn size="lg" variant="primary" onClick={() => setModal({ t: 'deliver', s })}>Correct & resubmit</Btn>}
              </div></Card></li>)
        })}</ul>
      </Section>

      <Section title="Finish">
        <Card className="space-y-3">
          <UnitField kind="distance" label="Odometer at end" inputMode="decimal" value={odo} onChange={setOdo} />
          <Btn size="xl" variant="primary" className="w-full" loading={busy} disabled={pending.length > 0} onClick={end}>End journey</Btn>
          {pending.length > 0 && <p className="text-xs text-slate">Submit delivery details for every shipment before ending the journey.</p>}
        </Card>
      </Section>

      {modal?.t === 'deliver' && <DeliveryWizard trip={trip} shipment={modal.s} onClose={() => setModal(null)} onDone={b.reload} />}
      {(modal?.t === 'checkpoint' || modal?.t === 'delay') && <EventModal kind={modal.t} trip={trip} onClose={() => setModal(null)} onDone={b.reload} />}
    </>
  )
}
