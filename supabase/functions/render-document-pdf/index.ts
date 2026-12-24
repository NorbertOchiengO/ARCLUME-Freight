// Server-side PDF rendering for a document version (pdf-lib). Flow:
//  1. Read the document AS THE CALLER (RLS decides whether they may see it — only members of its organisation, drivers only their own).
//     Everything done later with adminClient() is filtered by the document's org_id, which came from that RLS-checked read.
//  2. Render the stored, immutable version content + signature images. Nothing is taken from the request body except ids.
//  3. Store the PDF once per version in the private `documents` bucket (the DB only allows the first pdf_path attach) and return a short-lived signed URL.
import { PDFDocument } from 'npm:pdf-lib@1.17.1'
import { adminClient, HttpError, requireCaller, userClient } from '../_shared/auth.ts'
import { corsHeaders, json } from '../_shared/cors.ts'
import { renderInvoice } from '../_shared/invoice-pdf.ts'
import { renderOperationalDocument } from '../_shared/doc-pdf.ts'
import type { Meta, Sig } from '../_shared/doc-pdf.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  try {
    await requireCaller(req)
    const { document_id, version_no } = await req.json()
    if (!document_id) throw new HttpError(400, 'document_id required')

    const sb = userClient(req)
    const { data: d } = await sb.from('documents').select('id, org_id, reference, title, doc_type, status, current_version, shipment_id, issued_by, issued_at, approved_by, approved_at').eq('id', document_id).maybeSingle()
    if (!d) throw new HttpError(404, 'Document not found')
    const vno = Number(version_no) || d.current_version
    const { data: v } = await sb.from('document_versions').select('id, version_no, content, content_hash, created_at, pdf_path').eq('document_id', document_id).eq('version_no', vno).maybeSingle()
    if (!v) throw new HttpError(404, 'Version not found')

    const admin = adminClient()
    const sign = async (path: string) => {
      const { data, error } = await admin.storage.from('documents').createSignedUrl(path, 300)
      if (error) throw new HttpError(500, 'Could not sign the file URL')
      return data.signedUrl
    }
    const { data: sigs } = await sb.from('document_signatures').select('signer_name, signer_role, signed_at, signature_path, verification_method, content_hash, version_id').eq('document_id', document_id).order('signed_at')
    const forVersion = (sigs ?? []).filter((s) => s.version_id === v.id)
    // A stored PDF is only reusable while the version has no signatures: signatures are added to the SAME version after it is issued,
    // so a PDF cached before signing would otherwise never show them. Signed renders are stored per signature count.
    const signedName = `v${v.version_no}-s${forVersion.length}.pdf`
    const signedPath = `${d.org_id}/${d.id}/${signedName}`
    if (forVersion.length === 0 && v.pdf_path) return json(req, { url: await sign(v.pdf_path), cached: true })
    if (forVersion.length > 0) {
      const { data: found } = await admin.storage.from('documents').list(`${d.org_id}/${d.id}`, { search: signedName })
      if (found?.some((f) => f.name === signedName)) return json(req, { url: await sign(signedPath), cached: true })
    }
    const { data: company } = await admin.from('organization_settings').select('value').eq('org_id', d.org_id).eq('key', 'company').maybeSingle()
    const co = (company?.value ?? {}) as Record<string, string>

    async function finish(doc: PDFDocument) {
      const bytes = await doc.save()
      const signed = forVersion.length > 0
      const path = signed ? signedPath : `${d.org_id}/${d.id}/v${v.version_no}.pdf`
      const { error: upErr } = await admin.storage.from('documents').upload(path, bytes, { contentType: 'application/pdf', upsert: signed })
      if (upErr && !/exists|duplicate/i.test(upErr.message)) throw new HttpError(500, 'Could not store the PDF')
      if (signed) return json(req, { url: await sign(path) })
      // The database permits only the first attach of pdf_path to an immutable version.
      await admin.from('document_versions').update({ pdf_path: path, pdf_generated_at: new Date().toISOString() }).eq('id', v.id).eq('org_id', d.org_id).is('pdf_path', null)
      return json(req, { url: await sign(path) })
    }
    const pdf = await PDFDocument.create()
    if (d.doc_type === 'invoice' && (v.content as { kind?: string })?.kind === 'invoice') {
      await renderInvoice(pdf, v.content, { reference: d.reference, version: v.version_no, hash: String(v.content_hash) })
      return await finish(pdf)
    }
    // Signatures: a proof of delivery carries no signatures of its own; the ones shown are those on the source delivery note (same org, RLS-checked).
    type SigRow = { signer_name: string; signer_role: string; signed_at: string; signature_path: string | null; verification_method: string; content_hash: string; version_id: string }
    let shown: SigRow[] = forVersion as SigRow[]
    const content = v.content as { source_document?: string }
    if (d.doc_type === 'proof_of_delivery' && content?.source_document) {
      const { data: src } = await sb.from('documents').select('id, org_id, current_version').eq('reference', content.source_document).eq('org_id', d.org_id).maybeSingle()
      if (src) {
        const { data: sv } = await sb.from('document_versions').select('id').eq('document_id', src.id).eq('version_no', src.current_version).maybeSingle()
        const { data: ss } = await sb.from('document_signatures').select('signer_name, signer_role, signed_at, signature_path, verification_method, content_hash, version_id').eq('document_id', src.id).order('signed_at')
        shown = ((ss ?? []) as SigRow[]).filter((x) => x.version_id === sv?.id)
      }
    }
    const sigImgs: Sig[] = []
    for (const s of shown) {
      let img = null
      if (s.signature_path) {
        const { data: blob } = await admin.storage.from(s.signer_role === 'recipient' ? 'delivery-evidence' : 'signatures').download(s.signature_path)
        if (blob) { try { img = await pdf.embedPng(new Uint8Array(await blob.arrayBuffer())) } catch { img = null } }
      }
      sigImgs.push({ signer_name: s.signer_name, signer_role: s.signer_role, signed_at: s.signed_at, verification_method: s.verification_method, img })
    }
    // People and locale for the header: ids come from the RLS-checked document row; lookups are restricted to this organisation.
    const ids = [d.issued_by, d.approved_by].filter(Boolean) as string[]
    const names = new Map<string, string>()
    if (ids.length) { const { data: ps } = await admin.from('profiles').select('id, full_name').in('id', ids); (ps ?? []).forEach((p: { id: string; full_name: string | null }) => names.set(p.id, p.full_name ?? '')) }
    const { data: org } = await admin.from('organizations').select('region_code').eq('id', d.org_id).maybeSingle()
    const { data: region } = org?.region_code ? await admin.from('region_profiles').select('locale, default_timezone').eq('code', org.region_code).maybeSingle() : { data: null }
    const { data: ops } = await admin.from('organization_settings').select('value').eq('org_id', d.org_id).eq('key', 'operations').maybeSingle()
    const tz = (ops?.value as { timezone?: string } | undefined)?.timezone ?? region?.default_timezone ?? 'UTC'
    const meta: Meta = {
      reference: d.reference, title: String(d.title ?? ''), docType: d.doc_type, status: d.status, version: v.version_no, hash: String(v.content_hash),
      issuedAt: d.issued_at, issuedBy: d.issued_by ? names.get(d.issued_by) || null : null, approvedAt: d.approved_at, approvedBy: d.approved_by ? names.get(d.approved_by) || null : null,
      locale: region?.locale ?? 'en-GB', timeZone: tz,
    }
    try { new Intl.DateTimeFormat('en', { timeZone: meta.timeZone }) } catch { meta.timeZone = 'UTC' }
    await renderOperationalDocument(pdf, { ...(v.content as object), company: { ...co, ...(((v.content as { company?: object }).company) ?? {}) } }, meta, sigImgs)
    return await finish(pdf)
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status)
    console.error(e)
    return json(req, { error: 'Could not generate the PDF' }, 500)
  }
})
