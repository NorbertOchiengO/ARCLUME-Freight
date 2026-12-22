import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useDebounce } from '../../hooks/useDebounce.js'
import { useAction } from '../../hooks/useAction.js'
import { listVehicles, registerVehicle } from '../../services/vehicles/vehiclesService.js'
import { listLicenceCategories } from '../../services/drivers/driversService.js'
import { fmtDate, fmtKg } from '../../lib/format.js'
import { VEHICLE_STATUS } from '../../lib/status.js'
import { listEquipmentTypes } from '../../services/regions/regionService.js'
import { useRegion } from '../../hooks/useRegion.js'
import { Alert, Badge, Btn, Checkbox, Chips, DataTable, EmptyState, Field, FormGrid, Modal, PageHeader, SearchInput, StatusBadge, UnitField } from '../../components/app/index.js'

const FILTERS = [['', 'All'], ['owned', 'Owned'], ['hired', 'Hired'], ['available', 'Available'], ['in_use', 'In use'], ['maintenance', 'Maintenance'], ['compliance', 'Compliance issues']]
const TYPES = ['van', 'pickup', 'box_truck', 'rigid_truck', 'tractor_unit', 'flatbed', 'container_trailer', 'refrigerated', 'tanker', 'other', 'dry_van', 'reefer', 'step_deck', 'lowboy', 'car_hauler']
const PAGE = 25

function RegisterModal({ onClose, onDone }) {
  const { region } = useRegion()
  const { data: cats } = useQuery(() => listLicenceCategories(region?.code), [region?.code])
  const { data: equip } = useQuery(() => listEquipmentTypes(), [])
  const { busy, run } = useAction()
  const [v, setV] = useState({ ownership_type: 'owned', registration_number: '', make: '', model: '', vehicle_type: 'rigid_truck', required_licence_category: '', vin: '', plate_country: '', gvwr_kg: '', axle_count: '', height_m: '', hazmat: false, equipment_type: '', max_payload_kg: '', capacity_cbm: '', fuel_type: 'diesel',
    current_mileage_km: '', insurance_provider: '', insurance_policy_no: '', insurance_expiry: '', inspection_expiry: '', acquisition_date: '', acquisition_cost: '', ownership_doc_ref: '', notes: '' })
  const [h, setH] = useState({ supplier_name: '', supplier_contact: '', supplier_phone: '', supplier_vehicle_ref: '', agreement_ref: '', hire_start: '', hire_end: '', hire_charge: '', charge_period: 'day', terms: '' })
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }))
  const setHire = (k) => (e) => setH((x) => ({ ...x, [k]: e.target.value }))
  const hired = v.ownership_type === 'hired'
  const problems = []
  if (v.registration_number.trim().length < 3) problems.push('registration')
  if (!v.make.trim() || !v.model.trim()) problems.push('make/model')
  if (!(Number(v.max_payload_kg) > 0)) problems.push('payload')
  if (hired && (!h.supplier_name.trim() || !h.hire_start)) problems.push('supplier & hire start')
  if (hired && h.hire_end && h.hire_end < h.hire_start) problems.push('hire end after start')

  async function submit(e) {
    e.preventDefault()
    const strip = hired ? { ...v, acquisition_date: '', acquisition_cost: '', ownership_doc_ref: '' } : v
    const id = await run(() => registerVehicle(strip, hired ? h : null), { success: 'Vehicle registered' })
    if (id) { onDone(id); onClose() }
  }
  return (
    <Modal open onClose={onClose} size="lg" title="Register vehicle" footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="veh-form" loading={busy} disabled={problems.length > 0}>Register</Btn></>}>
      <form id="veh-form" onSubmit={submit} className="space-y-5">
        <fieldset><legend className="mb-2 text-sm font-semibold text-navy">Ownership</legend>
          <div className="flex gap-3">{[['owned', 'Company-owned'], ['hired', 'Hired from supplier']].map(([val, lab]) => (
            <label key={val} className={`flex-1 cursor-pointer rounded-sm border p-3 text-sm font-semibold ${v.ownership_type === val ? 'border-navy bg-navy/5' : 'border-slate-300'}`}>
              <input type="radio" name="own" className="mr-2 accent-orange" checked={v.ownership_type === val} onChange={() => setV((x) => ({ ...x, ownership_type: val }))} />{lab}</label>))}</div>
          <p className="mt-2 text-xs text-slate">{hired ? 'Hired vehicles carry supplier and hire details; they do not receive a company asset serial.' : 'A unique company asset serial is generated automatically — it is separate from the registration plate.'}</p>
        </fieldset>
        <FormGrid>
          <Field label="Registration number" required value={v.registration_number} onChange={set('registration_number')} hint="Unique across owned and hired vehicles." />
          <Field as="select" label="Vehicle type" value={v.vehicle_type} onChange={set('vehicle_type')} options={TYPES.map((t) => ({ value: t, label: t.replace(/_/g, ' ') }))} />
          <Field label="Make" required value={v.make} onChange={set('make')} />
          <Field label="Model" required value={v.model} onChange={set('model')} />
          <UnitField kind="weight" label="Max payload" min="1" required value={v.max_payload_kg} onChange={(x) => setV((y) => ({ ...y, max_payload_kg: x }))} />
          <Field label="Capacity (m³)" type="number" min="0" step="0.1" value={v.capacity_cbm} onChange={set('capacity_cbm')} />
          {(cats || []).length > 0
            ? <Field as="select" label="Licence class required" placeholder="None" value={v.required_licence_category} onChange={set('required_licence_category')} options={cats.map((c) => ({ value: c.code, label: `${c.code} — ${c.description}${c.verified ? '' : ' (unverified)'}` }))} />
            : <Field label="Licence class required" value={v.required_licence_category} onChange={set('required_licence_category')} hint="No classes are defined for this region yet, so dispatch cannot compare it with the driver's class." />}
          <Field as="select" label="Fuel" value={v.fuel_type} onChange={set('fuel_type')} options={['diesel', 'petrol', 'electric', 'hybrid', 'lpg', 'other']} />
          <UnitField kind="distance" label="Current mileage" min="0" value={v.current_mileage_km} onChange={(x) => setV((y) => ({ ...y, current_mileage_km: x }))} />
          <Field label="VIN" value={v.vin} onChange={set('vin')} maxLength={17} />
          <Field label="Plate country" value={v.plate_country} onChange={set('plate_country')} hint="Country code, e.g. KE, US, GB" maxLength={3} />
          <Field as="select" label="Equipment type" placeholder="Not set" value={v.equipment_type} onChange={set('equipment_type')} options={(equip || []).map((e) => ({ value: e.code, label: e.label }))} />
          <UnitField kind="weight" label="GVWR" min="1" value={v.gvwr_kg} onChange={(x) => setV((y) => ({ ...y, gvwr_kg: x }))} />
          <Field label="Axles" type="number" min="1" max="20" value={v.axle_count} onChange={set('axle_count')} />
          <Field label="Height (m)" type="number" min="0" step="0.01" value={v.height_m} onChange={set('height_m')} />
          <Checkbox label="Carries hazardous materials" checked={v.hazmat} onChange={(e) => setV((y) => ({ ...y, hazmat: e.target.checked }))} />
          <Field label="Insurance provider" value={v.insurance_provider} onChange={set('insurance_provider')} />
          <Field label="Insurance expiry" type="date" value={v.insurance_expiry} onChange={set('insurance_expiry')} />
          <Field label="Inspection expiry" type="date" value={v.inspection_expiry} onChange={set('inspection_expiry')} />
        </FormGrid>
        {!hired ? (
          <FormGrid cols={3}><Field label="Acquisition date" type="date" value={v.acquisition_date} onChange={set('acquisition_date')} /><Field label="Acquisition cost" type="number" min="0" step="0.01" value={v.acquisition_cost} onChange={set('acquisition_cost')} /><Field label="Ownership document ref" value={v.ownership_doc_ref} onChange={set('ownership_doc_ref')} /></FormGrid>
        ) : (
          <div className="rounded-sm border border-line bg-warm p-4"><p className="mb-3 text-sm font-semibold text-navy">Hire details</p>
            <FormGrid>
              <Field label="Supplier name" required value={h.supplier_name} onChange={setHire('supplier_name')} />
              <Field label="Supplier vehicle ref" value={h.supplier_vehicle_ref} onChange={setHire('supplier_vehicle_ref')} />
              <Field label="Supplier contact" value={h.supplier_contact} onChange={setHire('supplier_contact')} />
              <Field label="Supplier phone" value={h.supplier_phone} onChange={setHire('supplier_phone')} />
              <Field label="Hire start" type="date" required value={h.hire_start} onChange={setHire('hire_start')} />
              <Field label="Hire end" type="date" value={h.hire_end} onChange={setHire('hire_end')} />
              <Field label="Hire charge" type="number" min="0" step="0.01" value={h.hire_charge} onChange={setHire('hire_charge')} />
              <Field as="select" label="Charge period" value={h.charge_period} onChange={setHire('charge_period')} options={['hour', 'day', 'week', 'month', 'trip', 'fixed']} />
              <Field label="Agreement ref" value={h.agreement_ref} onChange={setHire('agreement_ref')} />
            </FormGrid><Field as="textarea" label="Terms" className="mt-4" value={h.terms} onChange={setHire('terms')} /></div>
        )}
        {problems.length > 0 && <Alert tone="info">Still needed: {problems.join(', ')}.</Alert>}
      </form>
    </Modal>
  )
}

export default function Vehicles() {
  const [sp, setSp] = useSearchParams()
  const nav = useNavigate()
  const { can, role } = useAuth()
  const filter = sp.get('filter') || ''
  const page = Number(sp.get('page') || 1)
  const [search, setSearch] = useState('')
  const q = useDebounce(search, 300)
  const [reg, setReg] = useState(false)
  const set = (patch) => { const n = new URLSearchParams(sp); Object.entries(patch).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k))); if (!('page' in patch)) n.delete('page'); setSp(n, { replace: true }) }
  const { data, loading, error, reload } = useQuery(() => listVehicles({ search: q, filter, page, pageSize: PAGE }), [q, filter, page])
  const columns = [
    { key: 'registration_number', header: 'Registration', render: (r) => r.registration_number },
    { key: 'vehicle', header: 'Vehicle', render: (r) => `${r.make} ${r.model}` },
    { key: 'ownership_type', header: 'Ownership', render: (r) => <Badge tone={r.ownership_type === 'owned' ? 'blue' : 'amber'}>{r.ownership_type === 'owned' ? 'Owned' : 'Hired'}</Badge> },
    { key: 'ids', header: 'Asset / supplier', hideOnMobile: true, render: (r) => (r.ownership_type === 'owned' ? <span className="font-mono text-xs">{r.asset_serial_no}</span> : r.supplier_name || '—') },
    { key: 'max_payload_kg', header: 'Payload', align: 'right', render: (r) => fmtKg(r.max_payload_kg) },
    { key: 'availability_status', header: 'Status', render: (r) => <StatusBadge status={r.availability_status} map={VEHICLE_STATUS} /> },
    { key: 'compliance', header: 'Compliance', hideOnMobile: true, render: (r) => (r.insurance_expired || r.inspection_expired ? <Badge tone="red">{r.insurance_expired ? 'Insurance' : 'Inspection'} expired</Badge> : <span className="text-xs text-slate">Insurance {fmtDate(r.insurance_expiry)}</span>) },
  ]
  return (
    <>
      <PageHeader title="Vehicles" subtitle="Owned and hired fleet." actions={role === 'super_admin' || role === 'operations_manager' ? <Btn variant="primary" icon={Plus} onClick={() => setReg(true)}>Register vehicle</Btn> : null} />
      <DataTable columns={columns} rows={data?.data} loading={loading} error={error} onRetry={reload} total={data?.count || 0} page={page} pageSize={PAGE} onPage={(p) => set({ page: String(p) })} onRowClick={(r) => nav(`/admin/vehicles/${r.id}`)} mobileTitle="registration_number" caption="Vehicles"
        empty={<EmptyState title="No vehicles found" />}
        toolbar={<><SearchInput className="w-full sm:w-72" value={search} onChange={setSearch} placeholder="Search plate, make, serial, supplier" /><Chips label="Filter" options={FILTERS.map(([value, label]) => ({ value, label }))} value={filter} onChange={(v) => set({ filter: v })} /></>} />
      {reg && <RegisterModal onClose={() => setReg(false)} onDone={(id) => { reload(); nav(`/admin/vehicles/${id}`) }} />}
    </>
  )
}
