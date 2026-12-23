// One place that defines how every status looks. tone -> Tailwind classes in StatusBadge.
export const SHIPMENT_STATUS = {
  pending: { label: 'Pending', tone: 'slate' },
  assigned: { label: 'Assigned', tone: 'blue' },
  ready_for_dispatch: { label: 'Ready for dispatch', tone: 'indigo' },
  dispatched: { label: 'Dispatched', tone: 'indigo' },
  in_transit: { label: 'In transit', tone: 'orange' },
  arrived: { label: 'Arrived', tone: 'teal' },
  delivered: { label: 'Delivered', tone: 'green' },
  completed: { label: 'Completed', tone: 'green' },
  delayed: { label: 'Delayed', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'slate' },
  failed_delivery: { label: 'Failed delivery', tone: 'red' },
  partially_delivered: { label: 'Partially delivered', tone: 'amber' },
  on_hold: { label: 'On hold', tone: 'amber' },
}
export const SHIPMENT_STATUS_ORDER = ['pending', 'assigned', 'ready_for_dispatch', 'dispatched', 'in_transit', 'arrived', 'delivered', 'completed']
export const ACTIVE_SHIPMENT_STATUSES = ['assigned', 'ready_for_dispatch', 'dispatched', 'in_transit', 'arrived', 'delayed']

export const DOC_STATUS = {
  draft: { label: 'Draft', tone: 'slate' },
  issued: { label: 'Awaiting signature', tone: 'blue' },
  signed: { label: 'Signed', tone: 'indigo' },
  submitted: { label: 'Submitted for review', tone: 'amber' },
  approved: { label: 'Approved', tone: 'green' },
  rejected: { label: 'Needs correction', tone: 'red' },
  void: { label: 'Void', tone: 'slate' },
}
/** A document with status 'issued' that nobody has to sign is informational (e.g. the cargo manifest), so don't say "Awaiting signature". */
export const DOC_STATUS_VIEW = { ...DOC_STATUS, issued_info: { label: 'Issued · for information', tone: 'slate' } }
export const docStatusKey = (d) => (d.status === 'issued' && d.requires_driver_signature === false && !d.requires_recipient_signature ? 'issued_info' : d.status)
export const DOC_TYPES = {
  dispatch_note: 'Dispatch note', delivery_note: 'Delivery note', proof_of_delivery: 'Proof of delivery', cargo_manifest: 'Cargo manifest',
  invoice: 'Invoice', quotation: 'Quotation', expense_receipt: 'Expense receipt', incident_report: 'Incident report',
}
export const INVOICE_STATUS = {
  draft: { label: 'Draft', tone: 'slate' }, pending_approval: { label: 'Pending approval', tone: 'amber' }, approved: { label: 'Approved', tone: 'blue' },
  issued: { label: 'Issued', tone: 'indigo' }, partially_paid: { label: 'Part paid', tone: 'orange' }, paid: { label: 'Paid', tone: 'green' }, void: { label: 'Void', tone: 'slate' },
}
export const ASSIGNMENT_STATUS = {
  planned: { label: 'Planned', tone: 'blue' }, confirmed: { label: 'Confirmed', tone: 'indigo' }, active: { label: 'Under way', tone: 'orange' },
  completed: { label: 'Completed', tone: 'green' }, cancelled: { label: 'Cancelled', tone: 'slate' },
}
export const DRIVER_RESPONSE = {
  pending: { label: 'Awaiting driver', tone: 'amber' }, accepted: { label: 'Driver accepted', tone: 'green' }, declined: { label: 'Driver declined', tone: 'red' },
}
export const VEHICLE_STATUS = {
  available: { label: 'Available', tone: 'green' }, in_use: { label: 'In use', tone: 'orange' }, maintenance: { label: 'Maintenance', tone: 'amber' },
  unavailable: { label: 'Unavailable', tone: 'red' },
}
export const EMPLOYMENT_STATUS = {
  active: { label: 'Active', tone: 'green' }, on_leave: { label: 'On leave', tone: 'amber' }, suspended: { label: 'Suspended', tone: 'red' }, terminated: { label: 'Terminated', tone: 'slate' },
}
export const ATTENDANCE_STATUS = {
  present: { label: 'Present', tone: 'green' }, late: { label: 'Late', tone: 'amber' }, absent: { label: 'Absent', tone: 'red' }, approved_leave: { label: 'Approved leave', tone: 'blue' },
}
export const INCIDENT_STATUS = {
  reported: { label: 'Reported', tone: 'red' }, acknowledged: { label: 'Acknowledged', tone: 'amber' }, investigating: { label: 'Investigating', tone: 'blue' }, resolved: { label: 'Resolved', tone: 'green' },
}
export const EXPENSE_STATUS = { submitted: { label: 'Awaiting review', tone: 'amber' }, approved: { label: 'Approved', tone: 'green' }, rejected: { label: 'Rejected', tone: 'red' } }
export const TRIP_STATUS = {
  scheduled: { label: 'Scheduled', tone: 'blue' }, in_progress: { label: 'In progress', tone: 'orange' }, completed: { label: 'Completed', tone: 'green' },
  aborted: { label: 'Aborted', tone: 'red' }, cancelled: { label: 'Cancelled', tone: 'slate' },
}
export const ROLE_LABELS = {
  super_admin: 'Super Admin', operations_manager: 'Operations Manager', dispatcher: 'Dispatcher', finance_officer: 'Finance Officer', driver: 'Driver', customer: 'Customer',
}
export const STAFF_ROLES = ['super_admin', 'operations_manager', 'dispatcher', 'finance_officer']
export const DELAY_CAUSES = [
  ['traffic', 'Traffic / congestion'], ['road_closure', 'Road closure'], ['weather', 'Weather'], ['breakdown', 'Vehicle breakdown'], ['accident', 'Accident'],
  ['border_customs', 'Border / customs'], ['customer', 'Customer / site delay'], ['loading', 'Loading delay'], ['driver', 'Driver-related'], ['other', 'Other'],
]
export const EVENT_LABELS = {
  trip_started: 'Journey started', checkpoint: 'Checkpoint', delay: 'Delay reported', road_closure: 'Road closure', unexpected_stop: 'Unexpected stop',
  breakdown: 'Breakdown', accident: 'Accident', route_change: 'Route change', arrival: 'Arrived', delivery_submitted: 'Delivery submitted',
  trip_completed: 'Journey completed', tracking_started: 'Live tracking started', tracking_stopped: 'Live tracking stopped', cargo_acknowledged: 'Cargo acknowledged',
  dispatch_confirmed: 'Dispatch confirmed', correction: 'Correction', note: 'Note',
}
