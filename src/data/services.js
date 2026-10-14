// Service definitions. `icon` is a key into components/ui/icons.js.
// `formValue` must match an entry in `serviceOptions` so the contextual
// "Enquire" links can pre-select the service in the quote form.
export const services = [
  {
    id: 'freight',
    icon: 'truck',
    title: 'Freight Transportation',
    description:
      'Road freight and cargo movement for business shipments and distribution schedules. Suited to regular runs, replenishment and one-off consignments.',
    formValue: 'Freight Transportation',
    enquiryLabel: 'Enquire about freight',
  },
  {
    id: 'last-mile',
    icon: 'package',
    title: 'Last-Mile Delivery',
    description:
      'Delivery coordination for retailers and e-commerce operations. The focus is a dependable delivery experience for your customers.',
    formValue: 'Last-Mile Delivery',
    enquiryLabel: 'Enquire about delivery',
  },
  {
    id: 'warehousing',
    icon: 'warehouse',
    title: 'Warehousing and Distribution',
    description:
      'Storage, inventory handling and distribution coordination shaped around how your business operates. Arranged with our team per enquiry.',
    formValue: 'Warehousing and Distribution',
    enquiryLabel: 'Enquire about warehousing',
  },
  {
    id: 'cargo-support',
    icon: 'boxes',
    title: 'Cargo and Supply Chain Support',
    description:
      'Practical support with shipment coordination and movement planning, covering the details between dispatch and delivery.',
    formValue: 'Cargo Coordination',
    enquiryLabel: 'Enquire about cargo support',
  },
]

// Options for the quote form's service selector (order as per brief).
export const serviceOptions = [
  'Freight Transportation',
  'Last-Mile Delivery',
  'Warehousing and Distribution',
  'Cargo Coordination',
  'Other',
]

// Trust & capability strip — services, not achievements.
export const capabilities = [
  { icon: 'truck', label: 'Freight Transportation' },
  { icon: 'clipboard', label: 'Cargo Coordination' },
  { icon: 'warehouse', label: 'Warehousing' },
  { icon: 'package', label: 'Last-Mile Delivery' },
]
