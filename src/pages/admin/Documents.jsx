import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FileDown, Plus } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useDebounce } from '../../hooks/useDebounce.js'
import { useAction } from '../../hooks/useAction.js'
import { approveDocument, createDocument, documentPdfUrl, documentSignatures, documentVersions, evidenceUrl, getDocument, listDocuments, rejectDocument, reviseDocument, signatureUrl } from '../../services/documents/documentsService.js'
import { listShipments } from '../../services/shipments/shipmentsService.js'
import { listAssignments } from '../../services/dispatch/dispatchService.js'
import { fmtDateTime } from '../../lib/format.js'
import { DOC_STATUS, DOC_STATUS_VIEW, DOC_TYPES, docStatusKey } from '../../lib/status.js'
import { ErrorState, Alert, Badge, Btn, ConfirmDialog, DataTable, Drawer, EmptyState, Field, FormGrid, Modal, PageHeader, SearchInput, StatusBadge, Tabs, Timeline } from '../../components/app/index.js'

const PAGE = 25
const STAFF_CREATABLE = ['delivery_note', 'cargo_manifest', 'quotation']

function Signature({ s }) {
  const { data } = useQuery(() => (s.signature_path ? (s.signer_role === 'recipient' ? evidenceUrl(s.signature_path) : signatureUrl(s.signature_path)) : Promise.resolve(null)), [s.id])
  return (
    <li className="rounded-sm border border-line p-3 text-sm">
      <p className="font-semibold text-navy">{s.signer_name} <Badge>{s.signer_role}</Badge></p>
      <p className="text-xs text-slate">{fmtDateTime(s.signed_at)} · {s.verification_method} · hash <span className="font-mono">{s.content_hash.slice(0, 12)}…</span></p>
      {data && <img src={data} alt={`Signature of ${s.signer_name}`} className="mt-2 h-16 rounded-sm border border-line bg-white" />}
    </li>
  )
}

function Detail({ id, onClose, onChanged }) {
  const { can } = useAuth()
  const manage = can('documents.manage')
  const d = useQuery(() => getDocument(id), [id])
  const versions = useQuery(() => documentVersions(id), [id])
  const sigs = useQuery(() => documentSignatures(id), [id])
  const { busy, run } = useAction()
  const [tab, setTab] = useState('content')
  const [dlg, setDlg] = useState(null)
  const doc = d.data
  const reload = () => { d.reload(); versions.reload(); sigs.reload(); onChanged() }
  async function pdf(v) { const url = await run(() => documentPdfUrl(id, v)); if (url) window.open(url, '_blank', 'noopener'); versions.reload() }
  if (!doc) return <Drawer open onClose={onClose} title={d.error ? 'Could not load' : 'Loading…'}>{d.error ? <ErrorState error={d.error} onRetry={d.reload} /> : <p className="text-sm text-slate">Loading…</p>}</Drawer>
  const reviewable = ['signed', 'submitted'].includes(doc.status)
  return (
    <Drawer open onClose={onClose} title={doc.reference} subtitle={`${DOC_TYPES[doc.doc_type]} · v${doc.current_version}`} width="max-w-2xl">
      <div className="mb-4 flex flex-wrap items-center gap-2"><StatusBadge status={docStatusKey(doc)} map={DOC_STATUS_VIEW} />{doc.shipments?.reference && <Badge>{doc.shipments.reference}</Badge>}{doc.customers?.name && <Badge>{doc.customers.name}</Badge>}
        <Btn size="sm" icon={FileDown} loading={busy} onClick={() => pdf(null)}>Open PDF</Btn></div>
      {doc.review_note && <Alert tone={doc.status === 'rejected' ? 'error' : 'info'} className="mb-4" title="Review note">{doc.review_note}</Alert>}
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ value: 'content', label: 'Content' }, { value: 'versions', label: 'Versions', count: versions.data?.length }, { value: 'sigs', label: 'Signatures', count: sigs.data?.length }]} />
      {tab === 'content' && <pre className="max-h-[50vh] overflow-auto rounded-sm bg-warm p-3 text-xs">{JSON.stringify(doc.content, null, 2)}</pre>}
      {tab === 'versions' && <Timeline items={(versions.data || []).map((v) => ({ id: v.id, title: `Version ${v.version_no}`, at: v.created_at, meta: v.profiles?.full_name, body: v.reason || undefined }))} />}
      {tab === 'versions' && versions.data?.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{versions.data.map((v) => <Btn key={v.id} size="sm" onClick={() => pdf(v.version_no)}>PDF v{v.version_no}</Btn>)}</div>}
      {tab === 'sigs' && (sigs.data?.length ? <ul className="space-y-2">{sigs.data.map((s) => <Signature key={s.id} s={s} />)}</ul> : <p className="text-sm text-slate">No signatures yet.</p>)}
      {manage && (
        <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-4">
          {reviewable && <><Btn variant="primary" loading={busy} onClick={async () => { if (await run(() => approveDocument(id), { success: 'Approved' })) reload() }}>Approve</Btn><Btn variant="danger-outline" onClick={() => setDlg('reject')}>Reject…</Btn></>}
          {!['void'].includes(doc.status) && <Btn onClick={() => setDlg('revise')}>Create revision…</Btn>}
        </div>
      )}
      <ConfirmDialog open={dlg === 'reject'} onClose={() => setDlg(null)} title="Reject document" confirmLabel="Reject" reasonLabel="What needs correcting?" onConfirm={async (r) => { await rejectDocument(id, r); reload() }} />
      <ConfirmDialog open={dlg === 'revise'} onClose={() => setDlg(null)} title="Create a revised version" message="Existing signatures stay on the older version; the new version will need signing again where required." confirmLabel="Create revision" reasonLabel="Reason for revision" onConfirm={async (r) => { await reviseDocument(id, r); reload() }} />
    </Drawer>
  )
}

function CreateModal({ onClose, onCreated }) {
  const { busy, run } = useAction()
  const [type, setType] = useState('delivery_note')
  const [shipment, setShipment] = useState('')
  const [assignment, setAssignment] = useState('')
  const [title, setTitle] = useState('')
  const ships = useQuery(() => listShipments({ pageSize: 100 }), [])
  const runs = useQuery(() => listAssignments({}), [])
  const needsShipment = type !== 'cargo_manifest'
  const ok = needsShipment ? !!shipment : !!assignment
  async function submit(e) { e.preventDefault(); const id = await run(() => createDocument({ type, shipmentId: needsShipment ? shipment : null, assignmentId: needsShipment ? null : assignment, title }), { success: 'Document created' }); if (id) { onCreated(id); onClose() } }
  return (
    <Modal open onClose={onClose} title="Create document" footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="doc-form" loading={busy} disabled={!ok}>Create</Btn></>}>
      <form id="doc-form" onSubmit={submit} className="space-y-4">
        <Field as="select" label="Type" value={type} onChange={(e) => setType(e.target.value)} options={STAFF_CREATABLE.map((t) => ({ value: t, label: DOC_TYPES[t] }))} hint="Dispatch notes are issued from the Dispatch board; invoices from Finance." />
        {needsShipment ? <Field as="select" label="Shipment" required placeholder="Select…" value={shipment} onChange={(e) => setShipment(e.target.value)} options={(ships.data?.data || []).map((s) => ({ value: s.id, label: `${s.reference} — ${s.customer_name}` }))} />
          : <Field as="select" label="Run" required placeholder="Select…" value={assignment} onChange={(e) => setAssignment(e.target.value)} options={(runs.data || []).map((a) => ({ value: a.id, label: `${a.reference} — ${a.drivers?.profiles?.full_name}` }))} />}
        <Field label="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
      </form>
    </Modal>
  )
}

export default function Documents() {
  const { can } = useAuth()
  const [sp, setSp] = useSearchParams()
  const type = sp.get('type') || ''
  const status = sp.get('status') || ''
  const page = Number(sp.get('page') || 1)
  const [search, setSearch] = useState('')
  const q = useDebounce(search, 300)
  const [sel, setSel] = useState(null)
  const [create, setCreate] = useState(false)
  const set = (patch) => { const n = new URLSearchParams(sp); Object.entries(patch).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k))); if (!('page' in patch)) n.delete('page'); setSp(n, { replace: true }) }
  const { data, loading, error, reload } = useQuery(() => listDocuments({ type, status, search: q, page, pageSize: PAGE }), [type, status, q, page])
  const sel_ = 'min-h-10 rounded-sm border border-slate-300 bg-white px-2 text-sm'
  return (
    <>
      <PageHeader title="Documents" subtitle="Dispatch notes, delivery notes, manifests and invoices — versioned, signed and approved." actions={can('documents.manage') && <Btn variant="primary" icon={Plus} onClick={() => setCreate(true)}>Create document</Btn>} />
      <DataTable rows={data?.data} loading={loading} error={error} onRetry={reload} total={data?.count || 0} page={page} pageSize={PAGE} onPage={(p) => set({ page: String(p) })} onRowClick={(r) => setSel(r.id)} mobileTitle="reference" caption="Documents"
        empty={<EmptyState title="No documents match" />}
        toolbar={<><SearchInput className="w-full sm:w-64" value={search} onChange={setSearch} placeholder="Search reference" />
          <select aria-label="Type" className={sel_} value={type} onChange={(e) => set({ type: e.target.value })}><option value="">All types</option>{Object.entries(DOC_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <select aria-label="Status" className={sel_} value={status} onChange={(e) => set({ status: e.target.value })}><option value="">All statuses</option>{Object.entries(DOC_STATUS).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}</select></>}
        columns={[{ key: 'reference', header: 'Reference' }, { key: 'doc_type', header: 'Type', render: (r) => DOC_TYPES[r.doc_type] }, { key: 'status', header: 'Status', render: (r) => <StatusBadge status={docStatusKey(r)} map={DOC_STATUS_VIEW} /> },
          { key: 'ship', header: 'Shipment', render: (r) => r.shipments?.reference || '—' }, { key: 'drv', header: 'Driver', hideOnMobile: true, render: (r) => r.drivers?.profiles?.full_name || '—' }, { key: 'created_at', header: 'Created', render: (r) => fmtDateTime(r.created_at) }]} />
      {sel && <Detail id={sel} onClose={() => setSel(null)} onChanged={reload} />}
      {create && <CreateModal onClose={() => setCreate(false)} onCreated={(id) => { reload(); setSel(id) }} />}
    </>
  )
}
