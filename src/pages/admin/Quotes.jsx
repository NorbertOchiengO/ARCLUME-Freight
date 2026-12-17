import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { convertQuote, listQuoteRequests, updateQuoteRequest } from '../../services/shipments/shipmentsService.js'
import { allCustomers } from '../../services/customers/customersService.js'
import { fmtDate, fmtDateTime } from '../../lib/format.js'
import { Badge, Btn, Chips, DataTable, Dl, Drawer, EmptyState, Field, PageHeader } from '../../components/app/index.js'

const STATUSES = ['new', 'contacted', 'quoted', 'won', 'lost', 'spam']
const TONE = { new: 'orange', contacted: 'blue', quoted: 'indigo', won: 'green', lost: 'slate', spam: 'red' }

function Detail({ q, onClose, onChanged, canEdit }) {
  const nav = useNavigate()
  const { busy, run } = useAction()
  const { data: customers } = useQuery(() => allCustomers(), [])
  const [customer, setCustomer] = useState('')
  const [notes, setNotes] = useState(q.internal_notes || '')
  const save = async (patch, msg) => { if (await run(() => updateQuoteRequest(q.id, patch), { success: msg })) onChanged() }
  async function convert() {
    const s = await run(() => convertQuote(q.id, customer || null), { success: 'Converted to shipment' })
    if (s) { onChanged(); onClose(); nav(`/admin/shipments/${s.id || s}`) }
  }
  return (
    <Drawer open onClose={onClose} title={q.reference} subtitle={`${q.name}${q.business ? ` · ${q.business}` : ''}`}>
      <div className="space-y-6">
        <Dl items={[['Email', <a className="underline" href={`mailto:${q.email}`}>{q.email}</a>], ['Phone', <a className="underline" href={`tel:${q.phone}`}>{q.phone}</a>], ['Origin', q.origin], ['Destination', q.destination], ['Service', q.service], ['Preferred date', fmtDate(q.preferred_date)], ['Received', fmtDateTime(q.created_at)], ['Status', <Badge tone={TONE[q.status]}>{q.status}</Badge>]]} />
        <Dl cols={1} items={[['Cargo', q.cargo], ['Requirements', q.requirements]]} />
        {canEdit && (
          <>
            <Field label="Status" as="select" value={q.status} options={STATUSES} onChange={(e) => save({ status: e.target.value }, 'Status updated')} disabled={busy} />
            <div><Field as="textarea" label="Internal notes" value={notes} onChange={(e) => setNotes(e.target.value)} /><Btn size="sm" className="mt-2" loading={busy} disabled={notes === (q.internal_notes || '')} onClick={() => save({ internal_notes: notes }, 'Notes saved')}>Save notes</Btn></div>
            {q.converted_shipment_id
              ? <Btn to={`/admin/shipments/${q.converted_shipment_id}`}>Open converted shipment</Btn>
              : (
                <div className="rounded-sm border border-line bg-warm p-4">
                  <p className="mb-2 text-sm font-semibold text-navy">Convert to shipment</p>
                  <Field as="select" label="Customer" placeholder="Create/match from request details" value={customer} onChange={(e) => setCustomer(e.target.value)} options={(customers || []).map((c) => ({ value: c.id, label: c.name }))} hint="Leave blank to create a customer from the requester’s details." />
                  <Btn variant="primary" className="mt-3" loading={busy} onClick={convert}>Convert</Btn>
                </div>
              )}
          </>
        )}
      </div>
    </Drawer>
  )
}

export default function Quotes() {
  const { can } = useAuth()
  const [status, setStatus] = useState('')
  const [sel, setSel] = useState(null)
  const { data, loading, error, reload } = useQuery(() => listQuoteRequests(status), [status])
  const columns = [
    { key: 'reference', header: 'Reference' },
    { key: 'name', header: 'From', render: (r) => <>{r.name}{r.business && <span className="block text-xs text-slate">{r.business}</span>}</> },
    { key: 'route', header: 'Route', render: (r) => `${r.origin} → ${r.destination}` },
    { key: 'service', header: 'Service' },
    { key: 'status', header: 'Status', render: (r) => <Badge tone={TONE[r.status]} dot>{r.status}</Badge> },
    { key: 'created_at', header: 'Received', render: (r) => fmtDateTime(r.created_at) },
  ]
  return (
    <>
      <PageHeader title="Quote requests" subtitle="Enquiries submitted through the public website." />
      <DataTable columns={columns} rows={data} loading={loading} error={error} onRetry={reload} onRowClick={setSel} mobileTitle="reference" caption="Quote requests"
        empty={<EmptyState title="No quote requests" text="New website enquiries appear here." />}
        toolbar={<Chips label="Status" value={status} onChange={setStatus} options={[{ value: '', label: 'All' }, ...STATUSES.map((s) => ({ value: s, label: s }))]} />} />
      {sel && <Detail q={sel} canEdit={can('shipments.manage')} onClose={() => setSel(null)} onChanged={() => { reload(); setSel(null) }} />}
    </>
  )
}
