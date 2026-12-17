// FICTIONAL DEMO RECORDS — not real shipments, not connected to any carrier.
// Used only by the tracking demonstration. `state` is one of:
//   'done' | 'current' | 'pending'
export const demoShipments = [
  {
    reference: 'ARF-2048',
    origin: 'Manchester, UK',
    destination: 'Birmingham, UK',
    status: 'In transit',
    updated: '14 Oct 2026, 09:42',
    milestones: [
      { label: 'Shipment received', detail: 'Collected from origin depot', time: '14 Oct 2026, 06:30', state: 'done' },
      { label: 'In transit', detail: 'On the road to destination', time: '14 Oct 2026, 09:42', state: 'current' },
      { label: 'Delivery completed', detail: 'Estimated delivery', time: '15 Oct 2026', state: 'pending' },
    ],
  },
  {
    reference: 'ARF-7312',
    origin: 'Leeds, UK',
    destination: 'Bristol, UK',
    status: 'Shipment received',
    updated: '13 Oct 2026, 16:18',
    milestones: [
      { label: 'Shipment received', detail: 'Checked in at origin depot', time: '13 Oct 2026, 16:18', state: 'current' },
      { label: 'In transit', detail: 'Awaiting dispatch', time: 'Not yet started', state: 'pending' },
      { label: 'Delivery completed', detail: 'Estimated delivery', time: '16 Oct 2026', state: 'pending' },
    ],
  },
  {
    reference: 'ARF-5190',
    origin: 'Glasgow, UK',
    destination: 'Newcastle, UK',
    status: 'Delivery completed',
    updated: '12 Oct 2026, 14:05',
    milestones: [
      { label: 'Shipment received', detail: 'Collected from origin depot', time: '11 Oct 2026, 08:10', state: 'done' },
      { label: 'In transit', detail: 'Route completed', time: '11 Oct 2026, 11:45', state: 'done' },
      { label: 'Delivery completed', detail: 'Delivered to destination', time: '12 Oct 2026, 14:05', state: 'current' },
    ],
  },
]

export const demoReferences = demoShipments.map((s) => s.reference)
