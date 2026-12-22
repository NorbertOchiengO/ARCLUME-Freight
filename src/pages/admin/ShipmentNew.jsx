import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, Trash2 } from 'lucide-react'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { allCustomers } from '../../services/customers/customersService.js'
import { createShipment, saveCargo, saveContainer } from '../../services/shipments/shipmentsService.js'
import { toLocalInput, fromLocalInput } from '../../lib/format.js'
import { Alert, Btn, Card, CardHeader, Checkbox, Field, FormGrid, PageHeader, UnitField } from '../../components/app/index.js'
import { useRegion } from '../../hooks/useRegion.js'

const blankItem = { description: '', category: 'general', quantity: 1, package_type: 'pallet', weight_kg: '', hazardous: false, handling_instructions: '' }
const blankCont = { container_no: '', container_type: '20GP', seal_no: '' }
const ISO6346 = /^[A-Z]{4}\d{7}$/

export default function ShipmentNew() {
  const nav = useNavigate()
  const [sp] = useSearchParams()
  const { data: customers } = useQuery(() => allCustomers(), [])
  const { busy, run } = useAction()
  const [f, setF] = useState({ customer_id: sp.get('customer') || '', priority: 'standard', service_type: 'road_freight', origin_name: '', origin_address: '', destination_name: '', destination_address: '',
    consignee_name: '', consignee_phone: '', special_handling: '', internal_notes: '', est_departure: '', est_arrival: '', quoted_amount: '' })
  const [items, setItems] = useState([{ ...blankItem }])
  const [conts, setConts] = useState([])
  const { taxLabel } = useRegion()
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const setItem = (i, k, v) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  const setCont = (i, k, v) => setConts((xs) => xs.map((x, j) => (j === i ? { ...x, [k]: v } : x)))

  const errors = []
  if (!f.customer_id) errors.push('Choose a customer.')
  if (f.origin_name.trim().length < 2) errors.push('Enter an origin.')
  if (f.destination_name.trim().length < 2) errors.push('Enter a destination.')
  if (f.est_departure && f.est_arrival && new Date(f.est_arrival) < new Date(f.est_departure)) errors.push('Arrival must be after departure.')
  const validItems = items.filter((i) => i.description.trim())
  if (!validItems.length) errors.push('Add at least one cargo item.')
  if (validItems.some((i) => !(Number(i.weight_kg) > 0) || !(Number(i.quantity) > 0))) errors.push('Each cargo item needs a quantity and weight above zero.')
  const badCont = conts.filter((c) => c.container_no && !ISO6346.test(c.container_no.toUpperCase().replace(/\s+/g, '')))
  if (badCont.length) errors.push('Container numbers must look like ABCU1234567 (4 letters + 7 digits).')

  async function submit(e) {
    e.preventDefault()
    const r = await run(async () => {
      const s = await createShipment({ ...f, est_departure: fromLocalInput(f.est_departure), est_arrival: fromLocalInput(f.est_arrival) })
      for (const c of conts.filter((x) => x.container_no)) await saveContainer({ ...c, shipment_id: s.id })
      for (const it of validItems) await saveCargo({ ...it, shipment_id: s.id })
      return s
    }, { success: (s) => `Shipment ${s.reference} created` })
    if (r?.id) nav(`/admin/shipments/${r.id}`)
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <PageHeader title="New shipment" subtitle="Create the consignment. You can dispatch it from the Dispatch board afterwards." actions={<><Btn onClick={() => nav(-1)}>Cancel</Btn><Btn variant="primary" type="submit" loading={busy} disabled={errors.length > 0}>Create shipment</Btn></>} />
      {errors.length > 0 && <Alert tone="warning" title="Before you can create this">{errors.join(' ')}</Alert>}
      <Card>
        <CardHeader title="Customer & service" />
        <FormGrid>
          <Field as="select" label="Customer" required placeholder="Select customer…" value={f.customer_id} onChange={set('customer_id')} options={(customers || []).map((c) => ({ value: c.id, label: `${c.name} (${c.customer_code})` }))} />
          <Field as="select" label="Priority" value={f.priority} onChange={set('priority')} options={[{ value: 'standard', label: 'Standard' }, { value: 'express', label: 'Express' }, { value: 'urgent', label: 'Urgent' }]} />
          <Field label="Service type" value={f.service_type} onChange={set('service_type')} />
          <Field label={`Quoted amount (excl. ${taxLabel})`} type="number" min="0" step="0.01" value={f.quoted_amount} onChange={set('quoted_amount')} />
        </FormGrid>
      </Card>
      <Card>
        <CardHeader title="Route" />
        <FormGrid>
          <Field label="Origin" required value={f.origin_name} onChange={set('origin_name')} />
          <Field label="Destination" required value={f.destination_name} onChange={set('destination_name')} />
          <Field as="textarea" label="Origin address" value={f.origin_address} onChange={set('origin_address')} />
          <Field as="textarea" label="Destination address" value={f.destination_address} onChange={set('destination_address')} />
          <Field label="Planned departure" type="datetime-local" value={f.est_departure} onChange={set('est_departure')} />
          <Field label="Planned arrival" type="datetime-local" value={f.est_arrival} onChange={set('est_arrival')} />
          <Field label="Consignee name" value={f.consignee_name} onChange={set('consignee_name')} />
          <Field label="Consignee phone" value={f.consignee_phone} onChange={set('consignee_phone')} />
        </FormGrid>
      </Card>
      <Card>
        <CardHeader title="Cargo items" actions={<Btn size="sm" icon={Plus} onClick={() => setItems((x) => [...x, { ...blankItem }])}>Add item</Btn>} />
        <div className="space-y-4">
          {items.map((it, i) => (
            <fieldset key={i} className="rounded-sm border border-line p-3">
              <legend className="px-1 text-xs font-semibold text-slate">Item {i + 1}</legend>
              <FormGrid cols={3}>
                <Field label="Description" className="sm:col-span-3" value={it.description} onChange={(e) => setItem(i, 'description', e.target.value)} />
                <Field label="Quantity" type="number" min="1" value={it.quantity} onChange={(e) => setItem(i, 'quantity', e.target.value)} />
                <Field label="Package type" value={it.package_type} onChange={(e) => setItem(i, 'package_type', e.target.value)} />
                <UnitField kind="weight" label="Total weight" min="0" value={it.weight_kg} onChange={(x) => setItem(i, 'weight_kg', x)} />
                <Field label="Handling instructions" className="sm:col-span-2" value={it.handling_instructions} onChange={(e) => setItem(i, 'handling_instructions', e.target.value)} />
                <div className="flex items-end justify-between gap-3"><Checkbox label="Hazardous" checked={it.hazardous} onChange={(e) => setItem(i, 'hazardous', e.target.checked)} />
                  {items.length > 1 && <Btn size="sm" variant="danger-outline" icon={Trash2} onClick={() => setItems((x) => x.filter((_, j) => j !== i))} aria-label={`Remove item ${i + 1}`}>Remove</Btn>}</div>
              </FormGrid>
            </fieldset>
          ))}
        </div>
      </Card>
      <Card>
        <CardHeader title="Containers (optional)" subtitle="Add if cargo travels in containers." actions={<Btn size="sm" icon={Plus} onClick={() => setConts((x) => [...x, { ...blankCont }])}>Add container</Btn>} />
        {conts.length === 0 ? <p className="text-sm text-slate">No containers.</p> : (
          <div className="space-y-3">{conts.map((c, i) => (
            <FormGrid key={i} cols={3} className="items-end rounded-sm border border-line p-3">
              <Field label="Container no." value={c.container_no} onChange={(e) => setCont(i, 'container_no', e.target.value.toUpperCase())} placeholder="ABCU1234567" error={c.container_no && !ISO6346.test(c.container_no.replace(/\s+/g, '')) ? 'Format: 4 letters + 7 digits' : undefined} />
              <Field as="select" label="Type" value={c.container_type} onChange={(e) => setCont(i, 'container_type', e.target.value)} options={['20GP', '40GP', '40HC', '20RF', '40RF', 'Other']} />
              <div className="flex items-end gap-2"><Field label="Seal no." className="flex-1" value={c.seal_no} onChange={(e) => setCont(i, 'seal_no', e.target.value)} /><Btn variant="danger-outline" icon={Trash2} aria-label={`Remove container ${i + 1}`} onClick={() => setConts((x) => x.filter((_, j) => j !== i))} /></div>
            </FormGrid>))}</div>
        )}
      </Card>
      <Card>
        <CardHeader title="Notes" />
        <FormGrid>
          <Field as="textarea" label="Special handling" value={f.special_handling} onChange={set('special_handling')} />
          <Field as="textarea" label="Internal notes (staff only)" value={f.internal_notes} onChange={set('internal_notes')} />
        </FormGrid>
      </Card>
    </form>
  )
}
