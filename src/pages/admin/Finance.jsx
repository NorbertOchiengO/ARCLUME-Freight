import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { approveInvoice, createInvoice, getInvoice, issueInvoice, listInvoices, listRules, recordEtims, recordPayment, saveRule, submitInvoice, voidInvoice } from '../../services/finance/financeService.js'
import { documentPdfUrl } from '../../services/documents/documentsService.js'
import { allCustomers } from '../../services/customers/customersService.js'
import { listShipments } from '../../services/shipments/shipmentsService.js'
import { fmtDate, fmtMoney, titleCase, todayISO } from '../../lib/format.js'
import { useRegion } from '../../hooks/useRegion.js'
import { INVOICE_STATUS } from '../../lib/status.js'
import { invoicesCsv, paymentsCsv } from '../../lib/accountingCsv.js'
import { accountingExportData } from '../../services/finance/financeService.js'
import { Alert, Badge, Btn, Card, Checkbox, Chips, ConfirmDialog, DataTable, Dl, Drawer, EmptyState, ErrorState, Field, FormGrid, Modal, PageHeader, StatusBadge, Tabs } from '../../components/app/index.js'

const PAGE = 25
const METHODS = ['bank_transfer', 'cash', 'card', 'mobile_money', 'mpesa', 'cheque', 'other']

function NewInvoice({ onClose, onCreated }) {
  const customers = useQuery(() => allCustomers(), [])
  const rules = useQuery(() => listRules(), [])
  const { busy, run } = useAction()
  const [f, setF] = useState({ customerId: '', shipmentId: '', invoiceType: '', vatRate: '', notes: '' })
  const { region, taxLabel, taxCodes } = useRegion()
  const [items, setItems] = useState([{ kind: 'transport', description: '', quantity: 1, unit_price: '', tax_code: 'standard' }])
  const ships = useQuery(() => listShipments({ customerId: f.customerId, pageSize: 100 }), [f.customerId], { enabled: !!f.customerId })
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const setItem = (i, k, v) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  const valid = items.filter((i) => i.description.trim() && Number(i.unit_price) >= 0 && i.unit_price !== '')
  const subtotal = valid.reduce((a, i) => a + Number(i.quantity || 1) * Number(i.unit_price), 0)
  async function submit(e) {
    e.preventDefault()
    const id = await run(() => createInvoice({ ...f, vatRate: f.vatRate === '' ? null : Number(f.vatRate), items: valid.map((i) => ({ kind: i.kind, description: i.description, quantity: Number(i.quantity || 1), unit_price: Number(i.unit_price), tax_code: i.tax_code || 'standard' })) }), { success: 'Draft invoice created' })
    if (id) { onCreated(id); onClose() }
  }
  return (
    <Modal open onClose={onClose} size="lg" title="New invoice" footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="inv-form" loading={busy} disabled={!f.customerId || !valid.length}>Create draft</Btn></>}>
      <form id="inv-form" onSubmit={submit} className="space-y-4">
        <FormGrid>
          <Field as="select" label="Customer" required placeholder="Select…" value={f.customerId} onChange={(e) => setF((x) => ({ ...x, customerId: e.target.value, shipmentId: '' }))} options={(customers.data || []).map((c) => ({ value: c.id, label: c.name }))} />
          <Field as="select" label="Shipment (optional)" placeholder="None" value={f.shipmentId} onChange={set('shipmentId')} disabled={!f.customerId} options={(ships.data?.data || []).map((s) => ({ value: s.id, label: `${s.reference} — ${s.destination_name}` }))} />
          <Field as="select" label="Invoice type" placeholder="Use default" value={f.invoiceType} onChange={set('invoiceType')} options={(rules.data || []).map((r) => ({ value: r.invoice_type, label: r.label || r.invoice_type }))} hint="Controls auto-issue vs approval." />
          <Field label={`${taxLabel} rate % (standard-rated lines)`} type="number" min="0" step="0.1" placeholder={region ? `Default ${region.default_tax_rate}` : 'Default'} value={f.vatRate} onChange={set('vatRate')} hint="Zero-rated and exempt lines are not charged this rate." />
        </FormGrid>
        <div><div className="mb-2 flex justify-between"><p className="text-sm font-semibold text-navy">Line items</p><Btn size="sm" icon={Plus} onClick={() => setItems((x) => [...x, { kind: 'additional', description: '', quantity: 1, unit_price: '', tax_code: 'standard' }])}>Add line</Btn></div>
          <div className="space-y-2">{items.map((it, i) => (
            <div key={i} className="grid grid-cols-[1fr_5rem_7rem_9rem_auto] items-end gap-2">
              <Field label={i === 0 ? 'Description' : undefined} aria-label={`Line ${i + 1} description`} value={it.description} onChange={(e) => setItem(i, 'description', e.target.value)} />
              <Field label={i === 0 ? 'Qty' : undefined} aria-label={`Line ${i + 1} quantity`} type="number" min="0.01" step="0.01" value={it.quantity} onChange={(e) => setItem(i, 'quantity', e.target.value)} />
              <Field label={i === 0 ? 'Unit price' : undefined} aria-label={`Line ${i + 1} unit price`} type="number" min="0" step="0.01" value={it.unit_price} onChange={(e) => setItem(i, 'unit_price', e.target.value)} />
              <Field as="select" label={i === 0 ? 'Tax code' : undefined} aria-label={`Line ${i + 1} tax code`} value={it.tax_code} onChange={(e) => setItem(i, 'tax_code', e.target.value)} options={(taxCodes.length ? taxCodes : [{ code: 'standard', label: 'Standard' }]).map((t) => ({ value: t.code, label: t.label }))} />
              <Btn variant="danger-outline" icon={Trash2} aria-label={`Remove line ${i + 1}`} disabled={items.length === 1} onClick={() => setItems((x) => x.filter((_, j) => j !== i))} />
            </div>))}</div>
          <p className="mt-2 text-right text-sm text-slate">Subtotal before {taxLabel}: <strong className="text-navy">{fmtMoney(subtotal)}</strong></p></div>
        <Field as="textarea" label="Notes" value={f.notes} onChange={set('notes')} />
      </form>
    </Modal>
  )
}

function PaymentModal({ inv, onClose, onDone }) {
  const { busy, run } = useAction()
  const due = Number(inv.total) - Number(inv.amount_paid)
  const [f, setF] = useState({ amount: due.toFixed(2), method: 'bank_transfer', paidOn: todayISO(), reference: '', note: '' })
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const over = Number(f.amount) > due + 0.001
  async function submit(e) { e.preventDefault(); if (await run(() => recordPayment({ invoiceId: inv.id, ...f }), { success: 'Payment recorded' })) { onDone(); onClose() } }
  return (
    <Modal open onClose={onClose} size="sm" title={`Record payment — ${inv.reference}`} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="pay-form" loading={busy} disabled={!(Number(f.amount) > 0) || over}>Record</Btn></>}>
      <form id="pay-form" onSubmit={submit} className="space-y-4">
        <p className="text-sm text-slate">Outstanding: <strong className="text-navy">{fmtMoney(due, inv.currency)}</strong></p>
        <Field label="Amount" type="number" step="0.01" min="0.01" required value={f.amount} onChange={set('amount')} error={over ? 'More than the outstanding balance' : undefined} />
        <Field as="select" label="Method" value={f.method} onChange={set('method')} options={METHODS.map((m) => ({ value: m, label: m === 'mpesa' ? 'M-Pesa (record the reference)' : titleCase(m) }))} />
        <Field label="Date paid" type="date" max={todayISO()} value={f.paidOn} onChange={set('paidOn')} /><Field label="Reference" value={f.reference} onChange={set('reference')} />
      </form>
    </Modal>
  )
}

function EtimsForm({ inv, onDone }) {
  const { busy, run } = useAction()
  const [f, setF] = useState({ no: inv.etims_invoice_no || '', qr: inv.etims_qr_data || '' })
  return (
    <section className="rounded-sm border border-line bg-warm p-4">
      <h3 className="mb-1 font-bold text-navy">eTIMS details</h3>
      <p className="mb-3 text-xs text-slate">Record the invoice number and QR / verification data produced in KRA&apos;s own system. ARCLUME does not submit invoices to eTIMS. Record these before issuing: they are printed on the PDF.</p>
      <FormGrid>
        <Field label="eTIMS invoice number" value={f.no} onChange={(e) => setF((x) => ({ ...x, no: e.target.value }))} />
        <Field label="QR / verification data" value={f.qr} onChange={(e) => setF((x) => ({ ...x, qr: e.target.value }))} />
      </FormGrid>
      <Btn className="mt-3" size="sm" loading={busy} disabled={!f.no.trim() && !f.qr.trim()} onClick={async () => { if (await run(() => recordEtims(inv.id, f.no, f.qr), { success: 'eTIMS details saved' })) onDone() }}>Save eTIMS details</Btn>
    </section>
  )
}

function InvoiceDrawer({ id, onClose, onChanged, canManage, canApprove }) {
  const { taxLabel, feature } = useRegion()
  const q = useQuery(() => getInvoice(id), [id])
  const { busy, run } = useAction()
  const [dlg, setDlg] = useState(null)
  const inv = q.data
  if (!inv) return <Drawer open onClose={onClose} title={q.error ? 'Could not load invoice' : 'Loading…'}>{q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : <p className="text-sm text-slate">Loading…</p>}</Drawer>
  const reload = () => { q.reload(); onChanged() }
  const act = (fn, msg) => async () => { if (await run(fn, { success: msg })) reload() }
  const pdf = async () => { const url = await run(() => documentPdfUrl(inv.document_id)); if (url) window.open(url, '_blank', 'noopener') }
  return (
    <Drawer open onClose={onClose} title={inv.reference} subtitle={inv.customers?.name} width="max-w-2xl">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-2"><StatusBadge status={inv.status} map={INVOICE_STATUS} /><Badge>{titleCase(inv.invoice_type)}</Badge>{inv.approval_mode && <Badge tone="blue">{inv.approval_mode === 'auto' ? 'Auto-issued' : 'Manually approved'}</Badge>}</div>
        {inv.status === 'draft' && <Alert tone="info">Drafts are not visible to the customer. {canManage ? 'Submitting applies the approval rule for this invoice type — it may issue immediately or wait for approval.' : ''}</Alert>}
        <Dl items={[['Shipment', inv.shipments?.reference], ['Issue date', fmtDate(inv.issue_date)], ['Due date', fmtDate(inv.due_date)], [`${taxLabel} rate (standard lines)`, `${inv.vat_rate}%`], ...(inv.etims_invoice_no ? [['eTIMS invoice no.', inv.etims_invoice_no]] : [])]} />
        {feature('etims') && ['draft', 'pending_approval', 'approved'].includes(inv.status) && canManage && <EtimsForm inv={inv} onDone={reload} />}
        <table className="w-full text-sm"><caption className="sr-only">Invoice lines</caption><thead className="border-b border-line text-left text-xs uppercase text-slate"><tr><th scope="col" className="py-2">Description</th><th scope="col" className="text-right">Qty</th><th scope="col" className="text-right">Unit</th><th scope="col" className="text-right">{taxLabel}</th><th scope="col" className="text-right">Amount</th></tr></thead>
          <tbody className="divide-y divide-line">{inv.items.map((i) => <tr key={i.id}><td className="py-2">{i.description}</td><td className="text-right tabular-nums">{i.quantity}</td><td className="text-right tabular-nums">{fmtMoney(i.unit_price, inv.currency)}</td><td className="text-right text-xs text-slate">{titleCase(i.tax_code || 'standard')}</td><td className="text-right tabular-nums">{fmtMoney(i.quantity * i.unit_price, inv.currency)}</td></tr>)}</tbody>
          <tfoot className="text-sm"><tr><td colSpan="4" className="pt-3 text-right text-slate">Subtotal</td><td className="pt-3 text-right tabular-nums">{fmtMoney(inv.subtotal, inv.currency)}</td></tr><tr><td colSpan="4" className="text-right text-slate">{taxLabel}</td><td className="text-right tabular-nums">{fmtMoney(inv.vat_amount, inv.currency)}</td></tr>
            <tr className="font-bold text-navy"><td colSpan="4" className="text-right">Total</td><td className="text-right tabular-nums">{fmtMoney(inv.total, inv.currency)}</td></tr><tr><td colSpan="4" className="text-right text-slate">Paid</td><td className="text-right tabular-nums">{fmtMoney(inv.amount_paid, inv.currency)}</td></tr></tfoot></table>
        {inv.payments.length > 0 && <section><h3 className="mb-2 font-bold text-navy">Payments</h3><ul className="divide-y divide-line rounded-sm border border-line text-sm">{inv.payments.map((p) => <li key={p.id} className="flex flex-wrap justify-between gap-2 px-3 py-2"><span>{fmtDate(p.paid_on)} · {p.method === 'mpesa' ? 'M-Pesa' : titleCase(p.method)}{p.reference && ` · ${p.reference}`}</span><strong>{fmtMoney(p.amount, inv.currency)}</strong></li>)}</ul></section>}
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {inv.document_id && <Btn loading={busy} onClick={pdf}>Open PDF</Btn>}
          {canManage && inv.status === 'draft' && <Btn variant="primary" loading={busy} onClick={act(() => submitInvoice(id), 'Invoice submitted')}>Submit / apply approval rule</Btn>}
          {canApprove && inv.status === 'pending_approval' && <Btn variant="primary" loading={busy} onClick={act(() => approveInvoice(id, true), 'Approved and issued')}>Approve & issue</Btn>}
          {canManage && inv.status === 'approved' && <Btn variant="primary" loading={busy} onClick={act(() => issueInvoice(id), 'Invoice issued')}>Issue</Btn>}
          {canManage && ['issued', 'partially_paid'].includes(inv.status) && <Btn variant="primary" onClick={() => setDlg('pay')}>Record payment</Btn>}
          {canManage && inv.status !== 'void' && inv.status !== 'paid' && inv.amount_paid == 0 && <Btn variant="danger-outline" onClick={() => setDlg('void')}>Void…</Btn>}
        </div>
      </div>
      {dlg === 'pay' && <PaymentModal inv={inv} onClose={() => setDlg(null)} onDone={reload} />}
      <ConfirmDialog open={dlg === 'void'} onClose={() => setDlg(null)} tone="danger" title="Void invoice" message="Voided invoices keep their number and stay in the audit trail." confirmLabel="Void" reasonLabel="Reason" onConfirm={async (r) => { await voidInvoice(id, r); reload() }} />
    </Drawer>
  )
}

function Rules({ canEdit }) {
  const { data, reload } = useQuery(() => listRules(), [])
  const { run, busy } = useAction()
  const [edit, setEdit] = useState(null)
  return (
    <>
      <Alert tone="info" className="mb-4">Rules decide whether an invoice issues automatically or waits for approval. Changes apply to invoices submitted afterwards.</Alert>
      <DataTable caption="Approval rules" rows={data} mobileTitle="invoice_type" empty={<EmptyState title="No rules" />}
        columns={[{ key: 'invoice_type', header: 'Type', render: (r) => r.label || titleCase(r.invoice_type) }, { key: 'auto', header: 'Auto-issue', render: (r) => (r.auto_issue ? <Badge tone="green">Yes{r.auto_issue_max_amount != null ? ` ≤ ${fmtMoney(r.auto_issue_max_amount)}` : ''}</Badge> : <Badge tone="amber">Needs approval</Badge>) },
          { key: 'deliv', header: 'Needs delivery confirmed', render: (r) => (r.requires_delivery_confirmation ? 'Yes' : 'No') }, { key: 'roles', header: 'Approvers', hideOnMobile: true, render: (r) => (r.approver_roles || []).map(titleCase).join(', ') },
          { key: 'a', header: '', render: (r) => canEdit && <Btn size="sm" onClick={() => setEdit({ ...r })}>Edit</Btn> }]} />
      {edit && (
        <Modal open onClose={() => setEdit(null)} size="sm" title={`Edit rule: ${edit.label || edit.invoice_type}`} footer={<><Btn onClick={() => setEdit(null)}>Cancel</Btn><Btn variant="primary" loading={busy} onClick={async () => { if (await run(() => saveRule(edit), { success: 'Rule saved' })) { setEdit(null); reload() } }}>Save</Btn></>}>
          <div className="space-y-4"><Checkbox label="Issue automatically" checked={!!edit.auto_issue} onChange={(e) => setEdit({ ...edit, auto_issue: e.target.checked })} />
            <Field label="Auto-issue only up to (amount, blank = no cap)" type="number" min="0" value={edit.auto_issue_max_amount ?? ''} onChange={(e) => setEdit({ ...edit, auto_issue_max_amount: e.target.value })} />
            <Checkbox label="Require delivery confirmed first" checked={!!edit.requires_delivery_confirmation} onChange={(e) => setEdit({ ...edit, requires_delivery_confirmation: e.target.checked })} /></div>
        </Modal>)}
    </>
  )
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
}
function ExportCsv() {
  const { busy, run } = useAction()
  const [f, setF] = useState(''); const [t, setT] = useState('')
  const go = () => run(async () => {
    const d = await accountingExportData({ from: f || undefined, to: t || undefined })
    const stamp = new Date().toISOString().slice(0, 10)
    download(`arclume-invoices-${stamp}.csv`, invoicesCsv(d.invoices)); download(`arclume-payments-${stamp}.csv`, paymentsCsv(d.payments))
    return true
  }, { success: 'Two CSV files downloaded' })
  return (
    <div className="mb-4 flex flex-wrap items-end gap-2 rounded-sm border border-line p-3">
      <p className="mr-2 text-sm font-semibold text-navy">Export for your accountant</p>
      <Field type="date" label="From" value={f} onChange={(e) => setF(e.target.value)} /><Field type="date" label="To" value={t} onChange={(e) => setT(e.target.value)} />
      <Btn size="sm" loading={busy} onClick={go}>Download CSV (invoices and payments)</Btn>
      <p className="w-full text-xs text-slate">Issued, paid and void invoices (one row per line) and payments, for any accounting package. Drafts are not included.</p>
    </div>
  )
}

export default function Finance() {
  const { can, role } = useAuth()
  const manage = can('finance.manage')
  const [tab, setTab] = useState('invoices')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [sel, setSel] = useState(null)
  const [create, setCreate] = useState(false)
  const { data, loading, error, reload } = useQuery(() => listInvoices({ status: status === 'overdue' ? '' : status, overdue: status === 'overdue', page, pageSize: PAGE }), [status, page])
  const opts = [['', 'All'], ['draft', 'Draft'], ['pending_approval', 'Pending approval'], ['issued', 'Issued'], ['partially_paid', 'Part paid'], ['paid', 'Paid'], ['overdue', 'Overdue'], ['void', 'Void']]
  return (
    <>
      <PageHeader title="Finance" subtitle="Invoices, approvals and payments." actions={manage && <Btn variant="primary" icon={Plus} onClick={() => setCreate(true)}>New invoice</Btn>} />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[{ value: 'invoices', label: 'Invoices' }, { value: 'rules', label: 'Approval rules' }]} />
      {tab === 'invoices' && manage && <ExportCsv />}
      {tab === 'rules' ? <Rules canEdit={role === 'super_admin'} /> : (
        <DataTable rows={data?.data} loading={loading} error={error} onRetry={reload} total={data?.count || 0} page={page} pageSize={PAGE} onPage={setPage} onRowClick={(r) => setSel(r.id)} mobileTitle="reference" caption="Invoices"
          empty={<EmptyState title="No invoices" text="Invoices appear here when created or generated after delivery." />}
          toolbar={<Chips label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1) }} options={opts.map(([value, label]) => ({ value, label }))} />}
          columns={[{ key: 'reference', header: 'Invoice' }, { key: 'customer', header: 'Customer', render: (r) => r.customers?.name }, { key: 'ship', header: 'Shipment', hideOnMobile: true, render: (r) => r.shipments?.reference || '—' },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} map={INVOICE_STATUS} /> }, { key: 'due_date', header: 'Due', render: (r) => fmtDate(r.due_date) }, { key: 'total', header: 'Total', align: 'right', render: (r) => fmtMoney(r.total, r.currency) },
            { key: 'bal', header: 'Balance', align: 'right', render: (r) => fmtMoney(Number(r.total) - Number(r.amount_paid), r.currency) }]} />
      )}
      {sel && <InvoiceDrawer id={sel} onClose={() => setSel(null)} onChanged={reload} canManage={manage} canApprove={manage || role === 'super_admin'} />}
      {create && <NewInvoice onClose={() => setCreate(false)} onCreated={(id) => { reload(); setSel(id) }} />}
    </>
  )
}
