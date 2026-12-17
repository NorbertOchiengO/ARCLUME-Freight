import { useQuery } from '../../hooks/useQuery.js'
import { myAttendance, mySchedule } from '../../services/attendance/attendanceService.js'
import { addDaysISO, fmtDate, fmtDuration, fmtTime, todayISO } from '../../lib/format.js'
import { ATTENDANCE_STATUS } from '../../lib/status.js'
import { Badge, EmptyState, ErrorState, Skeleton, StatusBadge } from '../../components/app/index.js'
import { Big, Section } from './ui.jsx'

export default function Attendance() {
  const att = useQuery(() => myAttendance(31), [])
  const sched = useQuery(() => mySchedule(todayISO(), addDaysISO(todayISO(), 6)), [])
  if (att.error) return <ErrorState error={att.error} onRetry={att.reload} />
  if (!att.data) return <Skeleton className="h-40" />
  const rows = att.data
  const count = (s) => rows.filter((r) => r.status === s).length
  return (
    <>
      <Big>Attendance</Big>
      <div className="mb-6 grid grid-cols-3 gap-3 text-center">{[['Present', count('present')], ['Late', count('late')], ['Absent', count('absent')]].map(([k, v]) => <div key={k} className="rounded-sm border border-line bg-white p-3"><p className="text-2xl font-extrabold text-navy">{v}</p><p className="text-xs text-slate">{k} (30 days)</p></div>)}</div>
      <Section title="Upcoming shifts">
        {!sched.data?.length ? <p className="text-sm text-slate">No shifts scheduled in the next 7 days.</p> : <ul className="space-y-1.5 text-sm">{sched.data.map((s) => <li key={s.id} className="flex justify-between rounded-sm border border-line bg-white px-3 py-2"><span>{fmtDate(s.work_date)}</span><span className="text-slate">{s.shifts?.name} {s.shifts?.start_time?.slice(0, 5)}–{s.shifts?.end_time?.slice(0, 5)}</span></li>)}</ul>}
      </Section>
      <Section title="History">
        {rows.length === 0 ? <EmptyState title="No attendance yet" /> : <ul className="space-y-2">{rows.map((r) => (
          <li key={r.id} className="rounded-sm border border-line bg-white p-3 text-sm"><div className="flex items-center justify-between"><strong className="text-navy">{fmtDate(r.work_date)}</strong><StatusBadge status={r.status} map={ATTENDANCE_STATUS} /></div>
            <p className="mt-1 text-slate">{fmtTime(r.clock_in)} – {fmtTime(r.clock_out)}{r.worked_minutes != null && ` · ${fmtDuration(r.worked_minutes)}`}{r.late_minutes > 0 && ` · ${r.late_minutes} min late`}</p>{r.corrected && <Badge tone="amber" className="mt-1">Corrected by admin</Badge>}</li>))}</ul>}
      </Section>
    </>
  )
}
