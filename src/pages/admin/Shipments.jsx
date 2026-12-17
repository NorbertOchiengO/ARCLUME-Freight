import { useSearchParams, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useDebounce } from '../../hooks/useDebounce.js'
import { listShipments } from '../../services/shipments/shipmentsService.js'
import { fmtDateTime, fmtKg } from '../../lib/format.js'
import { SHIPMENT_STATUS } from '../../lib/status.js'
import { Btn, Chips, DataTable, EmptyState, PageHeader, SearchInput, StatusBadge, Badge } from '../../components/app/index.js'
import { useState } from 'react'

const GROUPS = [['', 'All'], ['active', 'Active'], ['pending_dispatch', 'Pending dispatch'], ['delayed', 'Delayed / overdue'], ['completed', 'Completed']]
const PAGE = 25

export default function Shipments() {
  const [sp, setSp] = useSearchParams()
  const nav = useNavigate()
  const { can } = useAuth()
  const group = sp.get('group') || ''
  const status = sp.get('status') || ''
  const page = Number(sp.get('page') || 1)
  const [search, setSearch] = useState(sp.get('q') || '')
  const q = useDebounce(search, 300)

  const set = (patch) => { const n = new URLSearchParams(sp); Object.entries(patch).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k))); if (!('page' in patch)) n.delete('page'); setSp(n, { replace: true }) }
  const { data, loading, error, reload } = useQuery(() => listShipments({ search: q, status, statusGroup: group, page, pageSize: PAGE }), [q, status, group, page])

  const columns = [
    { key: 'reference', header: 'Reference', render: (r) => r.reference },
    { key: 'customer_name', header: 'Customer' },
    { key: 'route', header: 'Route', render: (r) => `${r.origin_name} → ${r.destination_name}` },
    { key: 'status', header: 'Status', render: (r) => <span className="flex flex-wrap gap-1"><StatusBadge status={r.status} map={SHIPMENT_STATUS} />{r.overdue && <Badge tone="red">Overdue</Badge>}</span> },
    { key: 'driver_name', header: 'Driver', hideOnMobile: true, render: (r) => r.driver_name || '—' },
    { key: 'est_arrival', header: 'ETA', render: (r) => fmtDateTime(r.est_arrival) },
    { key: 'total_weight_kg', header: 'Weight', align: 'right', hideOnMobile: true, render: (r) => fmtKg(r.total_weight_kg) },
  ]
  return (
    <>
      <PageHeader title="Shipments" subtitle="All consignments, from request to completion." actions={can('shipments.manage') && <Btn variant="primary" icon={Plus} to="/admin/shipments/new">New shipment</Btn>} />
      <DataTable columns={columns} rows={data?.data} loading={loading} error={error} onRetry={reload} total={data?.count || 0} page={page} pageSize={PAGE} onPage={(p) => set({ page: String(p) })}
        onRowClick={(r) => nav(`/admin/shipments/${r.id}`)} mobileTitle="reference" caption="Shipments"
        empty={<EmptyState title="No shipments match" text="Try changing the filters or search." action={can('shipments.manage') && <Btn to="/admin/shipments/new">Create shipment</Btn>} />}
        toolbar={<>
          <SearchInput className="w-full sm:w-72" value={search} onChange={(v) => { setSearch(v); set({ q: v }) }} placeholder="Search reference, customer, place, driver" />
          <Chips label="Group" options={GROUPS.map(([value, label]) => ({ value, label }))} value={status ? '__status' : group} onChange={(v) => set({ group: v, status: '' })} />
          <select aria-label="Filter by exact status" value={status} onChange={(e) => set({ status: e.target.value, group: '' })} className="min-h-10 rounded-sm border border-slate-300 bg-white px-2 text-sm">
            <option value="">Any status</option>{Object.entries(SHIPMENT_STATUS).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
          </select>
        </>} />
    </>
  )
}
