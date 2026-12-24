import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useDebounce } from '../../hooks/useDebounce.js'
import { useAction } from '../../hooks/useAction.js'
import { authorityStatus, customerShipments, listCustomers, runFmcsaLookup, saveCustomer } from '../../services/customers/customersService.js'
import { listRules } from '../../services/finance/financeService.js'
import { fmtDate } from '../../lib/format.js'
import { SHIPMENT_STATUS } from '../../lib/status.js'
import { Alert, Badge, Btn, Checkbox, DataTable, Drawer, Dl, Field, FormGrid, Modal, PageHeader, SearchInput, StatusBadge, EmptyState } from '../../components/app/index.js'
import { useRegion } from '../../hooks/useRegion.js'
import { Link } from 'react-router-dom'

const PAGE = 25
const blank = { name: '', contact_name: '', email: '', phone: '', address: '', tax_number: '', default_invoice_type: 'standard', notes: '', is_active: true,
  customer_type: 'shipper', identifiers: {}, payment_terms_days: '', payment_terms_note: '', insurance_on_file: false, insurance_expiry: '' }
const TYPES = [{ value: 'shipper', label: 'Shipper' }, { value: 'broker', label: 'Broker' }, { value: 'direct', label: 'Direct customer' }]
const typeLabel = (v) => TYPES.find((t) => t.value === v)?.label || v

// Checklist shown for US broker / direct customers. General good practice, not a legal requirement.
const PAYMENT_CHECKLIST = [
  'Never change bank or remittance details because of an email or a message alone.',
  'Call the broker\u2019s main office number listed with FMCSA (not a number from the email) and confirm the change with a person you already know.',
  'Record who you spoke to and when in the notes below, then update the details.',
]

function CustomerForm({ value, onClose, onSaved }) {
  const [f, setF] = useState({ ...blank, ...value })
  const { busy, run } = useAction()
  const { data: rules } = useQuery(() => listRules().catch(() => []), [])
  const { idLabel, region } = useRegion()
  const idKeys = Object.keys(region?.identifier_labels || {}).filter((k) => k !== 'tax_id')
  const setId = (k) => (e) => setF((x) => ({ ...x, identifiers: { ...(x.identifiers || {}), [k]: e.target.value } }))
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const emailBad = f.email && !/^\S+@\S+\.\S+$/.test(f.email)
  const types = rules?.length ? rules.map((r) => ({ value: r.invoice_type, label: r.label || r.invoice_type })) : [{ value: 'standard', label: 'Standard' }]
  async function submit(e) {
    e.preventDefault()
    const ids = Object.fromEntries(Object.entries(f.identifiers || {}).map(([k, v]) => [k, String(v).trim()]).filter(([, v]) => v))
    const rec = { ...f, identifiers: ids, payment_terms_days: f.payment_terms_days === '' ? null : Number(f.payment_terms_days), payment_terms_note: f.payment_terms_note || null, insurance_expiry: f.insurance_expiry || null }
    const r = await run(() => saveCustomer(rec), { success: f.id ? 'Customer updated' : 'Customer created' })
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
        <FormGrid>
          <Field as="select" label="Customer type" options={TYPES} value={f.customer_type} onChange={set('customer_type')} />
          {idKeys.map((k) => <Field key={k} label={idLabel(k, k)} value={f.identifiers?.[k] || ''} onChange={setId(k)} maxLength={60} />)}
          <Field label="Payment terms (days)" type="number" min="0" max="365" value={f.payment_terms_days ?? ''} onChange={set('payment_terms_days')} />
          <Field label="Payment terms note" value={f.payment_terms_note || ''} onChange={set('payment_terms_note')} maxLength={500} />
        </FormGrid>
        <Checkbox label="Insurance or bond document on file" hint="Tick only when you hold the document. This is a manual record; it is not read from any government system." checked={!!f.insurance_on_file} onChange={set('insurance_on_file')} />
        {f.insurance_on_file && <Field label="Insurance / bond expiry" type="date" value={f.insurance_expiry || ''} onChange={set('insurance_expiry')} />}
        <Field as="textarea" label="Address" value={f.address || ''} onChange={set('address')} />
        <Field as="textarea" label="Internal notes" value={f.notes || ''} onChange={set('notes')} />
        {f.id && <Checkbox label="Active" hint="Inactive customers can’t be selected for new shipments." checked={f.is_active} onChange={set('is_active')} />}
      </form>
    </Modal>
  )
}

const asOf = (v) => (v ? fmtDate(v) : '-')
function AuthorityPanel({ c, canEdit }) {
  const { feature, idLabel } = useRegion()
  const { data, loading, error, reload } = useQuery(() => authorityStatus(c.id), [c.id])
  const { busy, run } = useAction()
  const [err, setErr] = useState('')
  const ids = c.identifiers || {}
  const kind = ids.mc ? 'mc' : ids.usdot ? 'usdot' : null
  const snap = data?.latest
  async function check() {
    setErr('')
    const ok = await run(() => runFmcsaLookup({ customerId: c.id, kind, value: ids[kind] }), { success: (r) => (r?.snapshot?.outcome === 'not_found' ? 'FMCSA has no record of that number' : 'FMCSA record saved'), onError: (e) => { setErr(e.message); return false } })
    if (ok) reload()
  }
  if (!feature('fmcsa')) return null
  return (
    <section className="mt-6" aria-label="Operating authority verification">
      <h3 className="mb-2 font-bold text-navy">Operating authority (FMCSA)</h3>
      <p className="mb-2 text-xs text-slate">Customer type: {typeLabel(c.customer_type)}. {idLabel('mc', 'MC number')}: {ids.mc || '-'} · {idLabel('usdot', 'USDOT number')}: {ids.usdot || '-'}</p>
      {loading && <p className="text-sm text-slate">Loading…</p>}
      {error && <Alert tone="error">{error.message || String(error)}</Alert>}
      {err && <Alert tone="error" className="mb-2">{err}</Alert>}
      {data?.warnings?.length > 0 && <Alert tone="warning" title="Check before booking" className="mb-2"><ul className="list-disc pl-5">{data.warnings.map((w) => <li key={w.code}>{w.text}</li>)}</ul></Alert>}
      {snap ? (
        <>
          <p className="mb-1 text-xs text-slate">As of {asOf(snap.fetched_at)} (FMCSA QCMobile). A snapshot, not a live status.</p>
          <Dl items={[['Legal name', snap.legal_name], ['DBA', snap.dba_name], ['USDOT', snap.dot_number], ['MC', snap.mc_number], ['Allowed to operate', snap.allowed_to_operate], ['Out of service', snap.out_of_service], ['Out-of-service date', snap.out_of_service_date], ['Complaints', snap.complaint_count], ['Address', [snap.phy_street, snap.phy_city, snap.phy_state, snap.phy_zip].filter(Boolean).join(', ')], ['Phone', snap.telephone]]} />
          {snap.authority_raw && <details className="mt-2 text-xs"><summary className="cursor-pointer font-semibold text-navy">Authority record as received (not interpreted)</summary><pre className="mt-1 max-h-48 overflow-auto rounded-sm bg-panel p-2">{JSON.stringify(snap.authority_raw, null, 1)}</pre></details>}
        </>
      ) : !loading && <p className="text-sm text-slate">Not verified yet. No FMCSA data is held for this customer.</p>}
      {canEdit && <div className="mt-3"><Btn size="sm" variant="primary" loading={busy} disabled={!kind} onClick={check}>{snap ? 'Check again' : 'Check FMCSA'}</Btn>{!kind && <span className="ml-2 text-xs text-slate">Add an MC or USDOT number (Edit) first.</span>}</div>}
      {['broker', 'direct'].includes(c.customer_type) && (
        <div className="mt-4 rounded-sm border border-line p-3 text-sm"><p className="mb-1 font-semibold text-navy">Before paying to changed bank details</p>
          <ol className="list-decimal space-y-1 pl-5 text-slate">{PAYMENT_CHECKLIST.map((t) => <li key={t}>{t}</li>)}</ol></div>)}
    </section>
  )
}

function CustomerDrawer({ c, onClose, onEdit, canEdit }) {
  const { data } = useQuery(() => customerShipments(c.id), [c.id])
  const { idLabel } = useRegion()
  return (
    <Drawer open onClose={onClose} title={c.name} subtitle={c.customer_code} footer={canEdit && <Btn variant="primary" onClick={onEdit}>Edit</Btn>}>
      <Dl items={[['Contact', c.contact_name], ['Email', c.email], ['Phone', c.phone], ['Type', typeLabel(c.customer_type)], ['Tax number', c.tax_number], ...Object.entries(c.identifiers || {}).map(([k, v]) => [idLabel(k, k), v]), ['Payment terms', c.payment_terms_days != null ? `${c.payment_terms_days} days${c.payment_terms_note ? ` · ${c.payment_terms_note}` : ''}` : c.payment_terms_note], ['Insurance / bond on file', c.insurance_on_file ? `Yes${c.insurance_expiry ? `, expires ${fmtDate(c.insurance_expiry)}` : ''}` : 'No'], ['Invoice type', c.default_invoice_type], ['Status', c.is_active ? 'Active' : 'Inactive'], ['Address', c.address], ['Notes', c.notes]]} />
      <AuthorityPanel c={c} canEdit={canEdit} />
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
