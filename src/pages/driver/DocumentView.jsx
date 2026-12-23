import { useState } from 'react'
import { Download, PenLine } from 'lucide-react'
import { useToast } from '../../contexts/ToastContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { documentPdfUrl, documentSignatures, documentVersionNumbers, evidenceUrl, signatureUrl } from '../../services/documents/documentsService.js'
import { fmtDate, fmtDateTime, fmtKg } from '../../lib/format.js'
import { DOC_STATUS_VIEW, DOC_TYPES, docStatusKey } from '../../lib/status.js'
import { Alert, Btn, Modal, StatusBadge } from '../../components/app/index.js'
import SignDocument from './SignDocument.jsx'

const CONDITION = { good: 'Good', minor_damage: 'Minor damage', major_damage: 'Major damage', wet: 'Wet', other: 'Other' }
const OUTCOME = { delivered: 'Delivered in full', partial: 'Partially delivered', failed: 'Could not deliver' }
const yesNo = (v) => (v === true ? 'Yes' : v === false ? 'No' : '—')

const Line = ({ k, v }) => (v === null || v === undefined || v === '' ? null : <div className="flex justify-between gap-4 py-1 text-sm"><span className="text-slate">{k}</span><span className="text-right font-medium text-ink">{v}</span></div>)
const Block = ({ title, children }) => <section className="mb-4"><h3 className="mb-1 text-xs font-bold uppercase tracking-[0.12em] text-slate">{title}</h3><div className="rounded-sm border border-line bg-white px-3 py-1.5">{children}</div></section>

function Shipment({ s }) {
  if (!s) return null
  return (
    <Block title={`Shipment ${s.reference}`}>
      <Line k="Customer" v={s.customer} /><Line k="From" v={s.origin} /><Line k="To" v={s.destination} />
      <Line k="Consignee" v={[s.consignee_name, s.consignee_phone].filter(Boolean).join(' · ')} />
      <Line k="Total" v={`${fmtKg(s.total_weight_kg)} · ${s.total_packages ?? 0} packages`} />
      {s.special_handling && <p className="my-1 rounded-sm bg-amber-50 p-2 text-sm text-amber-900">⚠ {s.special_handling}</p>}
      <ul className="mt-1 divide-y divide-line border-t border-line text-sm">{(s.cargo || []).map((c) => <li key={c.id} className="flex justify-between gap-3 py-1.5"><span>{c.quantity}× {c.description}{c.hazardous ? ' (hazardous)' : ''}</span><span className="shrink-0 text-slate">{fmtKg(c.weight_kg)}</span></li>)}</ul>
      {(s.containers || []).length > 0 && <p className="py-1.5 text-xs text-slate">Containers: {s.containers.map((k) => `${k.container_no}${k.seal_no ? ` (seal ${k.seal_no})` : ''}`).join(', ')}</p>}
    </Block>
  )
}

function Delivery({ d, cargo }) {
  if (!d) return <Alert tone="info">Delivery details are added once you record the delivery on the Journey screen.</Alert>
  const names = new Map((cargo || []).map((c) => [c.id, c.description]))
  const rc = d.recipient_checks
  return (
    <Block title="Delivery">
      <Line k="Outcome" v={OUTCOME[d.outcome] || d.outcome} />
      <Line k="Delivered / rejected / missing" v={`${d.delivered_quantity ?? 0} / ${d.rejected_quantity ?? 0} / ${d.missing_quantity ?? 0}`} />
      <Line k="Condition" v={CONDITION[d.cargo_condition] || d.cargo_condition} />
      <Line k="Recipient" v={[d.recipient_name, d.recipient_phone].filter(Boolean).join(' · ')} />
      <Line k="Confirmed by" v={d.recipient_verified_by === 'code' ? 'Delivery code' : d.recipient_verified_by === 'signature' ? 'Signature' : null} />
      <Line k="Remarks" v={d.remarks} />
      {rc && (
        <div className="mt-1 border-t border-line pt-1.5">
          <p className="text-xs font-bold uppercase tracking-[0.1em] text-slate">Recipient inspection</p>
          <Line k="Inspected the shipment" v={yesNo(rc.inspected)} /><Line k="Confirmed the condition" v={yesNo(rc.condition_checked)} /><Line k="Goods match the order" v={yesNo(rc.goods_match)} />
          {(rc.items || []).length > 0 && <ul className="mt-1 text-sm">{rc.items.map((i) => <li key={i.id} className={i.ok ? 'text-green-700' : 'text-red-700'}>{i.ok ? '✓' : '✗'} {names.get(i.id) || 'Item'}</li>)}</ul>}
        </div>)}
    </Block>
  )
}

function Plain({ c }) {
  return (
    <>
      <Block title="Run"><Line k="Reference" v={c.assignment?.reference} /><Line k="Planned start" v={c.assignment?.scheduled_start && fmtDateTime(c.assignment.scheduled_start)} /><Line k="Planned end" v={c.assignment?.scheduled_end && fmtDateTime(c.assignment.scheduled_end)} /><Line k="Instructions" v={c.assignment?.instructions} /></Block>
      <Block title="Driver & vehicle"><Line k="Driver" v={c.driver?.name} /><Line k="Licence" v={[c.driver?.licence_number, c.driver?.licence_category].filter(Boolean).join(' · ')} /><Line k="Vehicle" v={[c.vehicle?.registration, c.vehicle?.make, c.vehicle?.model].filter(Boolean).join(' · ')} /><Line k="Max payload" v={c.vehicle?.max_payload_kg != null ? fmtKg(c.vehicle.max_payload_kg) : null} /></Block>
      {c.route && <Block title="Route"><Line k="Name" v={c.route.name} /><Line k="From" v={c.route.origin} /><Line k="To" v={c.route.destination} />{(c.route.stops || []).map((s) => <Line key={s.sequence} k={`Stop ${s.sequence}`} v={s.name} />)}</Block>}
      {(c.shipments || []).map((s) => <Shipment key={s.id} s={s} />)}
      {c.totals && <Block title="Totals"><Line k="Weight" v={fmtKg(c.totals.weight_kg)} /><Line k="Packages" v={c.totals.packages} /><Line k="Containers" v={c.totals.containers} /></Block>}
    </>
  )
}

function SigImage({ s }) {
  const { data } = useQuery(() => (s.signature_path ? (s.signer_role === 'recipient' ? evidenceUrl(s.signature_path) : signatureUrl(s.signature_path)) : Promise.resolve(null)), [s.id])
  return data ? <img src={data} alt={`Signature of ${s.signer_name}`} className="mt-2 h-16 rounded-sm border border-line bg-white" /> : null
}

/** What the driver sees when they open a document: its content, then the signature block (signatures appear here as soon as they are made). */
export default function DocumentView({ doc, run, gate, onClose, onChanged }) {
  const toast = useToast()
  const [signing, setSigning] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  const sigs = useQuery(() => documentSignatures(doc.id), [doc.id, doc.status, doc.current_version])
  const vers = useQuery(() => documentVersionNumbers(doc.id), [doc.id, doc.current_version])
  const c = doc.content || {}
  const verNo = new Map((vers.data || []).map((v) => [v.id, v.version_no]))
  const current = (sigs.data || []).filter((s) => !verNo.size || verNo.get(s.version_id) === doc.current_version)
  const older = (sigs.data || []).filter((s) => verNo.size && verNo.get(s.version_id) !== doc.current_version)
  const driverSigned = current.some((s) => s.signer_role === 'driver')
  const recipientSigned = current.some((s) => s.signer_role === 'recipient')

  async function pdf() {
    setPdfBusy(true)
    try { window.open(await documentPdfUrl(doc.id, doc.current_version), '_blank', 'noopener') } catch (e) { toast.error(e) } finally { setPdfBusy(false) }
  }

  // Signing replaces the viewer (two stacked dialogs fight over focus and the signature pad); Cancel returns to the document.
  if (signing) return <SignDocument doc={doc} onClose={() => setSigning(false)} onDone={(r) => { onChanged(r); sigs.reload?.() }} />
  return (
    <>
      <Modal open onClose={onClose} size="lg" title={`${DOC_TYPES[doc.doc_type] || doc.title} · ${doc.reference}`}
        footer={<><Btn icon={Download} loading={pdfBusy} onClick={pdf}>PDF</Btn><Btn onClick={onClose}>Close</Btn>{gate.can && <Btn variant="primary" size="lg" icon={PenLine} onClick={() => setSigning(true)}>Review & sign</Btn>}</>}>
        <div className="mb-3 flex flex-wrap items-center gap-2"><StatusBadge status={docStatusKey(doc)} map={DOC_STATUS_VIEW} /><span className="text-sm text-slate">Version {doc.current_version}{doc.issued_at ? ` · issued ${fmtDate(doc.issued_at)}` : ''}</span></div>
        {doc.review_note && <Alert className="mb-3" tone="warning" title="Note from dispatch">{doc.review_note}</Alert>}
        {gate.hint && <Alert className="mb-3" tone="info">{gate.hint}</Alert>}

        {doc.doc_type === 'delivery_note' ? <><Shipment s={c.shipment} /><Delivery d={c.delivery} cargo={c.shipment?.cargo} /></> : <Plain c={c} />}

        <Block title="Signatures">
          {current.map((s) => (
            <div key={s.id} className="border-b border-line py-2 last:border-0">
              <p className="text-sm font-semibold text-navy">{s.signer_name} <span className="font-normal text-slate">({s.signer_role === 'recipient' ? 'recipient' : 'driver'})</span></p>
              <p className="text-xs text-slate">{fmtDateTime(s.signed_at)}{s.verification_method === 'code' ? ' · confirmed with delivery code' : ''}</p>
              <SigImage s={s} />
            </div>))}
          {doc.requires_driver_signature && !driverSigned && <p className="py-2 text-sm text-slate">Driver signature: <strong>not signed yet</strong></p>}
          {doc.doc_type === 'delivery_note' && !recipientSigned && <p className="py-2 text-sm text-slate">Recipient signature: <strong>not signed yet</strong> — captured on the Journey screen at delivery.</p>}
          {older.length > 0 && <p className="py-2 text-xs text-slate">{older.length} signature{older.length === 1 ? '' : 's'} on an earlier version are kept on record but don’t count for this one.</p>}
        </Block>
      </Modal>
    </>
  )
}
