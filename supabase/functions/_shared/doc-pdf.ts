// Operational document layouts for the PDF renderer (pdf-lib, Helvetica): dispatch note, delivery note, cargo manifest, proof of delivery,
// plus a tidy generic layout for every other document type. They share the INVOICE design (see invoice-pdf.ts): logo + big title,
// shaded info panel, cards with a navy/orange marker, navy table headers, orange rules and a navy footer band — so every PDF looks like one family.
// Everything printed comes from the stored, immutable document version (content) and the signatures made on it. Nothing is invented:
// a value that is not in the record prints as an em dash or a blank line to fill in by hand.
import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts, rgb } from 'npm:pdf-lib@1.17.1'
import { LOGO_ASPECT, LOGO_PNG_BASE64 } from './logo.ts'

const NAVY = rgb(0.078, 0.149, 0.239); const ORANGE = rgb(0.949, 0.42, 0.11); const BLUE = rgb(0.04, 0.27, 0.8)
const INK = rgb(0.1, 0.12, 0.16); const GREY = rgb(0.4, 0.45, 0.52); const PANEL = rgb(0.945, 0.953, 0.97); const LINE = rgb(0.86, 0.88, 0.92); const WHITE = rgb(1, 1, 1)
const RED = rgb(0.7, 0.1, 0.1); const GREEN = rgb(0.09, 0.45, 0.25)
const W = 595.28; const H = 841.89; const M = 40; const FOOT = 74; const CW = W - 2 * M

export type Sig = { signer_name: string; signer_role: string; signed_at: string; verification_method: string; img: PDFImage | null }
export type Meta = {
  reference: string; title: string; docType: string; status: string; version: number; hash: string
  issuedAt?: string | null; issuedBy?: string | null; approvedBy?: string | null; approvedAt?: string | null
  locale?: string; timeZone?: string
}
// deno-lint-ignore no-explicit-any
type Json = any

// Helvetica (WinAnsi) cannot draw arrows or most typographic marks, so swap them for plain look-alikes instead of printing "?".
const clean = (s: unknown) => String(s ?? '')
  .replace(/[\u2012-\u2015\u2212]/g, '-').replace(/[\u2018\u2019\u201B]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u2192/g, '->').replace(/\u2190/g, '<-')
  .replace(/\u2026/g, '...').replace(/[\u2022\u25CF]/g, '-').replace(/\u2713/g, 'v').replace(/[^\x20-\x7E -ÿ£€]/g, '?')
const label = (k: string) => k.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
const dash = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? '-' : String(v))
const STATUS: Record<string, string> = { draft: 'Draft', issued: 'Issued', signed: 'Signed', submitted: 'Signed · awaiting approval', approved: 'Approved', rejected: 'Returned', void: 'Void' }
const CONDITION: Record<string, string> = { good: 'Good', minor_damage: 'Minor damage', major_damage: 'Major damage', wet: 'Wet', other: 'Other' }
const OUTCOME: Record<string, string> = { delivered: 'Delivered in full', partial: 'Partially delivered', failed: 'Could not deliver' }

function volumeM3(c: Json): number | null {
  const { length_cm: l, width_cm: w, height_cm: h } = c
  if (![l, w, h].every((n) => Number(n) > 0)) return null
  return (Number(c.quantity ?? 1) * Number(l) * Number(w) * Number(h)) / 1_000_000
}

export async function renderOperationalDocument(pdf: PDFDocument, content: Json, meta: Meta, sigs: Sig[]) {
  const font = await pdf.embedFont(StandardFonts.Helvetica); const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const logo = await pdf.embedPng(Uint8Array.from(atob(LOGO_PNG_BASE64), (c) => c.charCodeAt(0)))
  const co = (content.company ?? {}) as Record<string, string>
  const loc = meta.locale ?? 'en-GB'; const tz = meta.timeZone ?? 'UTC'
  const date = (s: unknown) => { if (!s) return '-'; const d = new Date(String(s)); return isNaN(+d) ? String(s) : d.toLocaleDateString(loc, { day: '2-digit', month: 'short', year: 'numeric', timeZone: tz }) }
  const time = (s: unknown) => { if (!s) return '-'; const d = new Date(String(s)); return isNaN(+d) ? '-' : d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz }) }
  const num = (n: unknown, dp = 0) => Number(n ?? 0).toLocaleString(loc, { minimumFractionDigits: dp, maximumFractionDigits: dp })
  const kg = (n: unknown) => (n === null || n === undefined ? '-' : `${num(n, Number(n) % 1 ? 1 : 0)} kg`)

  let page!: PDFPage; let y = 0
  const wrap = (t: string, size: number, width: number, f: PDFFont) => {
    const out: string[] = []
    for (const para of String(t ?? '').split('\n').map(clean)) { let line = ''; for (const w0 of para.split(/\s+/)) { let w = w0; while (f.widthOfTextAtSize(w, size) > width && w.length > 1) { let n = w.length - 1; while (n > 1 && f.widthOfTextAtSize(w.slice(0, n), size) > width) n--; if (line) { out.push(line); line = '' } out.push(w.slice(0, n)); w = w.slice(n) } const x = line ? `${line} ${w}` : w; if (f.widthOfTextAtSize(x, size) > width && line) { out.push(line); line = w } else line = x } out.push(line) }
    return out
  }
  const text = (t: string, x: number, yy: number, size = 9, f = font, color = INK) => page.drawText(clean(t), { x, y: yy, size, font: f, color })
  const right = (t: string, xr: number, yy: number, size = 9, f = font, color = INK) => page.drawText(clean(t), { x: xr - f.widthOfTextAtSize(clean(t), size), y: yy, size, font: f, color })
  const center = (t: string, xc: number, yy: number, size = 9, f = font, color = INK) => page.drawText(clean(t), { x: xc - f.widthOfTextAtSize(clean(t), size) / 2, y: yy, size, font: f, color })
  const para = (t: string, x: number, yy: number, width: number, size = 8.5, f = font, color = GREY, lead = 1.45) => { let c = yy; for (const l of wrap(t, size, width, f)) { text(l, x, c, size, f, color); c -= size * lead } return c }

  const footer = () => {
    page.drawRectangle({ x: 0, y: 0, width: W, height: FOOT - 26, color: NAVY })
    page.drawRectangle({ x: 0, y: FOOT - 26, width: W, height: 3, color: ORANGE })
    text(co.name ?? 'ARCLUME Freight', M, 34, 10.5, bold, WHITE)
    text([co.address, co.phone, co.email].filter(Boolean).join('   ·   ').slice(0, 120), M, 20, 7.5, font, rgb(0.8, 0.85, 0.92))
    text(`${meta.reference} · version ${meta.version} · content hash ${String(meta.hash).slice(0, 16)}...`, M, FOOT - 14, 6.5, font, GREY)
  }
  const newPage = () => { page = pdf.addPage([W, H]); footer(); y = H - M; return page }
  const ensure = (h: number) => { if (y - h < FOOT + 16) newPage() }

  // ---- header: logo + address left, title + info panel right ------------------------------------------------------------
  const header = (title: string, subtitle: string, rows: [string, string][]) => {
    newPage()
    const lw = 150; const lh = lw / LOGO_ASPECT
    page.drawImage(logo, { x: M, y: H - M - lh + 6, width: lw, height: lh })
    let cy = H - M - lh - 8
    for (const l of [co.address, co.phone, co.email].filter(Boolean)) cy = para(String(l), M, cy, 230, 8.5, font, GREY, 1.5)
    right(title, W - M, H - 70, 28, bold, NAVY)
    right(subtitle, W - M, H - 86, 7, font, GREY)
    page.drawRectangle({ x: W - M - 90, y: H - 94, width: 90, height: 2, color: ORANGE })
    const bw = 235; const rh = 14; const bh = rows.length * rh + 16; const bx = W - M - bw; const by = H - 104 - bh
    page.drawRectangle({ x: bx, y: by, width: bw, height: bh, color: PANEL })
    rows.forEach(([k, v], i) => { const yy = by + bh - 18 - i * rh; text(k, bx + 12, yy, 8.5, bold, NAVY); text(dash(v), bx + 100, yy, 8.5, font, INK) })
    y = Math.min(cy, by) - 20
  }

  // ---- cards: n equal columns with the navy/orange marker used on the invoice ----------------------------------------------
  const cards = (items: { title: string; lines: string[] }[]) => {
    const gap = 14; const cw = (CW - gap * (items.length - 1)) / items.length
    const prepared = items.map((it) => ({ ...it, wrapped: it.lines.filter((l) => l && l.trim()).flatMap((l) => wrap(l, 8.5, cw - 28, font).slice(0, 2)) }))
    const h = Math.max(...prepared.map((p) => 42 + Math.max(1, p.wrapped.length) * 11.5)) + 6
    ensure(h + 10)
    prepared.forEach((p, i) => {
      const x = M + i * (cw + gap)
      page.drawRectangle({ x, y: y - h, width: cw, height: h, color: PANEL })
      page.drawCircle({ x: x + 22, y: y - 20, size: 8, color: NAVY }); page.drawCircle({ x: x + 22, y: y - 20, size: 3, color: ORANGE })
      text(p.title, x + 38, y - 24, 10.5, bold, NAVY)
      let c = y - 42; for (const l of p.wrapped) { text(l, x + 16, c, 8.5, font, INK); c -= 11.5 }
      if (!p.wrapped.length) text('-', x + 16, c, 8.5, font, GREY)
    })
    y -= h + 16
  }

  // ---- table: navy header, striped rows, wrapped cells ----------------------------------------------------------------------
  type Col = { h: string; w: number; a?: 'l' | 'r' | 'c' }
  const table = (cols: Col[], rows: string[][], totals?: string[]) => {
    const total = cols.reduce((s, c) => s + c.w, 0); const widths = cols.map((c) => (c.w / total) * CW)
    const xs: number[] = []; widths.reduce((acc, w) => { xs.push(acc); return acc + w }, M)
    const head = () => {
      page.drawRectangle({ x: M, y: y - 24, width: CW, height: 24, color: NAVY })
      cols.forEach((c, i) => { const f = bold; const hh = clean(c.h); const x = xs[i]; const w = widths[i]
        if (c.a === 'r') right(hh, x + w - 8, y - 16, 7, f, WHITE); else if (c.a === 'c') center(hh, x + w / 2, y - 16, 7, f, WHITE); else text(hh, x + 8, y - 16, 7, f, WHITE) })
      y -= 24
    }
    ensure(24 + 28); head()
    rows.forEach((r, ri) => {
      const cells = r.map((c, i) => wrap(c, 8.5, widths[i] - 16, font).slice(0, 4))
      const rh = Math.max(24, Math.max(...cells.map((c) => c.length)) * 11 + 12)
      if (y - rh < FOOT + 20) { newPage(); head() }
      if (ri % 2 === 1) page.drawRectangle({ x: M, y: y - rh, width: CW, height: rh, color: PANEL })
      cells.forEach((lines, i) => lines.forEach((l, k) => {
        const yy = y - 15 - k * 11; const x = xs[i]; const w = widths[i]
        if (cols[i].a === 'r') right(l, x + w - 8, yy, 8.5); else if (cols[i].a === 'c') center(l, x + w / 2, yy, 8.5); else text(l, x + 8, yy, 8.5)
      }))
      y -= rh
    })
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: LINE })
    if (totals) {
      ensure(30)
      page.drawRectangle({ x: M, y: y - 26, width: CW, height: 26, color: PANEL })
      totals.forEach((t, i) => { if (!t) return; const x = xs[i]; const w = widths[i]; if (cols[i].a === 'r') right(t, x + w - 8, y - 17, 8.5, bold, NAVY); else if (cols[i].a === 'c') center(t, x + w / 2, y - 17, 8.5, bold, NAVY); else text(t, x + 8, y - 17, 8.5, bold, NAVY) })
      y -= 26
    }
    y -= 16
  }

  // ---- note box: heading, orange tick, wrapped text -------------------------------------------------------------------------
  const box = (title: string, body: string[], opts: { color?: ReturnType<typeof rgb> } = {}) => {
    const lines = body.filter((b) => b !== undefined && b !== null).flatMap((b) => wrap(b, 8.5, CW - 28, font))
    const h = 34 + Math.max(1, lines.length) * 11.5
    ensure(h + 10)
    page.drawRectangle({ x: M, y: y - h, width: CW, height: h, color: PANEL })
    page.drawRectangle({ x: M, y: y - h, width: 3, height: h, color: ORANGE })
    text(title, M + 14, y - 20, 10, bold, NAVY)
    let c = y - 36; for (const l of lines.length ? lines : ['-']) { text(l, M + 14, c, 8.5, font, opts.color ?? INK); c -= 11.5 }
    y -= h + 14
  }

  // ---- signature boxes: image or blank signing lines ------------------------------------------------------------------------
  type SigBox = { title: string; name?: string | null; detail?: string | null; sig?: Sig | null; stamp?: boolean; blank?: ('Name' | 'Signature' | 'Date')[]; note?: string | null }
  const sigBoxes = (items: SigBox[]) => {
    const gap = 12; const bw = (CW - gap * (items.length - 1)) / items.length; const bh = 118
    ensure(bh + 16)
    items.forEach((it, i) => {
      const x = M + i * (bw + gap)
      page.drawRectangle({ x, y: y - bh, width: bw, height: bh, borderColor: LINE, borderWidth: 1, color: WHITE })
      page.drawRectangle({ x, y: y - 24, width: bw, height: 24, color: NAVY })
      text(it.title.toUpperCase(), x + 10, y - 16, 7.5, bold, WHITE)
      if (it.stamp) {
        page.drawRectangle({ x: x + 12, y: y - bh + 12, width: bw - 24, height: bh - 48, borderColor: LINE, borderWidth: 1, borderDashArray: [4, 3] })
        center('Company stamp (if used)', x + bw / 2, y - bh / 2 - 8, 8, font, GREY); return
      }
      let c = y - 40
      if (it.name) { for (const l of wrap(it.name, 9.5, bw - 20, bold).slice(0, 2)) { text(l, x + 10, c, 9.5, bold, INK); c -= 12 } }
      if (it.detail) { text(it.detail, x + 10, c, 7.5, font, GREY); c -= 11 }
      if (it.note) { for (const l of wrap(it.note, 7.5, bw - 20, font).slice(0, 2)) { text(l, x + 10, c, 7.5, font, GREY); c -= 10 } }
      if (it.sig?.img) {
        const sc = Math.min((bw - 24) / it.sig.img.width, 44 / it.sig.img.height)
        page.drawImage(it.sig.img, { x: x + 10, y: y - bh + 28, width: it.sig.img.width * sc, height: it.sig.img.height * sc })
        page.drawLine({ start: { x: x + 10, y: y - bh + 24 }, end: { x: x + bw - 10, y: y - bh + 24 }, thickness: 0.6, color: LINE })
        text(`${it.sig.signer_name} · ${date(it.sig.signed_at)} ${time(it.sig.signed_at)}`, x + 10, y - bh + 12, 7, font, GREY)
      } else if (it.sig) {
        text('Confirmed with one-time delivery code', x + 10, y - bh + 40, 8, font, GREEN)
        text(`${it.sig.signer_name} · ${date(it.sig.signed_at)} ${time(it.sig.signed_at)}`, x + 10, y - bh + 12, 7, font, GREY)
      } else {
        const blank = it.blank ?? ['Signature', 'Date']
        blank.forEach((b, k) => { const ly = y - bh + 14 + (blank.length - 1 - k) * 24; text(`${b}:`, x + 10, ly, 8, font, GREY); page.drawLine({ start: { x: x + 54, y: ly - 2 }, end: { x: x + bw - 10, y: ly - 2 }, thickness: 0.6, color: GREY }) })
      }
    })
    y -= bh + 16
  }

  const sigOf = (role: string) => sigs.find((s) => s.signer_role === role) ?? null
  const status = STATUS[meta.status] ?? label(meta.status)
  const shipmentsOf = (): Json[] => (content.shipments ?? (content.shipment ? [content.shipment] : [])) as Json[]

  // ---- shared building blocks ---------------------------------------------------------------------------------------------------
  const consignCards = (s: Json) => cards([
    { title: 'Consignor / Shipper', lines: [s.customer, s.origin, s.origin_address] },
    { title: 'Consignee / Deliver to', lines: [[s.consignee_name, s.consignee_phone].filter(Boolean).join(' · '), s.destination, s.destination_address] },
  ])
  const consignmentTable = (ships: Json[]) => table(
    [{ h: 'SHIPMENT', w: 13 }, { h: 'CONSIGNOR', w: 20 }, { h: 'FROM', w: 17 }, { h: 'TO', w: 17 }, { h: 'CONSIGNEE', w: 20 }],
    ships.map((s) => [s.reference, s.customer, s.origin, s.destination, [s.consignee_name, s.consignee_phone].filter(Boolean).join(' · ')]))
  const transportCard = () => {
    const d = content.driver ?? {}; const v = content.vehicle ?? {}; const r = content.route
    cards([{ title: 'Carrier / Transport', lines: [
      `Vehicle: ${[v.registration, [v.make, v.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || '-'}${v.max_payload_kg ? ` · payload ${kg(v.max_payload_kg)}` : ''}`,
      `Driver: ${[d.name, d.phone].filter(Boolean).join(' · ') || '-'}${d.licence_number ? ` · licence ${d.licence_number}${d.licence_category ? ` (${d.licence_category})` : ''}` : ''}`,
      r ? `Route: ${[r.name, [r.origin, r.destination].filter(Boolean).join(' → ')].filter(Boolean).join(' — ')}${r.distance_km ? ` · ${num(r.distance_km, 0)} km` : ''}` : '',
    ] }])
  }
  const flatCargo = (ships: Json[]) => ships.flatMap((s) => (s.cargo ?? []).map((c: Json) => ({ ...c, _ship: s.reference, _consignee: s.consignee_name, _seal: (s.containers ?? []).find((k: Json) => k.container_no && k.container_no === c.container_no)?.seal_no })))
  const totalsOf = (items: Json[]) => {
    const vols = items.map(volumeM3); const known = vols.every((v) => v !== null)
    return { pkgs: items.reduce((s, c) => s + Number(c.quantity ?? 0), 0), weight: items.reduce((s, c) => s + Number(c.weight_kg ?? 0), 0), volume: items.length && known ? vols.reduce((s: number, v) => s + (v ?? 0), 0) : null }
  }
  const vol = (c: Json) => { const v = volumeM3(c); return v === null ? '-' : `${num(v, 2)} m3` }
  const instructionsOf = (ships: Json[]) => [
    content.assignment?.instructions ? `Delivery instructions: ${content.assignment.instructions}` : '',
    ...ships.flatMap((s) => [s.special_handling ? `${s.reference}: ${s.special_handling}` : '', ...(s.cargo ?? []).filter((c: Json) => c.handling).map((c: Json) => `${s.reference} — ${c.description}: ${c.handling}`)]),
  ].filter(Boolean)
  const containersOf = (ships: Json[]) => ships.flatMap((s) => (s.containers ?? []).map((k: Json) => `${k.container_no}${k.type ? ` (${k.type})` : ''}${k.seal_no ? ` — seal ${k.seal_no}` : ' — no seal recorded'}`))
  const checksLines = (rc: Json, cargo: Json[]) => {
    if (!rc) return []
    const names = new Map(cargo.map((c) => [c.id, c.description]))
    return [
      `Inspected the shipment (packages, labels, seals): ${rc.inspected ? 'Yes' : 'No'}`, `Confirmed the condition recorded: ${rc.condition_checked ? 'Yes' : 'No'}`,
      `Goods match what was ordered: ${rc.goods_match ? 'Yes' : 'No'}`,
      ...((rc.items ?? []) as Json[]).map((i) => `   ${i.ok ? '[X]' : '[  ]'} ${names.get(i.id) ?? 'Item'}`),
    ]
  }

  // =====================================================================================================================================
  const kind = meta.docType
  if (kind === 'dispatch_note') {
    const ships = shipmentsOf(); const a = content.assignment ?? {}
    header('DISPATCH NOTE', 'LOAD RELEASE & DRIVER ACKNOWLEDGEMENT', [['Document No', meta.reference], ['Date', date(meta.issuedAt ?? content.generated_at)], ['Dispatch time', `${date(a.scheduled_start)} ${time(a.scheduled_start)}`], ['Run', a.reference ?? '-'], ['Status', status]])
    if (ships.length === 1) consignCards(ships[0]); else consignmentTable(ships)
    transportCard()
    const items = flatCargo(ships); const multi = ships.length > 1
    table(
      [{ h: 'ITEM', w: 6, a: 'c' }, ...(multi ? [{ h: 'SHIPMENT', w: 13 }] : []), { h: 'DESCRIPTION OF GOODS', w: multi ? 26 : 38 }, { h: 'PACKAGING', w: 14 }, { h: 'QTY', w: 7, a: 'r' }, { h: 'WEIGHT', w: 11, a: 'r' }, { h: 'VOLUME', w: 11, a: 'r' }, { h: 'HAZMAT', w: 9, a: 'c' }],
      items.map((c, i) => [String(i + 1).padStart(2, '0'), ...(multi ? [c._ship] : []), c.description, dash(c.package_type ? label(c.package_type) : ''), num(c.quantity), kg(c.weight_kg), vol(c), c.hazardous ? 'YES' : 'No']),
      (() => { const t = totalsOf(items); return ['', ...(multi ? [''] : []), `TOTALS: ${num(t.pkgs)} packages`, '', '', kg(t.weight), t.volume === null ? '-' : `${num(t.volume, 2)} m3`, ''] })())
    const ins = instructionsOf(ships); box('Special instructions', ins.length ? ins : ['None recorded.'])
    const ctn = containersOf(ships); if (ctn.length) box('Containers & seals', ctn)
    sigBoxes([
      meta.approvedBy ? { title: 'Dispatched by (dispatch)', name: meta.approvedBy, detail: `Approved ${date(meta.approvedAt)} ${time(meta.approvedAt)}`, note: 'Approved electronically in the dispatch system.', blank: [] } : { title: 'Dispatched by (dispatch)', blank: ['Name', 'Signature', 'Date'], note: meta.issuedBy ? `Issued by ${meta.issuedBy}` : null },
      sigOf('driver') ? { title: 'Driver / carrier acknowledgement', sig: sigOf('driver'), name: sigOf('driver')!.signer_name } : { title: 'Driver / carrier acknowledgement', name: content.driver?.name, blank: ['Signature', 'Date'] },
    ])
  } else if (kind === 'delivery_note') {
    const s = content.shipment ?? {}; const dv = content.delivery
    header('DELIVERY NOTE', 'GOODS DELIVERED · RECIPIENT SIGN-OFF', [['Delivery Note No', meta.reference], ['Date', date(dv?.arrival_at ?? meta.issuedAt ?? content.generated_at)], ['Shipment', s.reference ?? '-'], ['Delivery time', dv?.arrival_at ? time(dv.arrival_at) : '-'], ['Status', status]])
    consignCards(s)
    const lines = new Map(((dv?.lines ?? []) as Json[]).map((l) => [l.cargo_id, l]))
    const cargo = (s.cargo ?? []) as Json[]
    // No per-line figures but the whole delivery was accepted in full: every line was delivered as ordered. Otherwise unknown, so left blank.
    const fullDelivery = !!dv && dv.outcome === 'delivered' && Number(dv.rejected_quantity ?? 0) === 0 && Number(dv.missing_quantity ?? 0) === 0
    table(
      [{ h: 'ITEM', w: 6, a: 'c' }, { h: 'DESCRIPTION', w: 36 }, { h: 'PACKAGING', w: 16 }, { h: 'ORDERED', w: 10, a: 'r' }, { h: 'DELIVERED', w: 11, a: 'r' }, { h: 'REJECTED', w: 11, a: 'r' }, { h: 'COMPLETE', w: 10, a: 'c' }],
      cargo.map((c, i) => { const l = lines.get(c.id) as Json | undefined; const del = l ? Number(l.delivered_quantity ?? 0) : fullDelivery ? Number(c.quantity) : null
        return [String(i + 1).padStart(2, '0'), c.description, dash(c.package_type ? label(c.package_type) : ''), num(c.quantity), del === null ? '-' : num(del), l ? num(l.rejected_quantity ?? 0) : fullDelivery ? '0' : '-', del === null ? '-' : del >= Number(c.quantity) ? 'Yes' : 'No'] }),
      ['', `TOTALS: ${num(cargo.reduce((n, c) => n + Number(c.quantity ?? 0), 0))} packages`, '', '', dv ? num(dv.delivered_quantity) : '-', dv ? num(dv.rejected_quantity) : '-', ''])
    if (dv) {
      box('Delivery details', [`Outcome: ${OUTCOME[dv.outcome] ?? dash(dv.outcome)}`, `Delivered / rejected / missing: ${num(dv.delivered_quantity)} / ${num(dv.rejected_quantity)} / ${num(dv.missing_quantity)}`, `Condition on delivery: ${CONDITION[dv.cargo_condition] ?? dash(dv.cargo_condition)}`,
        `Received by: ${[dv.recipient_name, dv.recipient_phone].filter(Boolean).join(' · ') || '-'}  (${dv.recipient_verified_by === 'code' ? 'confirmed with one-time code' : dv.recipient_verified_by === 'signature' ? 'signed' : 'not yet confirmed'})`])
      const cl = checksLines(dv.recipient_checks, cargo); if (cl.length) box('Recipient inspection before signing', cl)
      if (dv.remarks) box('Remarks / exceptions', [String(dv.remarks)])
    } else box('Delivery details', ['The driver records the delivery, the condition of the goods and the recipient’s inspection on arrival. They will appear here.'])
    const rs = sigOf('recipient')
    sigBoxes([
      sigOf('driver') ? { title: 'Delivered by (driver / carrier)', sig: sigOf('driver'), name: sigOf('driver')!.signer_name } : { title: 'Delivered by (driver / carrier)', blank: ['Name', 'Signature', 'Date'] },
      rs ? { title: 'Received in good order by consignee', sig: rs, name: rs.signer_name, note: dv?.recipient_checks?.goods_match === false ? 'Receiver reported goods that do not match the order.' : null } : { title: 'Received by consignee', name: dv?.recipient_name, blank: ['Signature', 'Date'] },
    ])
  } else if (kind === 'cargo_manifest') {
    const ships = shipmentsOf(); const a = content.assignment ?? {}; const r = content.route; const v = content.vehicle ?? {}
    header('CARGO MANIFEST', 'LOAD LIST · DRIVER CONFIRMATION', [['Manifest No', meta.reference], ['Date', date(meta.issuedAt ?? content.generated_at)], ['Run', a.reference ?? '-'], ['Loading', r?.origin ?? ships[0]?.origin ?? '-'], ['Discharge', r?.destination ?? ships[ships.length - 1]?.destination ?? '-'], ['Status', status]])
    cards([
      { title: 'Carrier / Operator', lines: [co.name ?? '', co.address ?? '', [co.phone, co.email].filter(Boolean).join(' · ')] },
      { title: 'Vehicle', lines: [[v.registration, v.fleet_id].filter(Boolean).join(' · '), [v.make, v.model, v.type ? label(v.type) : ''].filter(Boolean).join(' '), v.max_payload_kg ? `Max payload ${kg(v.max_payload_kg)}` : '', content.driver?.name ? `Driver: ${content.driver.name}` : ''] },
    ])
    const items = flatCargo(ships); const t = totalsOf(items)
    table(
      [{ h: 'LINE', w: 5, a: 'c' }, { h: 'SHIPMENT', w: 15 }, { h: 'CONSIGNEE', w: 15 }, { h: 'DESCRIPTION OF GOODS', w: 22 }, { h: 'PKGS', w: 6, a: 'r' }, { h: 'WEIGHT', w: 11, a: 'r' }, { h: 'VOLUME', w: 10, a: 'r' }, { h: 'CONTAINER', w: 16 }],
      items.map((c, i) => [String(i + 1).padStart(2, '0'), c._ship, dash(c._consignee), c.description, num(c.quantity), kg(c.weight_kg), vol(c), [c.container_no, c._seal].filter(Boolean).join(' / ') || '-']),
      ['', `${ships.length} consignment${ships.length === 1 ? '' : 's'}`, '', 'TOTALS', num(t.pkgs), kg(t.weight), t.volume === null ? '-' : `${num(t.volume, 2)} m3`, ''])
    const haz = items.filter((c) => c.hazardous)
    box('Hazardous cargo', haz.length ? [`DANGEROUS GOODS ON BOARD: ${haz.map((c) => `${c._ship} — ${c.description}`).join('; ')}`] : ['No cargo on this manifest is flagged as hazardous.'], { color: haz.length ? RED : INK })
    box('Declaration', ['I confirm that the cargo listed above has been checked against this manifest, loaded on the vehicle named above, and that the quantities, packaging and seals match the list. Any difference has been reported to dispatch before departure.'])
    sigBoxes([
      { title: 'Prepared by (dispatch)', name: meta.issuedBy, detail: meta.issuedAt ? `Issued ${date(meta.issuedAt)} ${time(meta.issuedAt)}` : null, blank: meta.issuedBy ? [] : ['Name', 'Signature', 'Date'] },
      sigOf('driver') ? { title: 'Driver / carrier acknowledgement', sig: sigOf('driver'), name: sigOf('driver')!.signer_name } : { title: 'Driver / carrier acknowledgement', name: content.driver?.name, blank: ['Signature', 'Date'] },
    ])
  } else if (kind === 'proof_of_delivery') {
    const s = content.shipment ?? {}; const dv = content.delivery ?? {}; const cargo = (s.cargo ?? []) as Json[]
    const full = dv.outcome === 'delivered' && Number(dv.rejected_quantity ?? 0) === 0 && Number(dv.missing_quantity ?? 0) === 0
    header('PROOF OF DELIVERY', 'DELIVERY RECEIPT & ACKNOWLEDGEMENT', [['POD Reference', meta.reference], ['Date of delivery', date(dv.arrival_at ?? content.generated_at)], ['Delivery time', time(dv.arrival_at)], ['Delivery note', content.source_document ?? '-'], ['Shipment', s.reference ?? '-'], ['Status', status]])
    consignCards(s)
    const lines = new Map(((dv.lines ?? []) as Json[]).map((l) => [l.cargo_id, l]))
    const statusLine = full ? 'COMPLETE - RECEIVED IN FULL' : (OUTCOME[dv.outcome] ?? 'See exceptions').toUpperCase()
    table(
      [{ h: 'ITEM', w: 6, a: 'c' }, { h: 'DESCRIPTION', w: 33 }, { h: 'PACKAGING', w: 15 }, { h: 'QTY DISPATCHED', w: 12, a: 'r' }, { h: 'QTY RECEIVED', w: 12, a: 'r' }, { h: 'CONDITION / REMARKS', w: 22 }],
      cargo.map((c, i) => { const l = lines.get(c.id) as Json | undefined; const rec = l ? Number(l.delivered_quantity ?? 0) : full ? Number(c.quantity) : null; const rej = l ? Number(l.rejected_quantity ?? 0) : 0
        return [String(i + 1).padStart(2, '0'), c.description, dash(c.package_type ? label(c.package_type) : ''), num(c.quantity), rec === null ? '-' : num(rec), rej > 0 ? `${num(rej)} rejected` : (CONDITION[dv.cargo_condition] ?? '-')] }),
      ['', `TOTALS: ${num(cargo.reduce((n, c) => n + Number(c.quantity ?? 0), 0))} packages`, '', '', num(dv.delivered_quantity), ''])
    const cond = dv.cargo_condition
    box('Receiving notes / exceptions', [
      `${cond === 'good' && Number(dv.rejected_quantity ?? 0) === 0 ? '[X]' : '[  ]'} Received in good condition with no visible damage`,
      `${cond && cond !== 'good' || Number(dv.rejected_quantity ?? 0) > 0 ? '[X]' : '[  ]'} Damages noted${cond && cond !== 'good' ? ` (${CONDITION[cond] ?? cond})` : ''}`,
      `${Number(dv.missing_quantity ?? 0) > 0 ? '[X]' : '[  ]'} Shortages noted${Number(dv.missing_quantity ?? 0) > 0 ? ` (${num(dv.missing_quantity)} missing)` : ''}`,
      ...(dv.remarks ? ['', `Remarks: ${dv.remarks}`] : []),
    ])
    const cl = checksLines(dv.recipient_checks, cargo)
    box('Delivery confirmation', [`Status: ${statusLine}`, dv.recipient_checks?.inspected ? `Goods inspected by the recipient and verified against delivery note ${content.source_document ?? ''}.` : `Delivery confirmed against delivery note ${content.source_document ?? ''}.`, ...cl])
    const rs = sigOf('recipient')
    sigBoxes([
      sigOf('driver') ? { title: 'Delivered by (driver / carrier)', sig: sigOf('driver'), name: sigOf('driver')!.signer_name } : { title: 'Delivered by (driver / carrier)', blank: ['Name', 'Signature', 'Date'] },
      rs ? { title: 'Received & accepted by', sig: rs, name: rs.signer_name } : { title: 'Received & accepted by', name: dv.recipient_name, blank: ['Signature', 'Date'] },
      { title: 'Official receiver’s stamp', stamp: true },
    ])
  } else {
    // Any other document type: the same look, with the stored content laid out as labelled sections.
    header(clean(meta.title || label(meta.docType)).toUpperCase().slice(0, 22), clean(label(meta.docType)).toUpperCase(), [['Reference', meta.reference], ['Date', date(meta.issuedAt ?? content.generated_at)], ['Version', String(meta.version)], ['Status', status]])
    const walk = (v: Json, indent = 0): string[] => {
      if (Array.isArray(v)) return v.flatMap((it, i) => (it && typeof it === 'object' ? [`${' '.repeat(indent)}${i + 1}.`, ...walk(it, indent + 3)] : [`${' '.repeat(indent)}• ${dash(it)}`]))
      if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, val]) => (val && typeof val === 'object' ? [`${' '.repeat(indent)}${label(k)}`, ...walk(val, indent + 3)] : [`${' '.repeat(indent)}${label(k)}: ${typeof val === 'boolean' ? (val ? 'Yes' : 'No') : dash(val)}`]))
      return []
    }
    const { company: _c, ...rest } = content
    const body = walk(rest); for (let i = 0; i < body.length; i += 40) box(i === 0 ? 'Details' : 'Details (continued)', body.slice(i, i + 40))
    sigBoxes(sigs.length ? sigs.slice(0, 3).map((s) => ({ title: `${label(s.signer_role)} signature`, sig: s, name: s.signer_name })) : [{ title: 'Signature', blank: ['Name', 'Signature', 'Date'] }])
  }

  // page numbers
  const pages = pdf.getPages(); pages.forEach((p, i) => p.drawText(`Page ${i + 1} of ${pages.length}`, { x: W - M - 50, y: FOOT - 14, size: 6.5, font, color: GREY }))
}
