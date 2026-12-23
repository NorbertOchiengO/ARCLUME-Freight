/** Can the driver sign this document right now? Mirrors the database rules; the database is what actually enforces them. */
export function signGate(d, run) {
  if (!d.requires_driver_signature) return { can: false, hint: null }
  if (d.status !== 'issued') return { can: false, hint: null }
  if (d.doc_type === 'dispatch_note' && run && run.driver_response !== 'accepted') return { can: false, hint: 'Accept the run first, then you can sign this.' }
  if (d.doc_type === 'delivery_note') {
    const delivered = run?.shipments?.find((x) => x.id === d.shipment_id)?.delivery?.submitted_at
    if (!delivered) return { can: false, hint: 'You sign this after you deliver. Record the delivery on the Journey screen when you arrive, then come back here to sign.' }
  }
  return { can: true, hint: null }
}
