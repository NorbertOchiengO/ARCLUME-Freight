import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { UserPlus } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useDebounce } from '../../hooks/useDebounce.js'
import { useAction } from '../../hooks/useAction.js'
import { Btn, Chips, DataTable, EmptyState, Field, FormGrid, Modal, PageHeader, SearchInput, StatusBadge, Badge, Alert, LicenceClassField } from '../../components/app/index.js'
import { useRequirements } from '../../hooks/useRequirements.js'
import { createAndInviteDriver, listDrivers } from '../../services/drivers/driversService.js'
import { EMPLOYMENT_STATUS } from '../../lib/status.js'
import { fmtDate } from '../../lib/format.js'

const FILTERS = [
  { value: '', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'available', label: 'Available' }, { value: 'assigned', label: 'Assigned' },
  { value: 'on_duty', label: 'On duty' }, { value: 'off_duty', label: 'Off duty' }, { value: 'licence_expiring', label: 'Licence expiring' },
  { value: 'licence_expired', label: 'Licence expired' }, { value: 'inactive', label: 'Inactive' },
]
const EMPTY = { full_name: '', email: '', phone: '', licence_number: '', licence_category: '', licence_expiry: '', licence_endorsements: '', licence_restrictions: '', medical_certificate_expiry: '', years_experience: '', address: '', emergency_contact_name: '', emergency_contact_phone: '', date_joined: '' }

function InviteModal({ open, onClose, onDone }) {
  const [v, setV] = useState(EMPTY)
  const [errs, setErrs] = useState({})
  const { busy, run } = useAction()
  const reqs = useRequirements()
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }))

  function validate() {
    const e = {}
    if (v.full_name.trim().length < 2) e.full_name = 'Enter the driver’s full name.'
    if (!/^\S+@\S+\.\S+$/.test(v.email)) e.email = 'Enter a valid email address.'
    if (!v.licence_number.trim()) e.licence_number = 'Licence number is required.'
    if (!v.licence_expiry) e.licence_expiry = 'Licence expiry is required.'
    if (v.years_experience !== '' && Number(v.years_experience) < 0) e.years_experience = 'Cannot be negative.'
    setErrs(e)
    return !Object.keys(e).length
  }
  async function submit() {
    if (!validate()) return
    const res = await run(() => createAndInviteDriver(v), { success: `Invitation sent to ${v.email}` })
    if (res) { setV(EMPTY); onDone(); onClose() }
  }
  return (
    <Modal open={open} onClose={onClose} title="Invite a driver" size="lg"
      footer={<><Btn onClick={onClose} disabled={busy}>Cancel</Btn><Btn variant="primary" icon={UserPlus} loading={busy} onClick={submit}>Create driver &amp; send invitation</Btn></>}>
      <Alert tone="info" className="mb-4">Drivers cannot self-register. They receive an email invitation and set their own password.</Alert>
      <FormGrid>
        <Field label="Full name" required value={v.full_name} onChange={set('full_name')} error={errs.full_name} />
        <Field label="Email" type="email" required value={v.email} onChange={set('email')} error={errs.email} />
        <Field label="Phone" type="tel" value={v.phone} onChange={set('phone')} />
        <Field label="Date joined" type="date" value={v.date_joined} onChange={set('date_joined')} />
        <Field label="Licence number" required value={v.licence_number} onChange={set('licence_number')} error={errs.licence_number} />
        <LicenceClassField required value={v.licence_category} onChange={set('licence_category')} />
        <Field label="Licence expiry" type="date" required value={v.licence_expiry} onChange={set('licence_expiry')} error={errs.licence_expiry} />
        <Field label="Endorsements" value={v.licence_endorsements} onChange={set('licence_endorsements')} hint="Comma-separated, as printed on the licence" />
        <Field label="Restrictions" value={v.licence_restrictions} onChange={set('licence_restrictions')} hint="Comma-separated" />
        {reqs.has('medical_certificate_expiry') && <Field label="Medical certificate expiry" type="date" value={v.medical_certificate_expiry} onChange={set('medical_certificate_expiry')} />}
        <Field label="Years of experience" type="number" min="0" step="0.5" value={v.years_experience} onChange={set('years_experience')} error={errs.years_experience} />
        <Field label="Emergency contact name" value={v.emergency_contact_name} onChange={set('emergency_contact_name')} />
        <Field label="Emergency contact phone" type="tel" value={v.emergency_contact_phone} onChange={set('emergency_contact_phone')} />
      </FormGrid>
      <Field as="textarea" label="Address" className="mt-4" value={v.address} onChange={set('address')} />
    </Modal>
  )
}

export default function Drivers() {
  const { can } = useAuth()
  const nav = useNavigate()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(1)
  const [invite, setInvite] = useState(false)
  const q = useDebounce(search)
  const pageSize = 25
  const { data, loading, error, reload } = useQuery(() => listDrivers({ search: q, filter, page, pageSize }), [q, filter, page])

  const columns = [
    { key: 'full_name', header: 'Driver', render: (r) => <span>{r.full_name || '(pending)'}<span className="block text-xs font-normal text-slate">{r.driver_code}</span></span> },
    { key: 'employment_status', header: 'Status', render: (r) => <span className="flex flex-wrap gap-1"><StatusBadge status={r.employment_status} map={EMPLOYMENT_STATUS} />{r.is_active === false && <Badge tone="red">Account off</Badge>}{!r.activated_at && r.profile_id && <Badge tone="amber">Invited</Badge>}</span> },
    { key: 'licence', header: 'Licence', render: (r) => <span>{r.licence_category || '—'} · {fmtDate(r.licence_expiry)}{r.licence_expired && <Badge tone="red" className="ml-2">Expired</Badge>}{r.licence_expiring && <Badge tone="amber" className="ml-2">Expiring</Badge>}</span> },
    { key: 'duty', header: 'Today', render: (r) => (r.active_trip_id ? <Badge tone="orange" dot>On trip</Badge> : r.on_duty ? <Badge tone="green" dot>On duty</Badge> : r.has_active_assignment ? <Badge tone="blue">Assigned</Badge> : <span className="text-slate">Off duty</span>) },
    { key: 'vehicle', header: 'Default vehicle', hideOnMobile: true, render: (r) => r.vehicle_registration || '—' },
    { key: 'phone', header: 'Phone', hideOnMobile: true, render: (r) => r.phone || '—' },
  ]
  return (
    <>
      <PageHeader title="Drivers" subtitle="Profiles, licences, availability and accounts." actions={can('drivers.manage') && <Btn variant="primary" icon={UserPlus} onClick={() => setInvite(true)}>Invite driver</Btn>} />
      <div className="mb-4"><Chips label="Filter drivers" options={FILTERS} value={filter} onChange={(v) => { setFilter(v); setPage(1) }} /></div>
      <DataTable columns={columns} rows={data?.data} loading={loading} error={error} onRetry={reload} onRowClick={(r) => nav(`/admin/drivers/${r.id}`)} mobileTitle="full_name"
        page={page} pageSize={pageSize} total={data?.count || 0} onPage={setPage} caption="Drivers"
        toolbar={<SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1) }} placeholder="Search name, code, licence, email" className="w-full max-w-sm" />}
        empty={<EmptyState title="No drivers match" text="Try a different filter or invite a new driver." action={can('drivers.manage') && <Btn variant="primary" onClick={() => setInvite(true)}>Invite driver</Btn>} />} />
      <InviteModal open={invite} onClose={() => setInvite(false)} onDone={reload} />
    </>
  )
}
