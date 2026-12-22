import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useDebounce } from '../../hooks/useDebounce.js'
import { useAction } from '../../hooks/useAction.js'
import { customerShipments, listCustomers, saveCustomer } from '../../services/customers/customersService.js'
import { listRules } from '../../services/finance/financeService.js'
import { fmtDate } from '../../lib/format.js'
import { SHIPMENT_STATUS } from '../../lib/status.js'
import { Badge, Btn, Checkbox, DataTable, Drawer, Dl, Field, FormGrid, Modal, PageHeader, SearchInput, StatusBadge, EmptyState } from '../../components/app/index.js'
import { useRegion } from '../../hooks/useRegion.js'
import { Link } from 'react-router-dom'

const PAGE = 25
const blank = { name: '', contact_name: '', email: '', phone: '', address: '', tax_number: '', default_invoice_type: 'standard', notes: '', is_active: true }

function CustomerForm({ value, onClose, onSaved }) {
  const [f, setF] = useState({ ...blank, ...value })
  const { busy, run } = useAction()
  const { data: rules } = useQuery(() => listRules().catch(() => []), [])
  const { idLabel } = useRegion()
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const emailBad = f.email && !/^\S+@\S+\.\S+$/.test(f.email)
  const types = rules?.length ? rules.map((r) => ({ value: r.invoice_type, label: r.label || r.invoice_type })) : [{ value: 'standard', label: 'Standard' }]
  async function submit(e) {
    e.preventDefault()
    const r = await run(() => saveCustomer(f), { success: f.id ? 'Customer updated' : 'Customer created' })
    if (r) { onSaved(); onClose() }
  }
  return (
    <Modal open onClose={onClose} title={f.id ? `Edit ${value.name}` : 'New customer'} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="cust-form" loading={busy} disabled={f.name.trim().length < 2 || emailBad}>Save</Btn></>}>
      <form id="cust-form" onSubmit={submit} className="space-y-4">
        <FormGrid>
          <Field label="Company / customer name" required value={f.name} onChange={set('name')} />
          <Field label="Contact person" value={f.contact_name || ''} onChange={set('contact_name')} />
          <Field label="Email" type="email" value={f.email || ''} onChange={set('email')} error={emailBad ? 'Enter a valid email' : undefined} />
          <Field label="Phone" value={f.phone || ''} onChange={set('phone')} />
          <Field label={`Tax number (${idLabel('tax_id', 'tax ID')})`} value={f.tax_number || ''} onChange={set('tax_number')} />
          <Field as="select" label="Default invoice type" options={types} value={f.default_invoice_type} onChange={set('default_invoice_type')} hint="Decides whether invoices auto-issue or need approval." />
        </FormGrid>
        <Field as="textarea" label="Address" value={f.address || ''} onChange={set('address')} />
        <Field as="textarea" label="Internal notes" value={f.notes || ''} onChange={set('notes')} />
        {f.id && <Checkbox label="Active" hint="Inactive customers can’t be selected for new shipments." checked={f.is_active} onChange={set('is_active')} />}
      </form>
    </Modal>
  )
}

function CustomerDrawer({ c, onClose, onEdit, canEdit }) {
  const { data } = useQuery(() => customerShipments(c.id), [c.id])
  return (
    <Drawer open onClose={onClose} title={c.name} subtitle={c.customer_code} footer={canEdit && <Btn variant="primary" onClick={onEdit}>Edit</Btn>}>
      <Dl items={[['Contact', c.contact_name], ['Email', c.email], ['Phone', c.phone], ['Tax number', c.tax_number], ['Invoice type', c.default_invoice_type], ['Status', c.is_active ? 'Active' : 'Inactive'], ['Address', c.address], ['Notes', c.notes]]} />
      <h3 className="mb-2 mt-6 font-bold text-navy">Shipments</h3>
      {data?.length ? <ul className="divide-y divide-line rounded-sm border border-line">{data.map((s) => (
        <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"><Link className="font-semibold text-navy hover:underline" to={`/admin/shipments/${s.id}`}>{s.reference}</Link><span className="text-slate">{s.origin_name} → {s.destination_name}</span><StatusBadge status={s.status} map={SHIPMENT_STATUS} /></li>))}</ul>
        : <p className="text-sm text-slate">No shipments yet.</p>}
    </Drawer>
  )
}

export default function Customers() {
  const { can } = useAuth()
  const canEdit = can('shipments.manage')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const q = useDebounce(search, 300)
  const [edit, setEdit] = useState(null)
  const [view, setView] = useState(null)
  const { data, loading, error, reload } = useQuery(() => listCustomers({ search: q, page, pageSize: PAGE }), [q, page])
  const columns = [
    { key: 'name', header: 'Customer' }, { key: 'customer_code', header: 'Code' }, { key: 'contact_name', header: 'Contact' },
    { key: 'email', header: 'Email', hideOnMobile: true }, { key: 'phone', header: 'Phone', hideOnMobile: true },
    { key: 'is_active', header: 'Status', render: (r) => <Badge tone={r.is_active ? 'green' : 'slate'}>{r.is_active ? 'Active' : 'Inactive'}</Badge> },
    { key: 'created_at', header: 'Added', hideOnMobile: true, render: (r) => fmtDate(r.created_at) },
  ]
  return (
    <>
      <PageHeader title="Customers" actions={canEdit && <Btn variant="primary" icon={Plus} onClick={() => setEdit({})}>New customer</Btn>} />
      <DataTable columns={columns} rows={data?.data} loading={loading} error={error} onRetry={reload} total={data?.count || 0} page={page} pageSize={PAGE} onPage={setPage}
        onRowClick={setView} empty={<EmptyState title="No customers found" />}
        toolbar={<SearchInput className="w-full sm:w-72" value={search} onChange={(v) => { setSearch(v); setPage(1) }} placeholder="Search name, contact, email, code" />} />
      {edit && <CustomerForm value={edit} onClose={() => setEdit(null)} onSaved={() => { reload(); setView(null) }} />}
      {view && !edit && <CustomerDrawer c={view} canEdit={canEdit} onClose={() => setView(null)} onEdit={() => setEdit(view)} />}
    </>
  )
}
