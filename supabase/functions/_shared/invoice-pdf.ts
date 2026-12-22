// Invoice layout for the PDF renderer (pdf-lib, Helvetica). Mirrors the ARCLUME invoice design:
// logo + INVOICE heading, info panel, Bill To / Ship To cards, navy line-item table, totals with a highlighted total,
// payment information, terms, and a navy footer band. All values come from the stored, immutable document version.
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'npm:pdf-lib@1.17.1'
import { LOGO_ASPECT, LOGO_PNG_BASE64 } from './logo.ts'

const NAVY = rgb(0.078, 0.149, 0.239); const ORANGE = rgb(0.949, 0.42, 0.11); const BLUE = rgb(0.04, 0.27, 0.8)
const INK = rgb(0.1, 0.12, 0.16); const GREY = rgb(0.4, 0.45, 0.52); const PANEL = rgb(0.945, 0.953, 0.97); const LINE = rgb(0.86, 0.88, 0.92); const WHITE = rgb(1, 1, 1)
const W = 595.28; const H = 841.89; const M = 40; const FOOT = 74

const clean = (s: unknown) => String(s ?? '').replace(/[^\x20-\x7E -ÿ£€]/g, '?')
// deno-lint-ignore no-explicit-any
export async function renderInvoice(pdf: PDFDocument, content: any, meta: { reference: string; version: number; hash: string }) {
  const font = await pdf.embedFont(StandardFonts.Helvetica); const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const inv = content.invoice ?? {}; const cust = content.customer ?? {}; const co = content.company ?? {}; const cur = String(inv.currency ?? '')
  // Locale, currency symbol and tax label come from the organisation's region, captured in the issued snapshot (content.region).
  // An invoice keeps the currency it was issued in: the region's symbol is used only when it is that currency, else the ISO code.
  const reg = content.region ?? {}; const loc = reg.locale ?? 'en'; const taxName = String(reg.tax_label ?? 'Tax')
  const money = (n: unknown, c: string) => `${reg.currency_code === c && reg.currency_symbol ? reg.currency_symbol : `${c} `}${Number(n ?? 0).toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const day = (s: unknown) => { if (!s) return '—'; const d = new Date(String(s)); return isNaN(+d) ? String(s) : d.toLocaleDateString(loc, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) }
  const logo = await pdf.embedPng(Uint8Array.from(atob(LOGO_PNG_BASE64), (c) => c.charCodeAt(0)))
  let page!: PDFPage; let y = 0

  const wrap = (t: string, size: number, width: number, f: PDFFont) => {
    const out: string[] = []
    for (const para of String(t ?? '').split('\n').map(clean)) { let line = ''; for (const w of para.split(/\s+/)) { const x = line ? `${line} ${w}` : w; if (f.widthOfTextAtSize(x, size) > width && line) { out.push(line); line = w } else line = x } out.push(line) }
    return out
  }
  const text = (t: string, x: number, yy: number, size = 9, f = font, color = INK) => page.drawText(clean(t), { x, y: yy, size, font: f, color })
  const right = (t: string, xr: number, yy: number, size = 9, f = font, color = INK) => page.drawText(clean(t), { x: xr - f.widthOfTextAtSize(clean(t), size), y: yy, size, font: f, color })
  const para = (t: string, x: number, yy: number, width: number, size = 8.5, f = font, color = GREY, lead = 1.45) => { let c = yy; for (const l of wrap(t, size, width, f)) { text(l, x, c, size, f, color); c -= size * lead } return c }

  const footer = () => {
    page.drawRectangle({ x: 0, y: 0, width: W, height: FOOT - 26, color: NAVY })
    page.drawRectangle({ x: 0, y: FOOT - 26, width: W, height: 3, color: ORANGE })
    text(co.name ?? 'ARCLUME Freight', M, 34, 10.5, bold, WHITE)
    text([co.address, co.phone, co.email].filter(Boolean).join('   ·   ').slice(0, 120), M, 20, 7.5, font, rgb(0.8, 0.85, 0.92))
    text(`${meta.reference} · version ${meta.version} · content hash ${String(meta.hash).slice(0, 16)}...`, M, FOOT - 14, 6.5, font, GREY)
  }
  const newPage = () => { page = pdf.addPage([W, H]); footer(); y = H - M; return page }
  newPage()

  // header ------------------------------------------------------------
  const lw = 150; const lh = lw / LOGO_ASPECT
  page.drawImage(logo, { x: M, y: H - M - lh + 6, width: lw, height: lh })
  let cy = H - M - lh - 8
  for (const l of [co.address, co.phone, co.email].filter(Boolean)) { cy = para(String(l), M, cy, 230, 8.5, font, GREY, 1.5) }
  right('INVOICE', W - M, H - 74, 40, bold, NAVY)
  right('THANK YOU FOR YOUR BUSINESS', W - M, H - 90, 7, font, GREY)
  page.drawRectangle({ x: W - M - 90, y: H - 98, width: 90, height: 2, color: ORANGE })
  const bx = W - M - 215; const by = H - 176
  page.drawRectangle({ x: bx, y: by, width: 215, height: 66, color: PANEL })
  const rows: [string, string][] = [['Invoice No', inv.reference], ['Invoice Date', day(inv.issue_date)], ['Due Date', day(inv.due_date)], ['Shipment', inv.shipment_reference ?? '—']]
  rows.forEach(([k, v], i) => { text(k, bx + 12, by + 50 - i * 14, 8.5, bold, NAVY); text(String(v ?? '—'), bx + 92, by + 50 - i * 14, 8.5, font, INK) })
  y = Math.min(cy, by) - 22

  // bill-to / shipment cards --------------------------------------------
  const cw = (W - 2 * M - 14) / (inv.shipment_reference ? 2 : 1); const chh = 84
  const card = (x: number, title: string, lines: string[]) => {
    page.drawRectangle({ x, y: y - chh, width: cw, height: chh, color: PANEL })
    page.drawCircle({ x: x + 22, y: y - 20, size: 8, color: NAVY }); page.drawCircle({ x: x + 22, y: y - 20, size: 3, color: ORANGE })
    text(title, x + 38, y - 24, 11, bold, NAVY)
    let c = y - 42; for (const l of lines.filter(Boolean)) { for (const w of wrap(l, 8.5, cw - 28, font).slice(0, 2)) { text(w, x + 16, c, 8.5, font, INK); c -= 11.5 } }
  }
  card(M, 'Bill To', [`${cust.name ?? ''}`, cust.address ?? '', cust.email ?? '', cust.tax_number ? `Tax no: ${cust.tax_number}` : ''])
  if (inv.shipment_reference) card(M + cw + 14, 'Shipment', [`Reference: ${inv.shipment_reference}`, `Currency: ${cur}`, inv.due_date ? `Payment due: ${day(inv.due_date)}` : ''])
  y -= chh + 22

  // line items -----------------------------------------------------------
  const cDesc = M + 12; const cQty = W - M - 218; const cUnit = W - M - 118; const cAmt = W - M - 12
  const head = () => { page.drawRectangle({ x: M, y: y - 24, width: W - 2 * M, height: 24, color: NAVY }); text('DESCRIPTION', cDesc, y - 16, 8, bold, WHITE); right('QTY', cQty, y - 16, 8, bold, WHITE); right('UNIT PRICE', cUnit, y - 16, 8, bold, WHITE); right('AMOUNT', cAmt, y - 16, 8, bold, WHITE); y -= 24 }
  head()
  const items = (content.items ?? []) as Array<Record<string, unknown>>
  items.forEach((it, i) => {
    const lines = wrap(`${String(it.description ?? '')}${it.tax_code && it.tax_code !== 'standard' ? ` (${String(it.tax_code).replace(/_/g, '-')})` : ''}`, 9, cQty - cDesc - 50, font); const rh = Math.max(26, lines.length * 12 + 14)
    if (y - rh < FOOT + 40) { newPage(); head() }
    if (i % 2 === 1) page.drawRectangle({ x: M, y: y - rh, width: W - 2 * M, height: rh, color: PANEL })
    lines.forEach((l, k) => text(l, cDesc, y - 17 - k * 12, 9, font, INK))
    right(String(Number(it.quantity ?? 1)), cQty, y - 17, 9); right(money(it.unit_price, cur), cUnit, y - 17, 9); right(money(it.line_total, cur), cAmt, y - 17, 9, bold)
    y -= rh
  })
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: LINE })
  y -= 22

  // totals + note ---------------------------------------------------------
  if (y - 150 < FOOT + 30) { newPage() }
  const tw = 230; const tx = W - M - tw; const top = y
  page.drawRectangle({ x: tx, y: top - 56, width: tw, height: 56, color: PANEL })
  text('Subtotal', tx + 14, top - 20, 9.5, font, INK); right(money(inv.subtotal, cur), tx + tw - 14, top - 20, 9.5)
  text(`${taxName} (${Number(inv.vat_rate ?? 0)}% on standard-rated lines)`, tx + 14, top - 40, 9.5, font, INK); right(money(inv.vat_amount, cur), tx + tw - 14, top - 40, 9.5)
  page.drawRectangle({ x: tx, y: top - 92, width: 90, height: 36, color: NAVY }); page.drawRectangle({ x: tx + 90, y: top - 92, width: tw - 90, height: 36, color: ORANGE })
  text('Total', tx + 14, top - 79, 13, bold, WHITE); right(money(inv.total, cur), tx + tw - 14, top - 79, 14, bold, WHITE)
  const nw = tx - M - 16
  page.drawRectangle({ x: M, y: top - 92, width: nw, height: 92, color: PANEL })
  text('A note from us', M + 14, top - 22, 10.5, bold, ORANGE)
  para(inv.notes ? String(inv.notes) : `Thank you for choosing ${co.name ?? 'ARCLUME Freight'}. We appreciate your business and look forward to working with you again.`, M + 14, top - 38, nw - 28, 8.5, font, INK)
  if (reg.etims && (inv.etims_invoice_no || inv.etims_qr_data)) {
    // Recorded by a person from KRA's system; ARCLUME does not generate or verify these values.
    let ey = top - 92 - 18; text('KRA eTIMS', M, ey, 9.5, bold, NAVY); ey -= 13
    if (inv.etims_invoice_no) { text(`Invoice no: ${String(inv.etims_invoice_no)}`, M, ey, 8.5, font, INK); ey -= 12 }
    if (inv.etims_qr_data) ey = para(`Verification data: ${String(inv.etims_qr_data)}`, M, ey, W - 2 * M, 8, font, INK)
    y = Math.min(ey, top - 92) - 20
  } else y = top - 92 - 28

  // payment + terms ---------------------------------------------------------
  if (y - 120 < FOOT + 30) newPage()
  const colW = (W - 2 * M - 30) / 2
  text('Payment Information', M, y, 11, bold, NAVY); text('Terms & Conditions', M + colW + 30, y, 11, bold, NAVY)
  page.drawLine({ start: { x: M, y: y - 6 }, end: { x: M + colW, y: y - 6 }, thickness: 1.2, color: ORANGE }); page.drawLine({ start: { x: M + colW + 30, y: y - 6 }, end: { x: W - M, y: y - 6 }, thickness: 1.2, color: ORANGE })
  para(inv.payment_instructions ? String(inv.payment_instructions) : 'Please contact us for our bank details.', M, y - 22, colW, 8.5, font, INK)
  const terms = [`Payment is due by ${day(inv.due_date)}.`, `Please quote ${inv.reference} with your payment.`, 'Late payments may incur additional charges.', `Questions about this invoice? ${[co.email, co.phone].filter(Boolean).join(' · ') || 'Contact us'}.`]
  let ty = y - 22; terms.forEach((t, i) => { ty = para(`${i + 1}. ${t}`, M + colW + 30, ty, colW, 8.5, font, INK) - 2 })
  y = Math.min(ty, y - 80) - 20
  text('Thank you!', M, Math.max(y, FOOT + 20), 18, bold, BLUE)
}
