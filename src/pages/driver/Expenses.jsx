import { useState } from 'react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useToast } from '../../contexts/ToastContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useDriverBundle } from '../../hooks/useDriverBundle.js'
import { myExpenses, submitExpense } from '../../services/expenses/expensesService.js'
import { fmtDate, fmtMoney, titleCase, todayISO } from '../../lib/format.js'
import { EXPENSE_STATUS } from '../../lib/status.js'
import { Btn, Card, EmptyState, Field, FormGrid, PhotoPicker, StatusBadge, UnitField } from '../../components/app/index.js'
import { Big, Section } from './ui.jsx'

export default function Expenses() {
  const { profile } = useAuth()
  const toast = useToast()
  const b = useDriverBundle()
  const list = useQuery(() => myExpenses().catch(() => []), [])
  const blank = { category: 'fuel', amount: '', description: '', expense_date: todayISO(), litres: '', odometer: '' }
  const [f, setF] = useState(blank)
  const [photo, setPhoto] = useState([])
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const trip = b.data?.assignments.find((a) => a.trip?.status === 'in_progress')?.trip
  async function submit(e) {
    e.preventDefault(); setBusy(true)
    try {
      const r = await submitExpense(profile.id, { ...f, trip: trip?.id }, photo[0])
      toast[r.queued ? 'warning' : 'success'](r.queued ? 'Saved on this device — will sync when online.' : 'Expense submitted for review')
      setF(blank); setPhoto([]); list.reload()
    } catch (x) { toast.error(x) } finally { setBusy(false) }
  }
  return (
    <>
      <Big>Expenses</Big>
      <Card><form onSubmit={submit} className="space-y-4">
        <FormGrid>
          <Field as="select" label="Category" value={f.category} onChange={set('category')} options={['fuel', 'toll', 'parking', 'repair', 'accommodation', 'meals', 'other'].map((c) => ({ value: c, label: titleCase(c) }))} />
          <Field label="Amount" type="number" inputMode="decimal" min="0.01" step="0.01" required value={f.amount} onChange={set('amount')} />
          <Field label="Date" type="date" max={todayISO()} value={f.expense_date} onChange={set('expense_date')} />
          {f.category === 'fuel' && <Field label="Litres" type="number" inputMode="decimal" min="0" step="0.01" value={f.litres} onChange={set('litres')} />}
          {f.category === 'fuel' && <UnitField kind="distance" label="Odometer" inputMode="decimal" value={f.odometer} onChange={(x) => setF((y) => ({ ...y, odometer: x }))} />}
        </FormGrid>
        <Field as="textarea" label="Description" value={f.description} onChange={set('description')} />
        <div><p className="mb-2 text-sm font-semibold text-navy">Receipt photo</p><PhotoPicker max={1} value={photo} onChange={setPhoto} label="Add receipt" /></div>
        <Btn type="submit" size="xl" variant="primary" className="w-full" loading={busy} disabled={!(Number(f.amount) > 0)}>Submit expense</Btn>
      </form></Card>
      <Section title="My expenses">
        {!list.data?.length ? <EmptyState title="No expenses yet" /> : <ul className="space-y-2">{list.data.map((x) => (
          <li key={x.id} className="rounded-sm border border-line bg-white p-3 text-sm"><div className="flex items-center justify-between gap-2"><strong className="text-navy">{titleCase(x.category)} · {fmtMoney(x.amount, x.currency)}</strong><StatusBadge status={x.status} map={EXPENSE_STATUS} /></div>
            <p className="text-slate">{fmtDate(x.expense_date)}</p>{x.review_note && <p className="mt-1 text-red-800">Reviewer: {x.review_note}</p>}</li>))}</ul>}
      </Section>
    </>
  )
}
