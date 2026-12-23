import { useEffect, useState } from 'react'
import { CircleCheck, CircleX, Plus, TriangleAlert } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { approveDocument, rejectDocument } from '../../services/documents/documentsService.js'
import { cancelAssignment, checkAssignment, createAssignment, createDispatchNote, dispatchChecks, dispatchNoteFor, getAssignment, listAssignments, updateAssignment, updateDispatchChecklist } from '../../services/dispatch/dispatchService.js'
import { listDrivers } from '../../services/drivers/driversService.js'
import { listAvailableVehicles } from '../../services/vehicles/vehiclesService.js'
import { unassignedShipments } from '../../services/shipments/shipmentsService.js'
import { listRoutes } from '../../services/routes/routesService.js'
import { fmtDateTime, fmtKg, fromLocalInput, toLocalInput } from '../../lib/format.js'
import { ASSIGNMENT_STATUS, DOC_STATUS, DRIVER_RESPONSE, SHIPMENT_STATUS } from '../../lib/status.js'
import { ErrorState, Alert, Badge, Btn, Card, Checkbox, ConfirmDialog, DataTable, Drawer, EmptyState, Field, FormGrid, Modal, PageHeader, StatusBadge, Tabs } from '../../components/app/index.js'

const GROUPS = { upcoming: ['planned', 'confirmed'], active: ['active'], past: ['completed', 'cancelled'] }
const CHECKLIST = [['cargo_loaded', 'Cargo loaded'], ['seals_verified', 'Seals verified'], ['vehicle_inspected', 'Vehicle inspected'], ['paperwork_attached', 'Paperwork attached']]

function Findings({ result }) {
  if (!result) return null
  return (
    <div className="space-y-2" aria-live="polite">
      {result.blockers?.map((b) => <Alert key={b.code} tone="error"><span className="flex gap-2"><CircleX size={16} className="mt-0.5 shrink-0" aria-hidden="true" /><span><strong>Blocked:</strong> {b.message}</span></span></Alert>)}
      {result.warnings?.map((w) => <Alert key={w.code} tone="warning"><span className="flex gap-2"><TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" /><span><strong>Warning:</strong> {w.message}</span></span></Alert>)}
      {result.ok && !result.warnings?.length && <Alert tone="success"><span className="flex gap-2"><CircleCheck size={16} aria-hidden="true" />All checks passed. Payload {fmtKg(result.payload_kg)} of {fmtKg(result.max_payload_kg)}.</span></Alert>}
      {result.ok && result.warnings?.length > 0 && <p className="text-xs text-slate">Payload {fmtKg(result.payload_kg)} of {fmtKg(result.max_payload_kg)}.</p>}
    </div>
  )
}

/** Create or edit a run. Nothing is allocated until the admin explicitly confirms; blockers cannot be overridden. */
function RunModal({ existing, preselect, onClose, onSaved }) {
  const drivers = useQuery(() => listDrivers({ filter: 'active', pageSize: 200 }), [])
  const vehicles = useQuery(() => listAvailableVehicles(), [])
  const pool = useQuery(() => unassignedShipments(), [])
  const routes = useQuery(() => listRoutes(), [])
  const { busy, run } = useAction()
  const [f, setF] = useState(() => ({ driverId: existing?.driver_id || '', vehicleId: existing?.vehicle_id || '', start: toLocalInput(existing?.scheduled_start), end: toLocalInput(existing?.scheduled_end), routeId: existing?.route_id || '',
    instructions: existing?.delivery_instructions || '', shipmentIds: existing ? existing.shipments.map((s) => s.id) : preselect ? [preselect] : [] }))
  const [result, setResult] = useState(null)
  const [checking, setChecking] = useState(false)
  const [ack, setAck] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const ready = f.driverId && f.vehicleId && f.start && f.end && f.shipmentIds.length > 0

  useEffect(() => {
    setAck(false)
    if (!ready) { setResult(null); return undefined }
    let live = true
    setChecking(true)
    const t = setTimeout(async () => {
      try { const r = await checkAssignment({ driverId: f.driverId, vehicleId: f.vehicleId, start: fromLocalInput(f.start), end: fromLocalInput(f.end), shipmentIds: f.shipmentIds, excludeId: existing?.id }); if (live) setResult(r) }
      catch (e) { if (live) setResult({ ok: false, blockers: [{ code: 'err', message: e.message }], warnings: [] }) } finally { if (live) setChecking(false) }
    }, 350)
    return () => { live = false; clearTimeout(t) }
  }, [f.driverId, f.vehicleId, f.start, f.end, f.shipmentIds.join(','), ready, existing?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const choices = [...(existing?.shipments || []), ...(pool.data || []).filter((s) => !existing?.shipments?.some((x) => x.id === s.id))]
  const toggle = (id) => setF((x) => ({ ...x, shipmentIds: x.shipmentIds.includes(id) ? x.shipmentIds.filter((y) => y !== id) : [...x.shipmentIds, id] }))
  const needAck = result?.warnings?.length > 0
  const canSave = ready && result?.ok && !checking && (!needAck || ack)

  async function submit(e) {
    e.preventDefault()
    const payload = { driverId: f.driverId, vehicleId: f.vehicleId, start: fromLocalInput(f.start), end: fromLocalInput(f.end), shipmentIds: f.shipmentIds, routeId: f.routeId, instructions: f.instructions, acknowledge: ack }
    const r = await run(() => (existing ? updateAssignment(existing.id, payload) : createAssignment(payload)), { success: existing ? 'Run updated' : 'Run created — nothing is dispatched until you issue the dispatch note' })
    if (r) { onSaved(); onClose() }
  }
  return (
    <Modal open onClose={onClose} size="lg" title={existing ? `Edit ${existing.reference}` : 'New run'} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="run-form" loading={busy} disabled={!canSave}>{existing ? 'Save changes' : 'Confirm allocation'}</Btn></>}>
      <form id="run-form" onSubmit={submit} className="space-y-5">
        <FormGrid>
          <Field as="select" label="Driver" required placeholder="Select driver…" value={f.driverId} onChange={set('driverId')} options={(drivers.data?.data || []).map((d) => ({ value: d.id, label: `${d.full_name} · ${d.licence_category || ''}${d.licence_expiry ? ` (exp ${d.licence_expiry})` : ''}` }))} />
          <Field as="select" label="Vehicle" required placeholder="Select vehicle…" value={f.vehicleId} onChange={set('vehicleId')} options={(vehicles.data || []).map((v) => ({ value: v.id, label: `${v.registration_number} · ${v.make} ${v.model} · ${fmtKg(v.max_payload_kg)} · ${v.availability_status}` }))} />
          <Field label="Start" type="datetime-local" required value={f.start} onChange={set('start')} />
          <Field label="End" type="datetime-local" required value={f.end} onChange={set('end')} />
          <Field as="select" label="Route (optional)" placeholder="No route" value={f.routeId} onChange={set('routeId')} options={(routes.data || []).map((r) => ({ value: r.id, label: `${r.name} (${r.reference})` }))} />
        </FormGrid>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-navy">Shipments <span className="font-normal text-slate">({f.shipmentIds.length} selected)</span></legend>
          {pool.loading && !choices.length ? <p className="text-sm text-slate">Loading…</p> : choices.length === 0 ? <p className="text-sm text-slate">No unassigned pending shipments. Create one first.</p> : (
            <ul className="max-h-48 divide-y divide-line overflow-y-auto rounded-sm border border-line">{choices.map((s) => (
              <li key={s.id} className="px-3 py-2"><Checkbox checked={f.shipmentIds.includes(s.id)} onChange={() => toggle(s.id)} label={`${s.reference} — ${s.origin_name} → ${s.destination_name}`} hint={`${s.customer_name || ''} · ${fmtKg(s.total_weight_kg)}`} /></li>))}</ul>
          )}
        </fieldset>
        <Field as="textarea" label="Instructions for the driver" value={f.instructions} onChange={set('instructions')} />
        {checking && <p className="text-sm text-slate" role="status">Checking licence, insurance, availability, overlaps and payload…</p>}
        <Findings result={checking ? null : result} />
        {needAck && !checking && <Checkbox checked={ack} onChange={(e) => setAck(e.target.checked)} label="I have reviewed the warnings and want to proceed" />}
      </form>
    </Modal>
  )
}

function RunDrawer({ id, onClose, onChanged }) {
  const { can } = useAuth()
  const manage = can('dispatch.manage')
  const a = useQuery(() => getAssignment(id), [id])
  const note = useQuery(() => dispatchNoteFor(id), [id])
  const checks = useQuery(() => dispatchChecks(id).catch(() => []), [id])
  const { busy, run } = useAction()
  const [edit, setEdit] = useState(false)
  const [cancel, setCancel] = useState(false)
  const [reject, setReject] = useState(false)
  if (!a.data) return <Drawer open onClose={onClose} title={a.error ? 'Could not load' : 'Loading…'}>{a.error ? <ErrorState error={a.error} onRetry={a.reload} /> : <p className="text-sm text-slate">Loading…</p>}</Drawer>
  const r = a.data
  const n = note.data
  const doc = n?.documents
  const reloadAll = () => { a.reload(); note.reload(); checks.reload(); onChanged() }
  const open = ['planned', 'confirmed'].includes(r.status)
  const toggle = async (k, v) => { if (await run(() => updateDispatchChecklist(n.document_id, { [k]: v }))) note.reload() }
  return (
    <Drawer open onClose={onClose} title={r.reference} subtitle={`${r.drivers?.profiles?.full_name} · ${r.vehicles?.registration_number}`} width="max-w-2xl">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-2"><StatusBadge status={r.status} map={ASSIGNMENT_STATUS} /><span className="text-sm text-slate">{fmtDateTime(r.scheduled_start)} → {fmtDateTime(r.scheduled_end)}</span></div>
        {r.cancel_reason && <Alert tone="warning" title="Cancelled">{r.cancel_reason}</Alert>}
        {open && r.driver_response === 'declined' && <Alert tone="warning" title="Driver declined this run">“{r.driver_decline_reason}”. Reassign it to another driver or cancel it.</Alert>}
        {open && r.driver_response === 'pending' && <Alert tone="info" title="Waiting for the driver to accept">The driver can’t sign the dispatch note until they accept.</Alert>}
        {r.delivery_instructions && <p className="text-sm"><strong>Instructions:</strong> {r.delivery_instructions}</p>}
        <section><h3 className="mb-2 font-bold text-navy">Shipments</h3>
          <ul className="divide-y divide-line rounded-sm border border-line">{r.shipments.map((s) => <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"><a className="font-semibold text-navy underline" href={`/admin/shipments/${s.id}`}>{s.reference}</a><span>{s.destination_name}</span><span>{fmtKg(s.total_weight_kg)}</span><StatusBadge status={s.status} map={SHIPMENT_STATUS} /></li>)}</ul></section>
        <section><h3 className="mb-2 font-bold text-navy">Dispatch note</h3>
          {!n ? (open && manage ? <div><p className="mb-3 text-sm text-slate">No dispatch note yet. Issuing it sends it to the driver to review and sign.</p>
            <Btn variant="primary" loading={busy} onClick={async () => { if (await run(() => createDispatchNote(id), { success: 'Dispatch note issued to driver' })) reloadAll() }}>Issue dispatch note</Btn></div> : <p className="text-sm text-slate">No dispatch note.</p>) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm">{doc?.reference}</span>{doc && <StatusBadge status={doc.status} map={DOC_STATUS} />}
                {n.driver_signed_at && <Badge tone="indigo">Driver signed {fmtDateTime(n.driver_signed_at)}</Badge>}{n.approved_at && <Badge tone="green">Approved {fmtDateTime(n.approved_at)}</Badge>}{n.confirmed_at && <Badge tone="green" dot>Dispatch confirmed</Badge>}</div>
              <div><p className="mb-1 text-sm font-semibold text-navy">Pre-departure checklist</p>
                <div className="grid gap-2 sm:grid-cols-2">{CHECKLIST.map(([k, l]) => <Checkbox key={k} label={l} checked={!!n.checklist?.[k]} disabled={!manage || !!n.confirmed_at || busy} onChange={(e) => toggle(k, e.target.checked)} />)}</div></div>
              <div><p className="mb-1 text-sm font-semibold text-navy">Automatic checks</p>
                <ul className="space-y-1 text-sm">{(checks.data || []).map((c) => <li key={c.code} className="flex items-start gap-2">{c.ok ? <CircleCheck size={16} className="mt-0.5 text-green-700" aria-label="Pass" /> : <CircleX size={16} className="mt-0.5 text-red-700" aria-label="Fail" />}<span>{c.message}</span></li>)}</ul></div>
              {manage && doc && ['signed', 'submitted'].includes(doc.status) && !n.approved_at && <div className="flex gap-2"><Btn variant="primary" loading={busy} onClick={async () => { if (await run(() => approveDocument(doc.id), { success: 'Dispatch note approved' })) reloadAll() }}>Approve</Btn><Btn variant="danger-outline" onClick={() => setReject(true)}>Reject…</Btn></div>}
              {doc?.status === 'issued' && <p className="text-sm text-slate">Waiting for the driver to review and sign.</p>}
            </div>)}
        </section>
        {manage && open && <div className="flex flex-wrap gap-2 border-t border-line pt-4"><Btn onClick={() => setEdit(true)}>Edit run</Btn><Btn variant="danger-outline" onClick={() => setCancel(true)}>Cancel run…</Btn></div>}
      </div>
      {edit && <RunModal existing={r} onClose={() => setEdit(false)} onSaved={reloadAll} />}
      <ConfirmDialog open={cancel} onClose={() => setCancel(false)} tone="danger" title="Cancel this run" message="Its shipments return to pending." confirmLabel="Cancel run" reasonLabel="Reason" onConfirm={async (reason) => { await cancelAssignment(id, reason); reloadAll() }} />
      <ConfirmDialog open={reject} onClose={() => setReject(false)} title="Reject dispatch note" confirmLabel="Reject" reasonLabel="What needs correcting?" onConfirm={async (reason) => { await rejectDocument(doc.id, reason); reloadAll() }} />
    </Drawer>
  )
}

export default function Dispatch() {
  const { can } = useAuth()
  const [tab, setTab] = useState('upcoming')
  const [modal, setModal] = useState(false)
  const [sel, setSel] = useState(null)
  const { data, loading, error, reload } = useQuery(() => listAssignments({ status: GROUPS[tab] }), [tab])
  const columns = [
    { key: 'reference', header: 'Run' },
    { key: 'driver', header: 'Driver', render: (r) => r.drivers?.profiles?.full_name },
    { key: 'vehicle', header: 'Vehicle', render: (r) => r.vehicles?.registration_number },
    { key: 'window', header: 'Window', render: (r) => `${fmtDateTime(r.scheduled_start)} → ${fmtDateTime(r.scheduled_end)}` },
    { key: 'shipments', header: 'Shipments', render: (r) => r.shipments?.length || 0, align: 'right' },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} map={ASSIGNMENT_STATUS} /> },
    { key: 'driver_response', header: 'Driver', render: (r) => (['planned', 'confirmed'].includes(r.status) ? <StatusBadge status={r.driver_response} map={DRIVER_RESPONSE} /> : '—') },
  ]
  return (
    <>
      <PageHeader title="Dispatch" subtitle="Allocate drivers and vehicles to shipments. Every allocation is validated and needs your confirmation." actions={can('dispatch.manage') && <Btn variant="primary" icon={Plus} onClick={() => setModal(true)}>New run</Btn>} />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[{ value: 'upcoming', label: 'Upcoming' }, { value: 'active', label: 'Under way' }, { value: 'past', label: 'Completed / cancelled' }]} />
      <DataTable columns={columns} rows={data} loading={loading} error={error} onRetry={reload} onRowClick={(r) => setSel(r.id)} mobileTitle="reference" caption="Runs" empty={<EmptyState title="No runs here" text={tab === 'upcoming' ? 'Create a run to allocate a driver and vehicle to pending shipments.' : undefined} />} />
      {modal && <RunModal onClose={() => setModal(false)} onSaved={reload} />}
      {sel && <RunDrawer id={sel} onClose={() => setSel(null)} onChanged={reload} />}
    </>
  )
}
