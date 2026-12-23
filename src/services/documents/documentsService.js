import { from, rpc, unwrap, unwrapWithCount, range, fromOrg } from '../supabase/helpers.js'
import { requireSupabase } from '../supabase/client.js'
import { signedUrl } from '../supabase/storage.js'
import { friendlyError } from '../../lib/errors.js'

export async function listDocuments({ type, status, search, page = 1, pageSize = 25 } = {}) {
  let q = fromOrg('documents').select('*, drivers!documents_assigned_driver_id_fkey(driver_code, profiles!drivers_profile_id_fkey(full_name)), shipments!documents_shipment_id_fkey(reference), customers!documents_customer_id_fkey(name)', { count: 'exact' }).order('created_at', { ascending: false })
  if (type) q = q.eq('doc_type', type)
  if (status) q = q.eq('status', status)
  if (search) q = q.ilike('reference', `%${search.trim()}%`)
  const [a, b] = range(page, pageSize)
  return unwrapWithCount(q.range(a, b))
}
export const getDocument = (id) => unwrap(fromOrg('documents').select('*, drivers!documents_assigned_driver_id_fkey(driver_code, profiles!drivers_profile_id_fkey(full_name)), shipments!documents_shipment_id_fkey(reference, id), customers!documents_customer_id_fkey(name)').eq('id', id).single())
export const documentVersions = (id) => unwrap(fromOrg('document_versions').select('*, profiles!created_by(full_name)').eq('document_id', id).order('version_no', { ascending: false }))
/** Version ids -> numbers (drivers cannot read the author's profile, so this is leaner than documentVersions). */
export const documentVersionNumbers = (id) => unwrap(fromOrg('document_versions').select('id, version_no').eq('document_id', id))
export const documentSignatures = (id) => unwrap(fromOrg('document_signatures').select('*').eq('document_id', id).order('signed_at'))
export const deliveryNoteFor = (docId) => unwrap(fromOrg('delivery_notes').select('*').eq('document_id', docId).maybeSingle())
export const dispatchNoteForDoc = (docId) => unwrap(fromOrg('dispatch_notes').select('*').eq('document_id', docId).maybeSingle())

export const createDocument = ({ type, shipmentId, assignmentId, title, content }) =>
  rpc('create_document', { p_type: type, p_shipment: shipmentId || null, p_assignment: assignmentId || null, p_title: title || null, p_content: content || null })
export const reviseDocument = (id, reason, content) => rpc('revise_document', { p_document: id, p_reason: reason, p_content: content || null })
export const approveDocument = (id, note) => rpc('approve_document', { p_document: id, p_note: note || null })
export const rejectDocument = (id, note) => rpc('reject_document', { p_document: id, p_note: note })

/** Server-side PDF rendering (Edge Function `render-document-pdf`): returns a short-lived signed URL of the stored PDF. */
export async function documentPdfUrl(documentId, versionNo) {
  const { data, error } = await requireSupabase().functions.invoke('render-document-pdf', { body: { document_id: documentId, version_no: versionNo || null } })
  if (error || data?.error) {
    let msg = data?.error || error?.message
    try { const b = await error?.context?.json?.(); if (b?.error) msg = b.error } catch { /* ignore */ }
    throw Object.assign(new Error(msg || 'Could not generate the PDF.'), { friendly: true })
  }
  return data.url
}
export const signatureUrl = (path) => signedUrl('signatures', path)
export const evidenceUrl = (path) => signedUrl('delivery-evidence', path)
export { friendlyError }
