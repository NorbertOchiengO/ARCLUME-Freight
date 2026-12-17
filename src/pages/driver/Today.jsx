import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, LogIn, LogOut } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useAction } from '../../hooks/useAction.js'
import { useOnlineStatus } from '../../hooks/useOnlineStatus.js'
import { useDriverBundle } from '../../hooks/useDriverBundle.js'
import { clockIn, clockOut } from '../../services/attendance/attendanceService.js'
import { currentPosition } from '../../services/tracking/gpsTracker.js'
import { fmtDateTime, fmtDuration, fmtTime } from '../../lib/format.js'
import { ASSIGNMENT_STATUS } from '../../lib/status.js'
import { Alert, Btn, Card, ErrorState, Skeleton, StatusBadge } from '../../components/app/index.js'
import { Big, Section, StaleNote } from './ui.jsx'

export default function Today() {
  const { profile } = useAuth()
  const online = useOnlineStatus()
  const b = useDriverBundle()
  const { busy, run } = useAction()
  const [locating, setLocating] = useState(false)
  if (b.error) return <ErrorState error={b.error} onRetry={b.reload} />
  if (!b.data) return <Skeleton className="h-48" />
  const { attendance: att, assignments, driver } = b.data
  const runs = assignments.filter((a) => a.status !== 'completed')
  const active = runs.find((a) => a.trip?.status === 'in_progress')
  const licenceDays = driver?.licence_expiry ? Math.ceil((new Date(driver.licence_expiry) - Date.now()) / 86400000) : null

  async function doClockIn() {
    setLocating(true)
    const pos = await currentPosition(6000) // optional: attendance proof only, never tracked afterwards
    setLocating(false)
    if (await run(() => clockIn(pos?.lat, pos?.lng), { success: 'Clocked in' })) b.reload()
  }
  async function doClockOut() { if (await run(() => clockOut(), { success: 'Clocked out' })) b.reload() }

  return (
    <>
      <Big>Hello, {profile.full_name.split(' ')[0]}</Big>
      <StaleNote stale={b.stale} savedAt={b.savedAt} />
      {licenceDays !== null && licenceDays <= 30 && <Alert tone={licenceDays < 0 ? 'error' : 'warning'} className="mb-4" title={licenceDays < 0 ? 'Your licence has expired' : 'Licence expiring soon'}>Expires {driver.licence_expiry}. Tell dispatch so you can be scheduled correctly.</Alert>}
      {active && <Link to="/driver/journey" className="mb-4 flex items-center justify-between rounded-sm bg-orange px-4 py-4 font-bold text-navy"><span>Journey in progress — continue</span><ChevronRight /></Link>}
      <Section title="Attendance">
        <Card>
          {!att?.clock_in ? (
            <><p className="text-sm text-slate">You haven’t clocked in today.</p>
              <Btn size="xl" variant="primary" icon={LogIn} className="mt-3 w-full" loading={busy || locating} disabled={!online} onClick={doClockIn}>Clock in</Btn>
              {!online && <p className="mt-2 text-xs text-slate">Clocking in needs a connection so the server can timestamp it.</p>}</>
          ) : !att.clock_out ? (
            <><p className="text-sm">Clocked in at <strong>{fmtTime(att.clock_in)}</strong>{att.status === 'late' && ` · ${att.late_minutes} min late`}</p>
              <Btn size="xl" icon={LogOut} className="mt-3 w-full" loading={busy} disabled={!online} onClick={doClockOut}>Clock out</Btn></>
          ) : <p className="text-sm">Worked <strong>{fmtDuration(att.worked_minutes)}</strong> today ({fmtTime(att.clock_in)} – {fmtTime(att.clock_out)}).</p>}
        </Card>
      </Section>
      <Section title="Your runs" action={<Link to="/driver/assignments" className="text-sm font-semibold text-navy-2 underline">All</Link>}>
        {runs.length === 0 ? <Card><p className="text-sm text-slate">No runs assigned right now.</p></Card> : (
          <ul className="space-y-3">{runs.map((a) => (
            <li key={a.id}><Link to={`/driver/assignments/${a.id}`} className="block rounded-sm border border-line bg-white p-4 shadow-card">
              <div className="flex items-center justify-between"><span className="font-bold text-navy">{a.reference}</span><StatusBadge status={a.status} map={ASSIGNMENT_STATUS} /></div>
              <p className="mt-1 text-sm text-slate">{fmtDateTime(a.scheduled_start)}</p>
              <p className="mt-1 text-sm">{a.vehicle?.registration} · {a.shipments.length} shipment{a.shipments.length === 1 ? '' : 's'}</p>
              {!a.cargo_acknowledged && <p className="mt-2 text-xs font-semibold text-amber-800">Cargo not yet acknowledged</p>}
            </Link></li>))}</ul>)}
      </Section>
    </>
  )
}
