import { useMemo, useState } from 'react'
import { Download, Printer } from 'lucide-react'
import { useQuery } from '../../hooks/useQuery.js'
import { attendanceReport, deliverySeries, driverPerformance, expensesReport, invoicesReport, shipmentsReport, vehicleUtilisation } from '../../services/reports/reportsService.js'
import { addDaysISO, downloadFile, fmtDate, fmtKm, fmtMoney, fmtNumber, fmtPct, toCSV, todayISO } from '../../lib/format.js'
import { Alert, Btn, Card, CardHeader, DataTable, EmptyState, ErrorState, Field, PageHeader, Tabs, BarChart, LineChart, Donut } from '../../components/app/index.js'

const TABS = [['delivery', 'Delivery'], ['drivers', 'Drivers'], ['vehicles', 'Vehicles'], ['finance', 'Finance'], ['attendance', 'Attendance']]

function Export({ name, rows, columns, from, to }) {
  return <Btn size="sm" icon={Download} disabled={!rows?.length} onClick={() => downloadFile(`${name}_${from}_${to}.csv`, toCSV(rows, columns))}>CSV</Btn>
}
const flat = (rows, map) => (rows || []).map(map)

export default function Reports() {
  const [tab, setTab] = useState('delivery')
  const [from, setFrom] = useState(addDaysISO(todayISO(), -29))
  const [to, setTo] = useState(todayISO())
  const bad = from > to
  const enabled = !bad
  const series = useQuery(() => deliverySeries(from, to), [from, to], { enabled: enabled && tab === 'delivery' })
  const ships = useQuery(() => shipmentsReport(from, to), [from, to], { enabled: enabled && tab === 'delivery' })
  const drivers = useQuery(() => driverPerformance(from, to), [from, to], { enabled: enabled && tab === 'drivers' })
  const vehicles = useQuery(() => vehicleUtilisation(from, to), [from, to], { enabled: enabled && tab === 'vehicles' })
  const invoices = useQuery(() => invoicesReport(from, to), [from, to], { enabled: enabled && tab === 'finance' })
  const expenses = useQuery(() => expensesReport(from, to), [from, to], { enabled: enabled && tab === 'finance' })
  const att = useQuery(() => attendanceReport(from, to), [from, to], { enabled: enabled && tab === 'attendance' })

  const sum = (rows, k) => (rows || []).reduce((a, r) => a + Number(r[k] || 0), 0)
  const s = series.data || []
  const del = sum(s, 'delivered'); const onT = sum(s, 'on_time'); const late = sum(s, 'late')
  const byStatus = useMemo(() => { const m = {}; (ships.data || []).forEach((r) => { m[r.status] = (m[r.status] || 0) + 1 }); return Object.entries(m).map(([label, value]) => ({ label: label.replace(/_/g, ' '), value })) }, [ships.data])
  const fin = useMemo(() => { const i = invoices.data || []; const live = i.filter((x) => x.status !== 'void' && x.status !== 'draft'); return { invoiced: sum(live, 'total'), paid: sum(live, 'amount_paid'), count: live.length, expenses: sum((expenses.data || []).filter((e) => e.status === 'approved'), 'amount') } }, [invoices.data, expenses.data]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageHeader title="Reports" subtitle="Calculated from live records for the selected period. Nothing here is estimated or sample data."
        actions={<span className="print:hidden"><Btn icon={Printer} onClick={() => window.print()}>Print / save PDF</Btn></span>} />
      <Card className="mb-5 print:hidden"><div className="flex flex-wrap items-end gap-4">
        <Field label="From" type="date" max={to} value={from} onChange={(e) => setFrom(e.target.value)} />
        <Field label="To" type="date" min={from} max={todayISO()} value={to} onChange={(e) => setTo(e.target.value)} />
        <div className="flex gap-2">{[['7 days', 6], ['30 days', 29], ['90 days', 89]].map(([l, d]) => <Btn key={l} size="sm" onClick={() => { setFrom(addDaysISO(todayISO(), -d)); setTo(todayISO()) }}>Last {l}</Btn>)}</div>
      </div>{bad && <p className="mt-2 text-sm font-medium text-red-700">“From” must be before “To”.</p>}</Card>
      <p className="mb-3 hidden text-sm print:block">Period: {fmtDate(from)} – {fmtDate(to)}</p>
      <Tabs className="mb-5 print:hidden" value={tab} onChange={setTab} tabs={TABS.map(([value, label]) => ({ value, label }))} />

      {tab === 'delivery' && (series.error ? <ErrorState error={series.error} onRetry={series.reload} /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[['Delivered', del], ['On time', onT], ['Late', late], ['On-time rate', del ? fmtPct((onT / del) * 100) : '—']].map(([k, v]) => <Card key={k} className="!p-3"><p className="text-xs uppercase tracking-wide text-slate">{k}</p><p className="text-2xl font-extrabold text-navy">{v}</p></Card>)}</div>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card><CardHeader title="Deliveries per day" /><LineChart ariaLabel="Deliveries per day" data={s.map((d) => ({ label: fmtDate(d.day, { year: undefined }), value: Number(d.delivered) }))} /></Card>
            <Card><CardHeader title="Shipments created by status" /><Donut ariaLabel="Shipments by status" data={byStatus} centre={ships.data?.length ?? ''} /></Card>
          </div>
          <Card padded={false}><div className="flex items-center justify-between p-4"><h2 className="font-bold text-navy">Shipments in period</h2><span className="print:hidden"><Export name="shipments" from={from} to={to} rows={ships.data} columns={['reference', 'customer_name', 'origin_name', 'destination_name', 'status', 'est_arrival', 'actual_arrival', 'driver_name', 'vehicle_registration', 'total_weight_kg'].map((key) => ({ key, label: key }))} /></span></div>
            <DataTable caption="Shipments" rows={(ships.data || []).slice(0, 200)} loading={ships.loading} mobileTitle="reference" empty={<EmptyState title="No shipments in this period" />}
              columns={[{ key: 'reference', header: 'Reference' }, { key: 'customer_name', header: 'Customer' }, { key: 'status', header: 'Status', render: (r) => r.status.replace(/_/g, ' ') }, { key: 'actual_arrival', header: 'Delivered', render: (r) => fmtDate(r.actual_arrival) }]} /></Card>
          {(ships.data?.length || 0) > 200 && <p className="text-xs text-slate">Showing 200 of {ships.data.length}; the CSV contains all rows.</p>}
        </div>))}

      {tab === 'drivers' && (
        <div className="space-y-4">
          <Alert tone="info">Percentages are only shown once a driver has enough deliveries to be meaningful, and delays with an external documented cause (traffic, weather, closures…) are excluded from the adjusted on-time figure. There is no composite “score”.</Alert>
          <div className="flex justify-end print:hidden"><Export name="driver_performance" from={from} to={to} rows={drivers.data} columns={['driver_name', 'driver_code', 'deliveries', 'successful', 'on_time', 'late', 'late_excused', 'on_time_pct', 'on_time_adjusted_pct', 'success_pct', 'incidents', 'attendance_days', 'attendance_late', 'attendance_absent'].map((key) => ({ key, label: key }))} /></div>
          <DataTable caption="Driver performance" rows={drivers.data} loading={drivers.loading} error={drivers.error} onRetry={drivers.reload} mobileTitle="driver_name" empty={<EmptyState title="No driver activity in this period" />}
            columns={[{ key: 'driver_name', header: 'Driver' }, { key: 'deliveries', header: 'Deliveries', align: 'right' }, { key: 'successful', header: 'Successful', align: 'right' }, { key: 'on_time_pct', header: 'On time', align: 'right', render: (r) => (r.rankable ? fmtPct(r.on_time_pct) : <span className="text-xs text-slate">Not enough trips</span>) },
              { key: 'adj', header: 'On time (adj.)', align: 'right', hideOnMobile: true, render: (r) => (r.rankable ? fmtPct(r.on_time_adjusted_pct) : '—') }, { key: 'late_excused', header: 'Excused late', align: 'right', hideOnMobile: true },
              { key: 'incidents', header: 'Incidents', align: 'right' }, { key: 'att', header: 'Attendance', align: 'right', render: (r) => (r.attendance_days ? fmtPct(r.attendance_pct) : '—') }]} />
        </div>)}

      {tab === 'vehicles' && (
        <div className="space-y-4">
          <div className="grid gap-5 lg:grid-cols-2"><Card><CardHeader title="Utilisation % (days used / days in period)" /><BarChart ariaLabel="Vehicle utilisation" format={(v) => `${v}%`} data={(vehicles.data || []).map((v) => ({ label: v.registration_number, value: Number(v.utilisation_pct || 0) }))} /></Card>
            <Card><CardHeader title="Distance driven" /><BarChart ariaLabel="Distance driven" color="#f28c28" format={(v) => fmtKm(v)} data={(vehicles.data || []).map((v) => ({ label: v.registration_number, value: Number(v.km_driven || 0) }))} /></Card></div>
          <div className="flex justify-end print:hidden"><Export name="vehicle_utilisation" from={from} to={to} rows={vehicles.data} columns={['registration_number', 'fleet_id', 'ownership_type', 'trips', 'days_used', 'km_driven', 'utilisation_pct', 'fuel_cost', 'maintenance_cost', 'other_expense_cost'].map((key) => ({ key, label: key }))} /></div>
          <DataTable caption="Vehicle utilisation" rows={vehicles.data} loading={vehicles.loading} error={vehicles.error} onRetry={vehicles.reload} mobileTitle="registration_number" empty={<EmptyState title="No vehicles" />}
            columns={[{ key: 'registration_number', header: 'Vehicle' }, { key: 'ownership_type', header: 'Ownership' }, { key: 'trips', header: 'Trips', align: 'right' }, { key: 'days_used', header: 'Days used', align: 'right' }, { key: 'km_driven', header: 'Km', align: 'right', render: (r) => fmtNumber(r.km_driven, 1) },
              { key: 'utilisation_pct', header: 'Util.', align: 'right', render: (r) => fmtPct(r.utilisation_pct) }, { key: 'fuel_cost', header: 'Fuel', align: 'right', render: (r) => fmtMoney(r.fuel_cost) }, { key: 'maintenance_cost', header: 'Maintenance', align: 'right', render: (r) => fmtMoney(r.maintenance_cost) }]} />
        </div>)}

      {tab === 'finance' && (
        <div className="space-y-5">
          {(invoices.error || expenses.error) && <ErrorState error={invoices.error || expenses.error} onRetry={() => { invoices.reload(); expenses.reload() }} />}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[['Invoiced', fmtMoney(fin.invoiced)], ['Collected', fmtMoney(fin.paid)], ['Outstanding', fmtMoney(fin.invoiced - fin.paid)], ['Approved expenses', fmtMoney(fin.expenses)]].map(([k, v]) => <Card key={k} className="!p-3"><p className="text-xs uppercase tracking-wide text-slate">{k}</p><p className="text-xl font-extrabold text-navy">{v}</p></Card>)}</div>
          <p className="text-xs text-slate">Totals cover {fin.count} issued invoices created in the period (drafts and voids excluded).</p>
          <div className="flex justify-end gap-2 print:hidden"><Export name="invoices" from={from} to={to} rows={flat(invoices.data, (r) => ({ ...r, customer: r.customers?.name, shipment: r.shipments?.reference }))} columns={['reference', 'customer', 'shipment', 'status', 'issue_date', 'due_date', 'subtotal', 'vat_amount', 'total', 'amount_paid', 'currency'].map((key) => ({ key, label: key }))} />
            <Export name="expenses" from={from} to={to} rows={flat(expenses.data, (r) => ({ ...r, vehicle: r.vehicles?.registration_number, driver: r.drivers?.profiles?.full_name }))} columns={['reference', 'expense_date', 'category', 'amount', 'currency', 'status', 'vehicle', 'driver'].map((key) => ({ key, label: key }))} /></div>
          <DataTable caption="Invoices" rows={(invoices.data || []).slice(0, 200)} loading={invoices.loading} mobileTitle="reference" empty={<EmptyState title="No invoices in this period" />}
            columns={[{ key: 'reference', header: 'Invoice' }, { key: 'customer', header: 'Customer', render: (r) => r.customers?.name }, { key: 'status', header: 'Status', render: (r) => r.status.replace(/_/g, ' ') }, { key: 'total', header: 'Total', align: 'right', render: (r) => fmtMoney(r.total, r.currency) }, { key: 'amount_paid', header: 'Paid', align: 'right', render: (r) => fmtMoney(r.amount_paid, r.currency) }]} />
        </div>)}

      {tab === 'attendance' && (
        <div className="space-y-4">
          <div className="flex justify-end print:hidden"><Export name="attendance" from={from} to={to} rows={flat(att.data, (r) => ({ ...r, driver: r.drivers?.profiles?.full_name }))} columns={['work_date', 'driver', 'status', 'clock_in', 'clock_out', 'late_minutes', 'overtime_minutes', 'worked_minutes'].map((key) => ({ key, label: key }))} /></div>
          <DataTable caption="Attendance" rows={(att.data || []).slice(0, 300)} loading={att.loading} error={att.error} onRetry={att.reload} mobileTitle="work_date" empty={<EmptyState title="No attendance records" />}
            columns={[{ key: 'work_date', header: 'Date', render: (r) => fmtDate(r.work_date) }, { key: 'driver', header: 'Driver', render: (r) => r.drivers?.profiles?.full_name }, { key: 'status', header: 'Status', render: (r) => r.status.replace(/_/g, ' ') }, { key: 'late_minutes', header: 'Late (min)', align: 'right' }, { key: 'overtime_minutes', header: 'OT (min)', align: 'right' }]} />
        </div>)}
    </>
  )
}
