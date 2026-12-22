import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Pencil, Power } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { Alert, Btn, Card, CardHeader, ConfirmDialog, DataTable, Dl, ErrorState, Field, FormGrid, Modal, PageHeader, Skeleton, StatusBadge, Tabs, Badge, Avatar, LicenceClassField } from '../../components/app/index.js'
import { useRequirements } from '../../hooks/useRequirements.js'
import { assignDefaultVehicle, driverAssignments, driverAttendance, driverIncidents, driverPerformance, getDriver, setAccountActive, updateDriver, updateDriverProfile } from '../../services/drivers/driversService.js'
import { listAvailableVehicles } from '../../services/vehicles/vehiclesService.js'
import { resendInvite } from '../../services/auth/authService.js'
import { ASSIGNMENT_STATUS, ATTENDANCE_STATUS, EMPLOYMENT_STATUS, INCIDENT_STATUS } from '../../lib/status.js'
import { addDaysISO, daysUntil, fmtDate, fmtDateTime, fmtDuration, fmtPct, todayISO } from '../../lib/format.js'

function EditModal({ open, onClose, driver, onSaved }) {
  const reqs = useRequirements()
  const vehicles = useQuery(() => listAvailableVehicles(), [], { enabled: open })
  const [v, setV] = useState(null)
  const { busy, run } = useAction()
  const cur = v || { ...driver, vehicle_id: driver.vehicle_id || '', licence_endorsements: (driver.licence_endorsements || []).join(', '), licence_restrictions: (driver.licence_restrictions || []).join(', ') }
  const set = (k) => (e) => setV({ ...cur, [k]: e.target.value })
  async function save() {
    const ok = await run(async () => {
      await updateDriver(driver.id, cur)
      await updateDriverProfile(driver.profile_id, { full_name: cur.full_name, phone: cur.phone })
      if ((cur.vehicle_id || '') !== (driver.vehicle_id || '')) await assignDefaultVehicle(driver.id, cur.vehicle_id || null)
    }, { success: 'Driver updated' })
    if (ok) { setV(null); onSaved(); onClose() }
  }
  return (
    <Modal open={open} onClose={() => { setV(null); onClose() }} title="Edit driver" size="lg" footer={<><Btn onClick={onClose} disabled={busy}>Cancel</Btn><Btn variant="primary" loading={busy} onClick={save}>Save changes</Btn></>}>
      <FormGrid>
        <Field label="Full name" value={cur.full_name || ''} onChange={set('full_name')} />
        <Field label="Phone" value={cur.phone || ''} onChange={set('phone')} />
        <Field label="Employment status" as="select" value={cur.employment_status} onChange={set('employment_status')} options={Object.entries(EMPLOYMENT_STATUS).map(([value, m]) => ({ value, label: m.label }))} />
        <Field label="Date joined" type="date" value={cur.date_joined || ''} onChange={set('date_joined')} />
        <Field label="Licence number" value={cur.licence_number || ''} onChange={set('licence_number')} />
        <LicenceClassField value={cur.licence_category} onChange={set('licence_category')} />
        <Field label="Licence expiry" type="date" value={cur.licence_expiry || ''} onChange={set('licence_expiry')} />
        <Field label="Endorsements" value={cur.licence_endorsements ?? ''} onChange={set('licence_endorsements')} hint="Comma-separated" />
        <Field label="Restrictions" value={cur.licence_restrictions ?? ''} onChange={set('licence_restrictions')} hint="Comma-separated" />
        {reqs.has('medical_certificate_expiry') && <Field label="Medical certificate expiry" type="date" value={cur.medical_certificate_expiry || ''} onChange={set('medical_certificate_expiry')} />}
        <Field label="Years of experience" type="number" min="0" step="0.5" value={cur.years_experience ?? ''} onChange={set('years_experience')} />
        <Field label="Emergency contact" value={cur.emergency_contact_name || ''} onChange={set('emergency_contact_name')} />
        <Field label="Emergency phone" value={cur.emergency_contact_phone || ''} onChange={set('emergency_contact_phone')} />
        <Field label="Default vehicle" as="select" className="sm:col-span-2" value={cur.vehicle_id || ''} onChange={set('vehicle_id')} placeholder="None"
          options={(vehicles.data || []).filter((x) => !x.default_driver_id || x.default_driver_id === driver.id).map((x) => ({ value: x.id, label: `${x.registration_number} — ${x.make} ${x.model}` }))} />
      </FormGrid>
      <Field as="textarea" label="Address" className="mt-4" value={cur.address || ''} onChange={set('address')} />
      <Field as="textarea" label="Internal notes" className="mt-4" value={cur.notes || ''} onChange={set('notes')} />
    </Modal>
  )
}

export default function DriverDetail() {
  const { id } = useParams()
  const { can } = useAuth()
  const [tab, setTab] = useState('overview')
  const [edit, setEdit] = useState(false)
  const [toggle, setToggle] = useState(false)
  const { busy, run } = useAction()
  const from = addDaysISO(todayISO(), -90)
  const d = useQuery(() => getDriver(id), [id])
  const assignments = useQuery(() => driverAssignments(id), [id], { enabled: tab === 'assignments' })
  const attendance = useQuery(() => driverAttendance(id, 90), [id], { enabled: tab === 'attendance' || tab === 'overview' })
  const incidents = useQuery(() => driverIncidents(id), [id], { enabled: tab === 'incidents' })
  const perf = useQuery(async () => (await driverPerformance(from, todayISO())).find((p) => p.driver_id === id) || null, [id], { enabled: tab === 'performance' })

  if (d.error) return <ErrorState error={d.error} onRetry={d.reload} />
  if (!d.data) return <Skeleton className="h-64 w-full" />
  const dr = d.data
  const manage = can('drivers.manage')
  const exp = daysUntil(dr.licence_expiry)

  const att = attendance.data || []
  const summary = { present: att.filter((a) => a.status === 'present').length, late: att.filter((a) => a.status === 'late').length, absent: att.filter((a) => a.status === 'absent').length, leave: att.filter((a) => a.status === 'approved_leave').length }

  return (
    <>
      <PageHeader back={<Link to="/admin/drivers" className="mb-2 inline-flex items-center gap-1 text-sm font-medium text-navy-2 hover:underline"><ArrowLeft size={14} />All drivers</Link>}
        eyebrow={dr.driver_code} title={dr.full_name || 'Driver'}
        subtitle={<span className="flex flex-wrap items-center gap-2"><StatusBadge status={dr.employment_status} map={EMPLOYMENT_STATUS} />{dr.is_active === false ? <Badge tone="red">Account deactivated</Badge> : dr.activated_at ? <Badge tone="green">Account active</Badge> : <Badge tone="amber">Invitation pending</Badge>}</span>}
        actions={manage && <>
          {!dr.activated_at && dr.email && <Btn onClick={() => run(() => resendInvite(dr.email), { success: 'Invitation re-sent' })} loading={busy}>Resend invite</Btn>}
          <Btn icon={Pencil} onClick={() => setEdit(true)}>Edit</Btn>
          <Btn variant={dr.is_active === false ? 'primary' : 'danger-outline'} icon={Power} onClick={() => setToggle(true)}>{dr.is_active === false ? 'Reactivate account' : 'Deactivate account'}</Btn>
        </>} />
      {dr.licence_expired && <Alert tone="error" className="mb-4" title="Licence expired">This driver cannot be allocated to assignments until the licence is renewed.</Alert>}
      {dr.licence_expiring && <Alert tone="warning" className="mb-4" title="Licence expiring soon">Expires {fmtDate(dr.licence_expiry)} ({exp} day{exp === 1 ? '' : 's'}).</Alert>}
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[{ value: 'overview', label: 'Overview' }, { value: 'assignments', label: 'Assignments' }, { value: 'attendance', label: 'Attendance' }, { value: 'performance', label: 'Performance' }, { value: 'incidents', label: 'Incidents' }]} />

      {tab === 'overview' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card><CardHeader title="Profile" /><div className="mb-4 flex items-center gap-3"><Avatar name={dr.full_name || ''} size={48} /><div><p className="font-semibold text-navy">{dr.full_name}</p><p className="text-sm text-slate">{dr.email}</p></div></div>
            <Dl items={[['Phone', dr.phone], ['Date joined', fmtDate(dr.date_joined)], ['Experience', dr.years_experience != null && `${dr.years_experience} years`], ['Default vehicle', dr.vehicle_registration], ['Address', dr.address], ['Emergency contact', dr.emergency_contact_name && `${dr.emergency_contact_name} · ${dr.emergency_contact_phone || ''}`]]} /></Card>
          <Card><CardHeader title="Licence & compliance" />
            <Dl items={[['Licence number', dr.licence_number], ['Class', dr.licence_category], ['Endorsements', (dr.licence_endorsements || []).join(', ') || '—'], ['Restrictions', (dr.licence_restrictions || []).join(', ') || '—'], ...(dr.medical_certificate_expiry ? [['Medical certificate expiry', fmtDate(dr.medical_certificate_expiry)]] : []), ['Expiry', <span key="e">{fmtDate(dr.licence_expiry)} {dr.licence_expired ? <Badge tone="red">Expired</Badge> : dr.licence_expiring ? <Badge tone="amber">Expiring</Badge> : dr.licence_expiry ? <Badge tone="green">Valid</Badge> : null}</span>], ['Qualifications', (dr.qualifications || []).join(', ')], ['Notes', dr.notes]]} /></Card>
          <Card className="lg:col-span-2"><CardHeader title="Attendance — last 90 days" subtitle="Counted from recorded attendance only." />
            <Dl cols={3} items={[['Present', summary.present], ['Late', summary.late], ['Absent', summary.absent], ['Approved leave', summary.leave]]} /></Card>
        </div>
      )}

      {tab === 'assignments' && <DataTable caption="Assignment history" loading={assignments.loading} error={assignments.error} onRetry={assignments.reload} rows={assignments.data}
        columns={[{ key: 'reference', header: 'Run' }, { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} map={ASSIGNMENT_STATUS} /> }, { key: 'scheduled_start', header: 'Start', render: (r) => fmtDateTime(r.scheduled_start) },
          { key: 'vehicle', header: 'Vehicle', render: (r) => r.vehicles?.registration_number || '—' }, { key: 'shipments', header: 'Shipments', render: (r) => (r.shipments || []).map((s) => s.reference).join(', ') || '—' }]} />}

      {tab === 'attendance' && <DataTable caption="Attendance" loading={attendance.loading} error={attendance.error} onRetry={attendance.reload} rows={attendance.data}
        columns={[{ key: 'work_date', header: 'Date', render: (r) => fmtDate(r.work_date) }, { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} map={ATTENDANCE_STATUS} /> },
          { key: 'clock_in', header: 'In', render: (r) => fmtDateTime(r.clock_in) }, { key: 'clock_out', header: 'Out', render: (r) => fmtDateTime(r.clock_out) },
          { key: 'worked_minutes', header: 'Worked', render: (r) => (r.worked_minutes != null ? fmtDuration(r.worked_minutes) : '—') }, { key: 'corrected', header: '', hideOnMobile: true, render: (r) => r.corrected && <Badge tone="blue">Corrected</Badge> }]} />}

      {tab === 'performance' && (
        <Card><CardHeader title="Delivery performance — last 90 days" subtitle="Calculated from completed deliveries. Delays with an external documented cause (traffic, closures, breakdowns…) are not counted against the driver." />
          {perf.loading ? <Skeleton className="h-24 w-full" /> : perf.error ? <ErrorState compact error={perf.error} onRetry={perf.reload} /> : !perf.data || perf.data.deliveries === 0 ? <p className="text-sm text-slate">No completed deliveries in this period, so no performance figures are shown.</p> : (
            <>
              {!perf.data.rankable && <Alert tone="info" className="mb-4">Too few deliveries ({perf.data.deliveries}) for a meaningful percentage. Figures are shown as raw counts; no ranking or score is applied.</Alert>}
              <Dl cols={3} items={[['Deliveries', perf.data.deliveries], ['Successful', perf.data.successful], ['On time', perf.data.on_time], ['Late', perf.data.late], ['Late (excused, external cause)', perf.data.late_excused],
                ['On-time rate', perf.data.rankable ? fmtPct(perf.data.on_time_pct) : 'Not enough data'], ['On-time rate (adjusted)', perf.data.rankable ? fmtPct(perf.data.on_time_adjusted_pct) : 'Not enough data'], ['Success rate', perf.data.rankable ? fmtPct(perf.data.success_pct) : 'Not enough data'],
                ['Runs completed', perf.data.assignments_completed], ['Delayed shipments', perf.data.delayed_shipments], ['Incidents', perf.data.incidents], ['Attendance', perf.data.attendance_days ? fmtPct(perf.data.attendance_pct) : 'No attendance recorded']]} />
            </>
          )}
        </Card>
      )}

      {tab === 'incidents' && <DataTable caption="Incidents" loading={incidents.loading} error={incidents.error} onRetry={incidents.reload} rows={incidents.data}
        columns={[{ key: 'reference', header: 'Reference' }, { key: 'category', header: 'Type', render: (r) => String(r.category || r.incident_type || '').replace(/_/g, ' ') }, { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} map={INCIDENT_STATUS} /> }, { key: 'occurred_at', header: 'When', render: (r) => fmtDateTime(r.occurred_at) }]} />}

      <EditModal key={edit ? 'open' : 'closed'} open={edit} onClose={() => setEdit(false)} driver={dr} onSaved={d.reload} />
      <ConfirmDialog open={toggle} onClose={() => setToggle(false)} tone={dr.is_active === false ? 'primary' : 'danger'} title={dr.is_active === false ? 'Reactivate account?' : 'Deactivate account?'}
        message={dr.is_active === false ? 'The driver will be able to sign in again.' : 'The driver will be signed out of access immediately and cannot sign in. History is kept.'}
        confirmLabel={dr.is_active === false ? 'Reactivate' : 'Deactivate'} onConfirm={async () => { await setAccountActive(dr.profile_id, dr.is_active === false); d.reload() }} />
    </>
  )
}
