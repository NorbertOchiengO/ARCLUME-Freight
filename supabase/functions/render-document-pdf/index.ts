// Server-side PDF rendering for a document version (pdf-lib). Flow:
//  1. Read the document AS THE CALLER (RLS decides whether they may see it — only members of its organisation, drivers only their own).
//     Everything done later with adminClient() is filtered by the document's org_id, which came from that RLS-checked read.
//  2. Render the stored, immutable version content + signature images. Nothing is taken from the request body except ids.
//  3. Store the PDF once per version in the private `documents` bucket (the DB only allows the first pdf_path attach) and return a short-lived signed URL.
import { PDFDocument, StandardFonts, rgb, PDFFont, PDFPage } from 'npm:pdf-lib@1.17.1'
import { adminClient, HttpError, requireCaller, userClient } from '../_shared/auth.ts'
import { corsHeaders, json } from '../_shared/cors.ts'
import { renderInvoice } from '../_shared/invoice-pdf.ts'

const NAVY = rgb(0.078, 0.149, 0.239); const ORANGE = rgb(0.949, 0.549, 0.157); const GREY = rgb(0.4, 0.45, 0.52)
const M = 48; const W = 595.28; const H = 841.89

const label = (k: string) => k.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
const scalar = (v: unknown): string => (v === null || v === undefined || v === '' ? '—' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v))

class Writer {
  page: PDFPage; y = H - M
  constructor(private doc: PDFDocument, private font: PDFFont, private bold: PDFFont, private footer: string) { this.page = this.newPage() }
  newPage() { const p = this.doc.addPage([W, H]); this.y = H - M; p.drawText(this.footer, { x: M, y: 24, size: 7.5, font: this.font, color: GREY }); return (this.page = p) }
  ensure(h: number) { if (this.y - h < M) this.newPage() }
  wrap(text: string, size: number, width: number, font = this.font): string[] {
    const out: string[] = []
    for (const para of String(text).split('\n')) {
      let line = ''
      for (const w of para.split(/\s+/)) {
        const t = line ? `${line} ${w}` : w
        if (font.widthOfTextAtSize(t, size) > width && line) { out.push(line); line = w } else line = t
      }
      out.push(line)
    }
    return out
  }
  text(t: string, { size = 10, bold = false, color = rgb(0.1, 0.1, 0.12), indent = 0, gap = 3 } = {}) {
    const f = bold ? this.bold : this.font
    for (const l of this.wrap(t, size, W - 2 * M - indent, f)) { this.ensure(size + gap); this.y -= size; this.page.drawText(l.replace(/[^\x20-\x7E -ÿ£€]/g, '?'), { x: M + indent, y: this.y, size, font: f, color }); this.y -= gap }
  }
  rule() { this.ensure(10); this.y -= 6; this.page.drawLine({ start: { x: M, y: this.y }, end: { x: W - M, y: this.y }, thickness: 0.6, color: rgb(0.85, 0.87, 0.9) }); this.y -= 8 }
  kv(k: string, v: unknown, indent = 0) { this.text(`${label(k)}: ${scalar(v)}`, { size: 9.5, indent }) }
  tree(v: unknown, indent = 0, depth = 0) {
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item && typeof item === 'object') { this.text(`${i + 1}.`, { size: 9.5, bold: true, indent }); this.tree(item, indent + 12, depth + 1); this.y -= 2 } else this.text(`• ${scalar(item)}`, { size: 9.5, indent })
      })
    } else if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (val && typeof val === 'object') { this.text(label(k), { size: 10, bold: true, indent, color: NAVY, gap: 2 }); this.tree(val, indent + 10, depth + 1) } else this.kv(k, val, indent)
      }
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  try {
    await requireCaller(req)
    const { document_id, version_no } = await req.json()
    if (!document_id) throw new HttpError(400, 'document_id required')

    const sb = userClient(req)
    const { data: d } = await sb.from('documents').select('id, org_id, reference, title, doc_type, status, current_version, shipment_id').eq('id', document_id).maybeSingle()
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
    const font = await pdf.embedFont(StandardFonts.Helvetica); const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
    const w = new Writer(pdf, font, bold, `${d.reference} · version ${v.version_no} · content hash ${String(v.content_hash).slice(0, 16)}… · generated ${new Date().toISOString()}`)

    w.page.drawRectangle({ x: 0, y: H - 70, width: W, height: 70, color: NAVY })
    w.page.drawRectangle({ x: 0, y: H - 74, width: W, height: 4, color: ORANGE })
    w.page.drawText(co.name ?? 'ARCLUME Freight', { x: M, y: H - 38, size: 18, font: bold, color: rgb(1, 1, 1) })
    w.page.drawText([co.address, co.email, co.phone].filter(Boolean).join('  ·  ').slice(0, 110), { x: M, y: H - 56, size: 8, font, color: rgb(0.8, 0.85, 0.92) })
    w.y = H - 100
    w.text(String(d.title ?? label(d.doc_type)), { size: 18, bold: true, color: NAVY, gap: 5 })
    w.text(`${d.reference}   ·   Version ${v.version_no}   ·   Status: ${label(d.status)}`, { size: 9.5, color: GREY })
    w.rule()
    w.tree(v.content)
    w.rule()

    w.text('Signatures', { size: 12, bold: true, color: NAVY })
    if (!forVersion.length) w.text('Not yet signed.', { size: 9.5, color: GREY })
    for (const s of forVersion) {
      w.ensure(90)
      w.text(`${s.signer_name} (${label(s.signer_role)}) — ${new Date(s.signed_at).toISOString().replace('T', ' ').slice(0, 16)} UTC · ${s.verification_method}`, { size: 9.5, bold: true })
      if (s.signature_path) {
        const { data: blob } = await admin.storage.from(s.signer_role === 'recipient' ? 'delivery-evidence' : 'signatures').download(s.signature_path)
        if (blob) { try { const img = await pdf.embedPng(new Uint8Array(await blob.arrayBuffer())); const sc = Math.min(160 / img.width, 55 / img.height); w.ensure(60); w.page.drawImage(img, { x: M, y: w.y - img.height * sc, width: img.width * sc, height: img.height * sc }); w.y -= img.height * sc + 6 } catch { w.text('(signature image unavailable)', { size: 8, color: GREY }) } }
      }
      w.text(`Signed content hash: ${s.content_hash}`, { size: 7.5, color: GREY })
    }
    if (forVersion.some((s) => s.content_hash !== v.content_hash)) w.text('WARNING: a signature does not match this version’s content hash.', { size: 9, bold: true, color: rgb(0.7, 0.1, 0.1) })

    return await finish(pdf)
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status)
    console.error(e)
    return json(req, { error: 'Could not generate the PDF' }, 500)
  }
})
