import { Link } from 'react-router-dom'
import { AlertTriangle, Boxes, CalendarCheck, ClipboardList, FileText, Receipt, ShieldAlert, Truck, Users, Wallet, Gauge, Clock } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { dashboard, deliverySeries } from '../../services/reports/reportsService.js'
import { addDaysISO, fmtDate, fmtDateTime, fmtMoney, fmtPct, todayISO } from '../../lib/format.js'
import { SHIPMENT_STATUS } from '../../lib/status.js'
import { BarChart, Card, CardHeader, Donut, EmptyState, ErrorState, PageHeader, StatCard, StatusBadge, Alert } from '../../components/app/index.js'

export default function Overview() {
  const { profile, can } = useAuth()
  const { data: d, loading, error, reload } = useQuery(dashboard, [])
  const to = todayISO()
  const { data: series } = useQuery(() => deliverySeries(addDaysISO(to, -13), to), [to])

  if (error) return <><PageHeader title="Overview" /><Card><ErrorState error={error} onRetry={reload} /></Card></>
  const s = d?.shipments, dr = d?.drivers, v = d?.vehicles, f = d?.finance, a = d?.attendance_today
  const byStatus = Object.entries(s?.by_status || {}).map(([k, n]) => ({ label: SHIPMENT_STATUS[k]?.label || k, value: n }))
  const chart = (series || []).map((r) => ({ label: fmtDate(r.day, { day: '2-digit', month: 'short', year: undefined }), value: Number(r.delivered ?? r.total ?? 0) }))
  const alerts = [
    dr?.licence_expired > 0 && { text: `${dr.licence_expired} active driver${dr.licence_expired > 1 ? 's have' : ' has'} an expired licence`, to: '/admin/drivers' },
    v?.compliance_alerts > 0 && { text: `${v.compliance_alerts} vehicle${v.compliance_alerts > 1 ? 's' : ''} with insurance/inspection expiring within 30 days`, to: '/admin/vehicles' },
    d?.open_incidents > 0 && { text: `${d.open_incidents} open incident${d.open_incidents > 1 ? 's' : ''}`, to: '/admin/incidents' },
    s?.delayed > 0 && { text: `${s.delayed} delayed or overdue shipment${s.delayed > 1 ? 's' : ''}`, to: '/admin/shipments?group=delayed' },
  ].filter(Boolean)

  return (
    <>
      <PageHeader title={`Welcome, ${profile?.full_name?.split(' ')[0] || ''}`} subtitle="Live operational picture, calculated from current records." />
      {alerts.length > 0 && (
        <Alert tone="warning" title="Needs attention" className="mb-6">
          <ul className="mt-1 space-y-1">{alerts.map((x) => <li key={x.text}><Link to={x.to} className="font-medium underline">{x.text}</Link></li>)}</ul>
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard loading={loading} label="Active shipments" value={s?.active} icon={Boxes} tone="orange" to="/admin/shipments?group=active" hint={`${s?.total ?? 0} in total`} />
        <StatCard loading={loading} label="Pending dispatch" value={s?.pending_dispatch} icon={Clock} tone="blue" to="/admin/shipments?group=pending_dispatch" hint="Awaiting assignment or release" />
        <StatCard loading={loading} label="Delayed / overdue" value={s?.delayed} icon={AlertTriangle} tone="red" to="/admin/shipments?group=delayed" />
        <StatCard loading={loading} label="Completed" value={s?.completed} icon={Boxes} tone="green" to="/admin/shipments?group=completed" />
        <StatCard loading={loading} label="Drivers on duty" value={dr?.on_duty} icon={Users} to="/admin/attendance" hint={`${dr?.available ?? 0} available · ${dr?.total ?? 0} active`} />
        <StatCard loading={loading} label="Vehicles in operation" value={v?.in_operation} icon={Truck} to="/admin/vehicles" hint={`${v?.available ?? 0} available · ${v?.maintenance ?? 0} off road`} />
        <StatCard loading={loading} label="Fleet utilisation" value={v?.utilisation_pct == null ? '—' : fmtPct(v.utilisation_pct)} icon={Gauge} to="/admin/vehicles" hint={`${v?.owned ?? 0} owned · ${v?.hired ?? 0} hired`} />
        <StatCard loading={loading} label="Open incidents" value={d?.open_incidents} icon={ShieldAlert} tone="red" to="/admin/incidents" />
        {can('expenses.review') && <StatCard loading={loading} label="Expenses to review" value={d?.pending_expenses} icon={Wallet} tone="amber" to="/admin/expenses" />}
        <StatCard loading={loading} label="Documents to review" value={d?.pending_documents} icon={FileText} tone="amber" to="/admin/documents" />
        <StatCard loading={loading} label="New quote requests" value={d?.new_quotes} icon={ClipboardList} tone="blue" to="/admin/quotes" />
        <StatCard loading={loading} label="Present today" value={a ? `${a.present + a.late}/${a.scheduled}` : '—'} icon={CalendarCheck} to="/admin/attendance" hint={a ? `${a.late} late · ${a.absent} absent` : undefined} />
      </div>

      {f && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Revenue this month" value={fmtMoney(f.revenue_month, f.currency)} icon={Receipt} to="/admin/finance" tone="green" />
          <StatCard label="Collected this month" value={fmtMoney(f.collected_month, f.currency)} icon={Receipt} to="/admin/finance" />
          <StatCard label="Outstanding" value={fmtMoney(f.outstanding_amount, f.currency)} icon={Receipt} to="/admin/finance" hint={`${f.outstanding_count} invoices`} tone="amber" />
          <StatCard label="Overdue" value={fmtMoney(f.overdue_amount, f.currency)} icon={Receipt} to="/admin/finance" tone="red" hint={f.pending_approval ? `${f.pending_approval} awaiting approval` : undefined} />
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Deliveries completed, last 14 days" subtitle="Count of shipments delivered per day" />
          <BarChart data={chart} ariaLabel="Deliveries per day" />
        </Card>
        <Card>
          <CardHeader title="Shipments by status" />
          <Donut data={byStatus} centre={s?.total} ariaLabel="Shipments by status" />
        </Card>
        <Card className="lg:col-span-2" padded={false}>
          <div className="p-5 pb-0"><CardHeader title="Upcoming arrivals" /></div>
          {d?.upcoming?.length ? (
            <ul className="divide-y divide-line">
              {d.upcoming.map((u) => (
                <li key={u.id}><Link to={`/admin/shipments/${u.id}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 hover:bg-warm">
                  <span><span className="font-semibold text-navy">{u.reference}</span> <span className="text-sm text-slate">→ {u.destination_name} · {u.customer_name}</span></span>
                  <span className="flex items-center gap-3 text-sm text-slate">{fmtDateTime(u.est_arrival)}<StatusBadge status={u.status} map={SHIPMENT_STATUS} /></span>
                </Link></li>
              ))}
            </ul>
          ) : <EmptyState title="No upcoming arrivals" />}
        </Card>
        <Card padded={false}>
          <div className="p-5 pb-0"><CardHeader title="Recent activity" /></div>
          {d?.activity?.length ? (
            <ul className="divide-y divide-line">
              {d.activity.map((x, i) => (
                <li key={i} className="px-5 py-3 text-sm"><Link to={`/admin/shipments/${x.shipment_id}`} className="font-semibold text-navy hover:underline">{x.reference}</Link> → {SHIPMENT_STATUS[x.to_status]?.label || x.to_status}
                  <p className="text-xs text-slate">{fmtDateTime(x.created_at)}{x.note ? ` · ${x.note}` : ''}</p></li>
              ))}
            </ul>
          ) : <EmptyState title="No activity yet" />}
        </Card>
      </div>
    </>
  )
}
