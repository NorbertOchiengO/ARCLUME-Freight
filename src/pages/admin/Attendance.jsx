import { getRegion } from '../../lib/region.js'
import { useMemo, useState } from 'react'
import { Download, Plus } from 'lucide-react'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { adminRecordAttendance, attendanceCorrections, listAttendance, listSchedule, listShifts, saveShift, scheduleDriver, unscheduleDriver } from '../../services/attendance/attendanceService.js'
import { listDrivers } from '../../services/drivers/driversService.js'
import { addDaysISO, downloadFile, fmtDate, fmtDateTime, fmtDuration, fmtTime, toCSV, todayISO } from '../../lib/format.js'
import { ATTENDANCE_STATUS } from '../../lib/status.js'
import { Badge, Btn, Card, CardHeader, DataTable, Drawer, EmptyState, Field, FormGrid, Modal, PageHeader, StatusBadge, Tabs, Timeline } from '../../components/app/index.js'

const mondayOf = (iso) => { const d = new Date(`${iso}T00:00:00`); const k = (d.getDay() + 6) % 7; d.setDate(d.getDate() - k); return d.toLocaleDateString('en-CA') }
const toIso = (local) => (local ? new Date(local).toISOString() : null)
const toLocal = (iso) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '')

function CorrectionModal({ drivers, value, defaultDate, onClose, onSaved }) {
  const { busy, run } = useAction()
  const [f, setF] = useState({ driverId: value?.driver_id || '', date: value?.work_date || defaultDate, status: value?.status || 'present', clockIn: toLocal(value?.clock_in), clockOut: toLocal(value?.clock_out), overtime: value?.overtime_minutes ?? '', reason: '' })
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const bad = f.clockIn && f.clockOut && f.clockOut < f.clockIn
  async function submit(e) {
    e.preventDefault()
    if (await run(() => adminRecordAttendance({ ...f, clockIn: toIso(f.clockIn), clockOut: toIso(f.clockOut), overtime: f.overtime === '' ? null : Number(f.overtime) }), { success: 'Attendance recorded and audited' })) { onSaved(); onClose() }
  }
  return (
    <Modal open onClose={onClose} title={value ? 'Correct attendance' : 'Record attendance'} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="att-form" loading={busy} disabled={!f.driverId || f.reason.trim().length < 3 || bad}>Save</Btn></>}>
      <form id="att-form" onSubmit={submit} className="space-y-4">
        <FormGrid>
          <Field as="select" label="Driver" required disabled={!!value} placeholder="Select driver…" value={f.driverId} onChange={set('driverId')} options={drivers.map((d) => ({ value: d.id, label: `${d.full_name} (${d.driver_code})` }))} />
          <Field label="Date" type="date" required disabled={!!value} value={f.date} max={todayISO()} onChange={set('date')} />
          <Field as="select" label="Status" value={f.status} onChange={set('status')} options={Object.entries(ATTENDANCE_STATUS).map(([value, m]) => ({ value, label: m.label }))} />
          <Field label="Overtime (min)" type="number" min="0" value={f.overtime} onChange={set('overtime')} />
          <Field label="Clock in" type="datetime-local" value={f.clockIn} onChange={set('clockIn')} />
          <Field label="Clock out" type="datetime-local" value={f.clockOut} onChange={set('clockOut')} error={bad ? 'Clock out is before clock in' : undefined} />
        </FormGrid>
        <Field as="textarea" label="Reason for this change" required value={f.reason} onChange={set('reason')} hint="Stored permanently with the before/after values." />
      </form>
    </Modal>
  )
}

function History({ row, onClose }) {
  const { data } = useQuery(() => attendanceCorrections(row.id), [row.id])
  return (
    <Drawer open onClose={onClose} title="Correction history" subtitle={`${row.drivers?.profiles?.full_name} · ${fmtDate(row.work_date)}`} width="max-w-lg">
      <Timeline empty="No corrections have been made." items={(data || []).map((c) => ({ id: c.id, title: `Changed to ${c.corrected?.status}`, at: c.created_at, meta: c.profiles?.full_name || 'Unknown', body: `Reason: ${c.reason}. Before: ${c.original?.status}${c.original?.clock_in ? `, in ${fmtTime(c.original.clock_in)}` : ''}${c.original?.clock_out ? `, out ${fmtTime(c.original.clock_out)}` : ''}.` }))} />
    </Drawer>
  )
}

function Records({ drivers, from, to }) {
  const [driver, setDriver] = useState('')
  const [modal, setModal] = useState(null)
  const [hist, setHist] = useState(null)
  const { data, loading, error, reload } = useQuery(() => listAttendance(from, to, driver || undefined), [from, to, driver])
  const rows = data || []
  const summary = useMemo(() => ({ present: rows.filter((r) => r.status === 'present').length, late: rows.filter((r) => r.status === 'late').length, absent: rows.filter((r) => r.status === 'absent').length, leave: rows.filter((r) => r.status === 'approved_leave').length, minutes: rows.reduce((a, r) => a + (r.worked_minutes || 0), 0), ot: rows.reduce((a, r) => a + (r.overtime_minutes || 0), 0) }), [rows])
  const exportCsv = () => downloadFile(`attendance_${from}_${to}.csv`, toCSV(rows.map((r) => ({ date: r.work_date, driver: r.drivers?.profiles?.full_name, code: r.drivers?.driver_code, status: r.status, clock_in: r.clock_in, clock_out: r.clock_out, late_minutes: r.late_minutes, overtime_minutes: r.overtime_minutes, worked_minutes: r.worked_minutes, corrected: r.corrected ? 'yes' : 'no' })),
    [{ key: 'date', label: 'Date' }, { key: 'driver', label: 'Driver' }, { key: 'code', label: 'Code' }, { key: 'status', label: 'Status' }, { key: 'clock_in', label: 'Clock in' }, { key: 'clock_out', label: 'Clock out' }, { key: 'late_minutes', label: 'Late (min)' }, { key: 'overtime_minutes', label: 'Overtime (min)' }, { key: 'worked_minutes', label: 'Worked (min)' }, { key: 'corrected', label: 'Corrected' }]))
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[['Present', summary.present], ['Late', summary.late], ['Absent', summary.absent], ['On leave', summary.leave], ['Hours worked', (summary.minutes / 60).toFixed(1)]].map(([k, v]) => <Card key={k} className="!p-3"><p className="text-xs uppercase tracking-wide text-slate">{k}</p><p className="text-2xl font-extrabold text-navy">{v}</p></Card>)}
      </div>
      <DataTable caption="Attendance records" rows={rows} loading={loading} error={error} onRetry={reload} mobileTitle="work_date" empty={<EmptyState title="No attendance records in this period" />}
        toolbar={<><select aria-label="Driver" value={driver} onChange={(e) => setDriver(e.target.value)} className="min-h-10 rounded-sm border border-slate-300 bg-white px-2 text-sm"><option value="">All drivers</option>{drivers.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}</select>
          <div className="ml-auto flex gap-2"><Btn size="sm" icon={Download} onClick={exportCsv} disabled={!rows.length}>CSV</Btn><Btn size="sm" variant="primary" icon={Plus} onClick={() => setModal({})}>Record / correct</Btn></div></>}
        columns={[{ key: 'work_date', header: 'Date', render: (r) => fmtDate(r.work_date) }, { key: 'driver', header: 'Driver', render: (r) => r.drivers?.profiles?.full_name }, { key: 'status', header: 'Status', render: (r) => <span className="flex gap-1"><StatusBadge status={r.status} map={ATTENDANCE_STATUS} />{r.corrected && <Badge tone="amber">Corrected</Badge>}</span> },
          { key: 'in', header: 'In', render: (r) => fmtTime(r.clock_in) }, { key: 'out', header: 'Out', render: (r) => fmtTime(r.clock_out) }, { key: 'late', header: 'Late', align: 'right', render: (r) => (r.late_minutes ? `${r.late_minutes}m` : '—') },
          { key: 'worked', header: 'Worked', align: 'right', render: (r) => (r.worked_minutes != null ? fmtDuration(r.worked_minutes) : '—') }, { key: 'actions', header: '', render: (r) => <span className="flex gap-1"><Btn size="sm" onClick={() => setModal(r)}>Correct</Btn>{r.corrected && <Btn size="sm" variant="ghost" onClick={() => setHist(r)}>History</Btn>}</span> }]} />
      {modal && <CorrectionModal drivers={drivers} value={modal.id ? modal : null} defaultDate={to} onClose={() => setModal(null)} onSaved={reload} />}
      {hist && <History row={hist} onClose={() => setHist(null)} />}
    </>
  )
}

function Schedule({ drivers }) {
  const [week, setWeek] = useState(mondayOf(todayISO()))
  const days = Array.from({ length: 7 }, (_, i) => addDaysISO(week, i))
  const shifts = useQuery(() => listShifts(), [])
  const sched = useQuery(() => listSchedule(days[0], days[6]), [week])
  const { run } = useAction()
  const [shiftModal, setShiftModal] = useState(null)
  const cell = (d, date) => sched.data?.find((s) => s.driver_id === d.id && s.work_date === date)
  async function change(d, date, shiftId) {
    const cur = cell(d, date)
    const ok = await run(() => (shiftId ? scheduleDriver(d.id, shiftId, date) : cur && unscheduleDriver(cur.id)))
    if (ok) sched.reload()
  }
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Shifts" actions={<Btn size="sm" icon={Plus} onClick={() => setShiftModal({})}>New shift</Btn>} />
        <ul className="flex flex-wrap gap-2">{(shifts.data || []).map((s) => <li key={s.id}><button type="button" onClick={() => setShiftModal(s)} className="rounded-sm border border-line px-3 py-2 text-left text-sm hover:border-navy"><span className="font-semibold text-navy">{s.name}</span> <span className="text-slate">{s.start_time?.slice(0, 5)}–{s.end_time?.slice(0, 5)} · grace {s.grace_minutes}m{!s.is_active && ' · inactive'}</span></button></li>)}</ul>
      </Card>
      <Card padded={false} className="overflow-x-auto">
        <div className="flex items-center justify-between gap-3 border-b border-line p-4"><p className="font-bold text-navy">Week of {fmtDate(week)}</p><div className="flex gap-2"><Btn size="sm" onClick={() => setWeek(addDaysISO(week, -7))}>← Previous</Btn><Btn size="sm" onClick={() => setWeek(mondayOf(todayISO()))}>This week</Btn><Btn size="sm" onClick={() => setWeek(addDaysISO(week, 7))}>Next →</Btn></div></div>
        <table className="w-full min-w-[820px] text-sm"><caption className="sr-only">Weekly shift schedule</caption>
          <thead className="bg-warm text-xs uppercase text-slate"><tr><th scope="col" className="px-4 py-2 text-left">Driver</th>{days.map((d) => <th scope="col" key={d} className="px-2 py-2 text-left">{new Date(`${d}T00:00:00`).toLocaleDateString(getRegion()?.locale || undefined, { weekday: 'short', day: 'numeric' })}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">{drivers.map((d) => <tr key={d.id}><th scope="row" className="px-4 py-2 text-left font-semibold text-navy">{d.full_name}</th>{days.map((date) => (
            <td key={date} className="px-1 py-1.5"><select aria-label={`${d.full_name} ${date}`} value={cell(d, date)?.shift_id || ''} onChange={(e) => change(d, date, e.target.value)} className="w-full rounded-sm border border-slate-200 bg-white px-1 py-1.5 text-xs"><option value="">Off</option>{(shifts.data || []).filter((s) => s.is_active || s.id === cell(d, date)?.shift_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></td>))}</tr>)}</tbody></table>
      </Card>
      {shiftModal && <ShiftModal value={shiftModal} onClose={() => setShiftModal(null)} onSaved={shifts.reload} />}
    </div>
  )
}
function ShiftModal({ value, onClose, onSaved }) {
  const { busy, run } = useAction()
  const [f, setF] = useState({ name: '', start_time: '08:00', end_time: '17:00', grace_minutes: 10, is_active: true, ...value })
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  async function submit(e) { e.preventDefault(); if (await run(() => saveShift({ ...f, start_time: f.start_time.slice(0, 5), end_time: f.end_time.slice(0, 5) }), { success: 'Shift saved' })) { onSaved(); onClose() } }
  return (
    <Modal open onClose={onClose} size="sm" title={f.id ? 'Edit shift' : 'New shift'} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="sh-form" loading={busy} disabled={!f.name.trim()}>Save</Btn></>}>
      <form id="sh-form" onSubmit={submit} className="space-y-4"><Field label="Name" required value={f.name} onChange={set('name')} />
        <FormGrid><Field label="Start" type="time" value={f.start_time?.slice(0, 5)} onChange={set('start_time')} /><Field label="End" type="time" value={f.end_time?.slice(0, 5)} onChange={set('end_time')} /></FormGrid>
        <Field label="Grace period (minutes)" type="number" min="0" value={f.grace_minutes} onChange={set('grace_minutes')} hint="Clock-ins after this are marked late." />
        <Field as="select" label="Status" value={String(f.is_active)} onChange={(e) => setF((x) => ({ ...x, is_active: e.target.value === 'true' }))} options={[{ value: 'true', label: 'Active' }, { value: 'false', label: 'Inactive' }]} /></form>
    </Modal>
  )
}

export default function Attendance() {
  const [tab, setTab] = useState('today')
  const [range, setRange] = useState('week')
  const today = todayISO()
  const bounds = { today: [today, today], week: [mondayOf(today), today], month: [`${today.slice(0, 8)}01`, today] }
  const [from, to] = bounds[tab === 'today' ? 'today' : range]
  const { data } = useQuery(() => listDrivers({ filter: 'active', pageSize: 200 }), [])
  const drivers = data?.data || []
  return (
    <>
      <PageHeader title="Attendance" subtitle="Clock-ins are recorded by drivers with a server timestamp. Admin changes are audited." />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[{ value: 'today', label: 'Today' }, { value: 'reports', label: 'Reports' }, { value: 'schedule', label: 'Shifts & schedule' }]} />
      {tab === 'reports' && <div className="mb-4 flex gap-2" role="group" aria-label="Period">{[['week', 'This week'], ['month', 'This month']].map(([k, l]) => <Btn key={k} size="sm" variant={range === k ? 'secondary' : 'outline'} onClick={() => setRange(k)}>{l}</Btn>)}</div>}
      {tab !== 'schedule' ? <Records key={`${tab}-${range}`} drivers={drivers} from={from} to={to} /> : <Schedule drivers={drivers} />}
    </>
  )
}
