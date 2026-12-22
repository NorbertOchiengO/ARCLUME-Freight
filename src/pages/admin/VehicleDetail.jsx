import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, ExternalLink, Plus } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { listEquipmentTypes } from '../../services/regions/regionService.js'
import { addVehicleDocument, getHireAgreement, getVehicle, listMaintenance, listVehicleDocuments, saveMaintenance, setVehicleAvailability, updateHireAgreement, updateVehicle, vehicleDocumentUrl, vehicleExpenses, vehicleTrips } from '../../services/vehicles/vehiclesService.js'
import { daysUntil, fmtDate, fmtDateTime, fmtKg, fmtKm, fmtMoney, fmtNumber, titleCase, todayISO } from '../../lib/format.js'
import { EXPENSE_STATUS, TRIP_STATUS, VEHICLE_STATUS } from '../../lib/status.js'
import { Alert, Badge, Btn, Card, Checkbox, ConfirmDialog, DataTable, Dl, EmptyState, ErrorState, Field, FormGrid, Modal, PageHeader, Skeleton, StatusBadge, Tabs, UnitField } from '../../components/app/index.js'

const expiryBadge = (d) => { if (!d) return <Badge>Not set</Badge>; const n = daysUntil(d); return n < 0 ? <Badge tone="red">Expired {fmtDate(d)}</Badge> : n <= 30 ? <Badge tone="amber">Expires {fmtDate(d)}</Badge> : <Badge tone="green">Valid to {fmtDate(d)}</Badge> }
const MAINT_KINDS = ['service', 'oil_change', 'tyre_replacement', 'insurance_renewal', 'inspection_renewal', 'breakdown', 'repair', 'other']

function MaintenanceModal({ vehicle, value, onClose, onSaved }) {
  const { busy, run } = useAction()
  const [f, setF] = useState({ kind: 'service', status: 'scheduled', scheduled_for: todayISO(), performed_on: '', mileage_km: '', cost: '', vendor: '', description: '', next_due_date: '', next_due_km: '', ...value })
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  async function submit(e) { e.preventDefault(); if (await run(() => saveMaintenance({ ...f, vehicle_id: vehicle.id, scheduled_for: f.scheduled_for || null, performed_on: f.performed_on || null, next_due_date: f.next_due_date || null }), { success: 'Maintenance saved' })) { onSaved(); onClose() } }
  return (
    <Modal open onClose={onClose} title={f.id ? 'Update maintenance' : 'Log maintenance'} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="mt-form" loading={busy} disabled={f.status === 'completed' && !f.performed_on}>Save</Btn></>}>
      <form id="mt-form" onSubmit={submit}>
        <FormGrid>
          <Field as="select" label="Type" value={f.kind} onChange={set('kind')} options={MAINT_KINDS.map((k) => ({ value: k, label: titleCase(k) }))} />
          <Field as="select" label="Status" value={f.status} onChange={set('status')} options={['scheduled', 'in_progress', 'completed', 'cancelled'].map((k) => ({ value: k, label: titleCase(k) }))} />
          <Field label="Scheduled for" type="date" value={f.scheduled_for || ''} onChange={set('scheduled_for')} />
          <Field label="Performed on" type="date" value={f.performed_on || ''} onChange={set('performed_on')} error={f.status === 'completed' && !f.performed_on ? 'Required when completed' : undefined} />
          <UnitField kind="distance" label="Mileage" min="0" value={f.mileage_km ?? ''} onChange={(x) => setF((y) => ({ ...y, mileage_km: x }))} />
          <Field label="Cost" type="number" min="0" step="0.01" value={f.cost ?? ''} onChange={set('cost')} />
          <Field label="Vendor" value={f.vendor || ''} onChange={set('vendor')} />
          <Field label="Next due date" type="date" value={f.next_due_date || ''} onChange={set('next_due_date')} />
        </FormGrid>
        <Field as="textarea" label="Description" className="mt-4" value={f.description || ''} onChange={set('description')} />
      </form>
    </Modal>
  )
}

function DocModal({ vehicle, onClose, onSaved }) {
  const { busy, run } = useAction()
  const [f, setF] = useState({ doc_type: 'insurance', title: '', issued_on: '', expires_on: '', notes: '' })
  const [file, setFile] = useState(null)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  async function submit(e) { e.preventDefault(); if (await run(() => addVehicleDocument(vehicle.id, { ...f, issued_on: f.issued_on || null, expires_on: f.expires_on || null }, file), { success: 'Document added' })) { onSaved(); onClose() } }
  return (
    <Modal open onClose={onClose} title="Add vehicle document" footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="vd-form" loading={busy} disabled={!f.title.trim()}>Save</Btn></>}>
      <form id="vd-form" onSubmit={submit}><FormGrid>
        <Field as="select" label="Type" value={f.doc_type} onChange={set('doc_type')} options={['insurance', 'inspection', 'ownership', 'hire_agreement', 'registration', 'compliance', 'other'].map((k) => ({ value: k, label: titleCase(k) }))} />
        <Field label="Title" required value={f.title} onChange={set('title')} />
        <Field label="Issued" type="date" value={f.issued_on} onChange={set('issued_on')} />
        <Field label="Expires" type="date" value={f.expires_on} onChange={set('expires_on')} />
      </FormGrid>
        <Field label="File (PDF or image)" type="file" accept="application/pdf,image/*" className="mt-4" onChange={(e) => setFile(e.target.files[0] || null)} />
      </form>
    </Modal>
  )
}

function EditModal({ v, onClose, onSaved }) {
  const { busy, run } = useAction()
  const equip = useQuery(() => listEquipmentTypes(), [])
  const [f, setF] = useState({ ...v })
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  async function submit(e) { e.preventDefault(); if (await run(() => updateVehicle(v.id, { ...f, insurance_expiry: f.insurance_expiry || null, inspection_expiry: f.inspection_expiry || null }), { success: 'Vehicle updated' })) { onSaved(); onClose() } }
  return (
    <Modal open onClose={onClose} title={`Edit ${v.registration_number}`} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="ve-form" loading={busy}>Save</Btn></>}>
      <form id="ve-form" onSubmit={submit}><FormGrid>
        <Field label="Registration" value={f.registration_number} onChange={set('registration_number')} />
        <UnitField kind="weight" label="Max payload" value={f.max_payload_kg} onChange={(x) => setF((y) => ({ ...y, max_payload_kg: x }))} />
        <Field label="Make" value={f.make} onChange={set('make')} /><Field label="Model" value={f.model} onChange={set('model')} />
        <UnitField kind="distance" label="Mileage" value={f.current_mileage_km} onChange={(x) => setF((y) => ({ ...y, current_mileage_km: x }))} />
        <Field label="VIN" value={f.vin || ''} onChange={set('vin')} maxLength={17} />
        <Field label="Plate country" value={f.plate_country || ''} onChange={set('plate_country')} maxLength={3} />
        <UnitField kind="weight" label="GVWR" value={f.gvwr_kg ?? ''} onChange={(x) => setF((y) => ({ ...y, gvwr_kg: x }))} />
        <Field label="Axles" type="number" min="1" max="20" value={f.axle_count ?? ''} onChange={set('axle_count')} />
        <Field label="Height (m)" type="number" min="0" step="0.01" value={f.height_m ?? ''} onChange={set('height_m')} />
        <Field as="select" label="Equipment type" placeholder="Not set" value={f.equipment_type || ''} onChange={set('equipment_type')} options={(equip.data || []).map((e) => ({ value: e.code, label: e.label }))} />
        <Checkbox label="Carries hazardous materials" checked={!!f.hazmat} onChange={(e) => setF((y) => ({ ...y, hazmat: e.target.checked }))} />
        <Field label="Insurance provider" value={f.insurance_provider || ''} onChange={set('insurance_provider')} />
        <Field label="Insurance expiry" type="date" value={f.insurance_expiry || ''} onChange={set('insurance_expiry')} />
        <Field label="Inspection expiry" type="date" value={f.inspection_expiry || ''} onChange={set('inspection_expiry')} />
      </FormGrid><Field as="textarea" label="Notes" className="mt-4" value={f.notes || ''} onChange={set('notes')} /></form>
    </Modal>
  )
}

export default function VehicleDetail() {
  const { id } = useParams()
  const { role } = useAuth()
  const manage = role === 'super_admin' || role === 'operations_manager'
  const [tab, setTab] = useState('details')
  const [modal, setModal] = useState(null)
  const [avail, setAvail] = useState(null)
  const v = useQuery(() => getVehicle(id), [id])
  const hire = useQuery(() => getHireAgreement(id), [id])
  const docs = useQuery(() => listVehicleDocuments(id), [id])
  const maint = useQuery(() => listMaintenance({ vehicleId: id }), [id])
  const exp = useQuery(() => vehicleExpenses(id), [id])
  const trips = useQuery(() => vehicleTrips(id), [id])
  const { run } = useAction()
  if (v.error) return <ErrorState error={v.error} onRetry={v.reload} />
  if (!v.data) return <Skeleton className="h-64" />
  const r = v.data
  const openDoc = async (d) => { const url = await run(() => vehicleDocumentUrl(d.storage_path)); if (url) window.open(url, '_blank', 'noopener') }
  const h = hire.data?.find((x) => x.status === 'active') || hire.data?.[0]

  return (
    <>
      <PageHeader back={<Link to="/admin/vehicles" className="mb-2 inline-flex items-center gap-1 text-sm font-medium text-navy-2 hover:underline"><ArrowLeft size={14} />Vehicles</Link>}
        eyebrow={r.fleet_id} title={r.registration_number} subtitle={`${r.make} ${r.model} · ${titleCase(r.vehicle_type)}`}
        actions={<><Badge tone={r.ownership_type === 'owned' ? 'blue' : 'amber'}>{r.ownership_type === 'owned' ? 'Owned' : 'Hired'}</Badge><StatusBadge status={r.availability_status} map={VEHICLE_STATUS} />
          {manage && <Btn size="sm" onClick={() => setModal({ t: 'edit' })}>Edit</Btn>}
          {manage && r.availability_status !== 'in_use' && (r.availability_status === 'available' ? <Btn size="sm" onClick={() => setAvail('unavailable')}>Mark unavailable</Btn> : <Btn size="sm" onClick={async () => { if (await run(() => setVehicleAvailability(id, 'available'), { success: 'Vehicle available' })) v.reload() }}>Mark available</Btn>)}</>} />
      {(r.insurance_expired || r.inspection_expired) && <Alert tone="error" className="mb-4" title="Compliance issue">{r.insurance_expired && 'Insurance has expired. '}{r.inspection_expired && 'Inspection has expired. '}This vehicle will be blocked from new assignments.</Alert>}
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[{ value: 'details', label: 'Details' }, ...(r.ownership_type === 'hired' ? [{ value: 'hire', label: 'Hire agreement' }] : []), { value: 'docs', label: 'Documents', count: docs.data?.length }, { value: 'maint', label: 'Maintenance', count: maint.data?.length }, { value: 'usage', label: 'Trips & expenses' }]} />

      {tab === 'details' && <Card><Dl cols={3} items={[['Fleet ID', r.fleet_id], ['Registration', r.registration_number], ['Company asset serial', r.ownership_type === 'owned' ? <span className="font-mono">{r.asset_serial_no}</span> : 'Not applicable (hired)'], ['Max payload', fmtKg(r.max_payload_kg)], ['Capacity', r.capacity_cbm != null ? `${r.capacity_cbm} m³` : null],
        ['Licence class required', r.required_licence_category || '—'], ['VIN', r.vin], ['Plate country', r.plate_country], ['GVWR', r.gvwr_kg != null ? fmtKg(r.gvwr_kg) : null], ['Axles', r.axle_count], ['Height', r.height_m != null ? `${r.height_m} m` : null], ['Hazmat', r.hazmat ? 'Yes' : 'No'], ['Equipment', r.equipment_type ? titleCase(r.equipment_type) : null], ['Fuel', titleCase(r.fuel_type)], ['Mileage', fmtKm(r.current_mileage_km)], ['Default driver', r.default_driver_name],
        ['Insurance', <span className="flex flex-wrap items-center gap-2">{r.insurance_provider}{expiryBadge(r.insurance_expiry)}</span>], ['Inspection', expiryBadge(r.inspection_expiry)], ['Next service', fmtDate(r.next_service_date)],
        ...(r.ownership_type === 'owned' ? [['Acquired', fmtDate(r.acquisition_date)], ['Acquisition cost', r.acquisition_cost != null ? fmtMoney(r.acquisition_cost) : null], ['Ownership doc', r.ownership_doc_ref]] : []), ['Unavailable reason', r.unavailable_reason], ['Notes', r.notes]]} /></Card>}

      {tab === 'hire' && (h ? <Card><Dl cols={3} items={[['Supplier', h.supplier_name], ['Supplier contact', h.supplier_contact], ['Supplier phone', h.supplier_phone], ['Supplier vehicle ref', h.supplier_vehicle_ref], ['Agreement ref', h.agreement_ref], ['Status', titleCase(h.status)],
        ['Hire start', fmtDate(h.hire_start)], ['Hire end', fmtDate(h.hire_end)], ['Charge', `${fmtMoney(h.hire_charge)} / ${h.charge_period}`], ['Terms', h.terms]]} />
        {manage && h.status === 'active' && <div className="mt-4 flex gap-2"><Btn size="sm" onClick={async () => { if (await run(() => updateHireAgreement(h.id, { status: 'terminated', hire_end: todayISO() }), { success: 'Hire terminated' })) { hire.reload(); v.reload() } }}>Terminate hire today</Btn></div>}</Card>
        : <EmptyState title="No hire agreement on file" />)}

      {tab === 'docs' && <div className="space-y-4">{manage && <div className="flex justify-end"><Btn icon={Plus} onClick={() => setModal({ t: 'doc' })}>Add document</Btn></div>}
        <DataTable caption="Vehicle documents" rows={docs.data} loading={docs.loading} error={docs.error} mobileTitle="title" empty={<EmptyState title="No documents" />}
          columns={[{ key: 'title', header: 'Title' }, { key: 'doc_type', header: 'Type', render: (d) => titleCase(d.doc_type) }, { key: 'expires_on', header: 'Expiry', render: (d) => expiryBadge(d.expires_on) },
            { key: 'file', header: 'File', render: (d) => (d.storage_path ? <Btn size="sm" icon={ExternalLink} onClick={() => openDoc(d)}>Open</Btn> : '—') }]} /></div>}

      {tab === 'maint' && <div className="space-y-4">{manage && <div className="flex justify-end"><Btn icon={Plus} onClick={() => setModal({ t: 'maint' })}>Log maintenance</Btn></div>}
        <DataTable caption="Maintenance" rows={maint.data} loading={maint.loading} error={maint.error} mobileTitle="kind" onRowClick={manage ? (m) => setModal({ t: 'maint', value: m }) : undefined} empty={<EmptyState title="No maintenance records" />}
          columns={[{ key: 'kind', header: 'Type', render: (m) => titleCase(m.kind) }, { key: 'status', header: 'Status', render: (m) => <Badge tone={m.status === 'completed' ? 'green' : m.status === 'cancelled' ? 'slate' : 'blue'}>{titleCase(m.status)}</Badge> }, { key: 'scheduled_for', header: 'Scheduled', render: (m) => fmtDate(m.scheduled_for) },
            { key: 'performed_on', header: 'Done', render: (m) => fmtDate(m.performed_on) }, { key: 'cost', header: 'Cost', align: 'right', render: (m) => (m.cost != null ? fmtMoney(m.cost) : '—') }, { key: 'vendor', header: 'Vendor', hideOnMobile: true }]} /></div>}

      {tab === 'usage' && <div className="space-y-5">
        <DataTable caption="Recent trips" rows={trips.data} loading={trips.loading} error={trips.error} mobileTitle="reference" empty={<EmptyState title="No trips yet" />}
          columns={[{ key: 'reference', header: 'Trip' }, { key: 'status', header: 'Status', render: (t) => <StatusBadge status={t.status} map={TRIP_STATUS} /> }, { key: 'driver', header: 'Driver', render: (t) => t.drivers?.driver_code }, { key: 'started_at', header: 'Started', render: (t) => fmtDateTime(t.started_at) },
            { key: 'km', header: 'Distance', align: 'right', render: (t) => (t.odometer_end != null && t.odometer_start != null ? fmtKm(t.odometer_end - t.odometer_start) : '—') }]} />
        <DataTable caption="Expenses" rows={exp.data} loading={exp.loading} error={exp.error} mobileTitle="category" empty={<EmptyState title="No expenses" />}
          columns={[{ key: 'expense_date', header: 'Date', render: (e) => fmtDate(e.expense_date) }, { key: 'category', header: 'Category', render: (e) => titleCase(e.category) }, { key: 'amount', header: 'Amount', align: 'right', render: (e) => fmtMoney(e.amount) }, { key: 'status', header: 'Status', render: (e) => <StatusBadge status={e.status} map={EXPENSE_STATUS} /> }]} /></div>}

      {modal?.t === 'maint' && <MaintenanceModal vehicle={r} value={modal.value} onClose={() => setModal(null)} onSaved={() => { maint.reload(); v.reload() }} />}
      {modal?.t === 'doc' && <DocModal vehicle={r} onClose={() => setModal(null)} onSaved={docs.reload} />}
      {modal?.t === 'edit' && <EditModal v={r} onClose={() => setModal(null)} onSaved={v.reload} />}
      <ConfirmDialog open={!!avail} onClose={() => setAvail(null)} title="Mark vehicle unavailable" reasonLabel="Reason" confirmLabel="Mark unavailable" onConfirm={async (reason) => { await setVehicleAvailability(id, 'unavailable', reason); v.reload() }} />
    </>
  )
}
