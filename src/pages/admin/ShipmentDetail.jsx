import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { correctShipmentStatus, getShipment, getShipmentSecrets, setShipmentStatus, shipmentCargo, shipmentContainers, shipmentDocuments, shipmentHistory } from '../../services/shipments/shipmentsService.js'
import { fmtDateTime, fmtKg, fmtMoney } from '../../lib/format.js'
import { DOC_STATUS, DOC_TYPES, SHIPMENT_STATUS } from '../../lib/status.js'
import { Alert, Badge, Btn, Card, ConfirmDialog, DataTable, Dl, EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge, Tabs, Timeline } from '../../components/app/index.js'

// Mirror of app.shipment_transition_ok for button visibility only — the database is the authority.
const NEXT = {
  pending: ['on_hold', 'cancelled'], assigned: ['on_hold', 'cancelled'], ready_for_dispatch: ['on_hold', 'cancelled'],
  dispatched: ['delayed', 'on_hold'], in_transit: ['delayed', 'on_hold'], delayed: ['on_hold', 'cancelled'],
  on_hold: ['pending', 'cancelled'], delivered: ['completed'], partially_delivered: ['completed'], failed_delivery: ['pending', 'completed', 'cancelled'],
}
const NEEDS_REASON = ['on_hold', 'delayed', 'cancelled', 'failed_delivery']
const label = (s) => SHIPMENT_STATUS[s]?.label || s

export default function ShipmentDetail() {
  const { id } = useParams()
  const { can, role } = useAuth()
  const [tab, setTab] = useState('overview')
  const [change, setChange] = useState(null) // { to, correction }
  const s = useQuery(() => getShipment(id), [id])
  const hist = useQuery(() => shipmentHistory(id), [id])
  const cargo = useQuery(() => shipmentCargo(id), [id])
  const conts = useQuery(() => shipmentContainers(id), [id])
  const docs = useQuery(() => shipmentDocuments(id), [id])
  const secrets = useQuery(() => getShipmentSecrets(id).catch(() => null), [id])
  const { busy } = useAction()
  const reloadAll = () => { s.reload(); hist.reload(); docs.reload() }

  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />
  if (!s.data) return <Skeleton className="h-64 w-full" />
  const r = s.data
  const manage = can('shipments.manage')
  const options = (NEXT[r.status] || [])
  const allStatuses = Object.keys(SHIPMENT_STATUS).filter((x) => x !== r.status)

  return (
    <>
      <PageHeader back={<Link to="/admin/shipments" className="mb-2 inline-flex items-center gap-1 text-sm font-medium text-navy-2 hover:underline"><ArrowLeft size={14} />Shipments</Link>}
        eyebrow={r.customer_name} title={r.reference} subtitle={`${r.origin_name} → ${r.destination_name}`}
        actions={<>
          <StatusBadge status={r.status} map={SHIPMENT_STATUS} />{r.overdue && <Badge tone="red">Overdue</Badge>}
          {manage && options.map((o) => <Btn key={o} size="sm" variant={o === 'cancelled' ? 'danger-outline' : 'outline'} onClick={() => setChange({ to: o })} disabled={busy}>{o === 'completed' ? 'Mark completed' : `Set ${label(o).toLowerCase()}`}</Btn>)}
          {r.assignment_id && <Btn size="sm" to="/admin/dispatch">Open in dispatch</Btn>}
          {!r.assignment_id && r.status === 'pending' && can('dispatch.manage') && <Btn size="sm" variant="primary" to="/admin/dispatch">Allocate</Btn>}
        </>} />
      {r.status_reason && ['on_hold', 'delayed', 'cancelled', 'failed_delivery'].includes(r.status) && <Alert tone="warning" className="mb-4" title={`Reason: ${label(r.status)}`}>{r.status_reason}</Alert>}
      <Tabs value={tab} onChange={setTab} className="mb-5" tabs={[{ value: 'overview', label: 'Overview' }, { value: 'cargo', label: 'Cargo & containers', count: (cargo.data?.length || 0) + (conts.data?.length || 0) }, { value: 'history', label: 'Status history', count: hist.data?.length }, { value: 'docs', label: 'Documents', count: docs.data?.length }]} />

      {tab === 'overview' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Card><Dl items={[['Customer', r.customer_name], ['Priority', r.priority], ['Service', r.service_type], ['Quoted', r.quoted_amount != null ? fmtMoney(r.quoted_amount) : null],
            ['Origin', [r.origin_name, r.origin_address].filter(Boolean).join(' — ')], ['Destination', [r.destination_name, r.destination_address].filter(Boolean).join(' — ')],
            ['Consignee', [r.consignee_name, r.consignee_phone].filter(Boolean).join(' · ')], ['Total weight', fmtKg(r.total_weight_kg)],
            ['Planned departure', fmtDateTime(r.est_departure)], ['Planned arrival', fmtDateTime(r.est_arrival)], ['Actual departure', fmtDateTime(r.actual_departure)], ['Actual arrival', fmtDateTime(r.actual_arrival)],
            ['Special handling', r.special_handling], ['Internal notes', r.internal_notes]]} /></Card>
          <div className="space-y-5">
            <Card><Dl items={[['Assignment', r.assignment_reference], ['Driver', r.driver_name], ['Vehicle', r.vehicle_registration], ['Run window', r.scheduled_start ? `${fmtDateTime(r.scheduled_start)} → ${fmtDateTime(r.scheduled_end)}` : null]]} /></Card>
            {secrets.data && <Card><p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate">Customer tracking</p>
              <p className="mt-2 text-sm">Public reference <strong className="font-mono">{r.reference}</strong>{secrets.data.tracking_code && <> · access code <strong className="font-mono">{secrets.data.tracking_code}</strong></>}</p>
              {secrets.data.delivery_code && <p className="mt-1 text-sm">Delivery confirmation code <strong className="font-mono">{secrets.data.delivery_code}</strong></p>}</Card>}
          </div>
        </div>
      )}

      {tab === 'cargo' && (
        <div className="space-y-5">
          <DataTable caption="Cargo items" rows={cargo.data} loading={cargo.loading} error={cargo.error} mobileTitle="description" empty={<EmptyState title="No cargo items" />}
            columns={[{ key: 'description', header: 'Description' }, { key: 'quantity', header: 'Qty', align: 'right' }, { key: 'package_type', header: 'Package' }, { key: 'weight_kg', header: 'Weight', align: 'right', render: (c) => fmtKg(c.weight_kg) },
              { key: 'hazardous', header: 'Hazard', render: (c) => (c.hazardous ? <Badge tone="red">Hazardous</Badge> : '—') }, { key: 'handling_instructions', header: 'Handling', hideOnMobile: true }]} />
          <DataTable caption="Containers" rows={conts.data} loading={conts.loading} error={conts.error} mobileTitle="container_no" empty={<EmptyState title="No containers" />}
            columns={[{ key: 'container_no', header: 'Container' }, { key: 'container_type', header: 'Type' }, { key: 'seal_no', header: 'Seal' }, { key: 'gross_kg', header: 'Gross', align: 'right', render: (c) => fmtKg(c.gross_kg) }]} />
          {r.status !== 'pending' && <p className="text-sm text-slate">Cargo is locked once the shipment is allocated; use a revised cargo manifest document for changes.</p>}
        </div>
      )}

      {tab === 'history' && (
        <Card>
          {role === 'super_admin' && <div className="mb-4 flex flex-wrap items-center gap-2"><span className="text-sm font-semibold text-navy">Admin correction:</span>
            <select aria-label="Correct status to" className="min-h-9 rounded-sm border border-slate-300 bg-white px-2 text-sm" defaultValue="" onChange={(e) => { if (e.target.value) { setChange({ to: e.target.value, correction: true }); e.target.value = '' } }}>
              <option value="">Force status…</option>{allStatuses.map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>
            <span className="text-xs text-slate">Recorded in history as a correction with your reason.</span></div>}
          <Timeline items={(hist.data || []).slice().reverse().map((h) => ({ id: h.id, title: `${h.from_status ? `${label(h.from_status)} → ` : ''}${label(h.to_status)}${h.is_correction ? ' (correction)' : ''}`, at: h.created_at, meta: h.profiles?.full_name || 'System', body: h.note }))} />
        </Card>
      )}

      {tab === 'docs' && (
        <DataTable caption="Shipment documents" rows={docs.data} loading={docs.loading} error={docs.error} mobileTitle="reference" empty={<EmptyState title="No documents yet" text="Dispatch and delivery documents appear here as the shipment progresses." />}
          columns={[{ key: 'reference', header: 'Reference' }, { key: 'doc_type', header: 'Type', render: (d) => DOC_TYPES[d.doc_type] || d.doc_type }, { key: 'status', header: 'Status', render: (d) => <StatusBadge status={d.status} map={DOC_STATUS} /> }, { key: 'created_at', header: 'Created', render: (d) => fmtDateTime(d.created_at) }]} />
      )}

      <ConfirmDialog open={!!change} onClose={() => setChange(null)} tone={change?.to === 'cancelled' ? 'danger' : 'primary'}
        title={change?.correction ? `Correct status to ${label(change?.to)}` : `Change status to ${label(change?.to)}`}
        message={change?.correction ? 'Corrections bypass the normal workflow and are logged permanently.' : `Move ${r.reference} from ${label(r.status)} to ${label(change?.to)}.`}
        confirmLabel="Confirm" reasonLabel={change?.correction ? 'Reason for correction' : 'Reason / note'} reasonRequired={change?.correction || NEEDS_REASON.includes(change?.to)}
        onConfirm={async (reason) => { await (change.correction ? correctShipmentStatus(id, change.to, reason) : setShipmentStatus(id, change.to, reason)); reloadAll() }} />
    </>
  )
}
