import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { listExpenses, reviewExpense } from '../../services/finance/financeService.js'
import { receiptUrl } from '../../services/incidents/incidentsService.js'
import { fmtDate, fmtMoney, titleCase } from '../../lib/format.js'
import { EXPENSE_STATUS } from '../../lib/status.js'
import { Btn, Chips, ConfirmDialog, DataTable, EmptyState, PageHeader, StatusBadge } from '../../components/app/index.js'

export default function Expenses() {
  const { can } = useAuth()
  const [status, setStatus] = useState('submitted')
  const [dlg, setDlg] = useState(null)
  const { data, loading, error, reload } = useQuery(() => listExpenses({ status }), [status])
  const { run } = useAction()
  const review = can('expenses.review')
  const open = async (r) => { const url = await run(() => receiptUrl(r.receipt_path)); if (url) window.open(url, '_blank', 'noopener') }
  const total = (data || []).reduce((a, r) => a + Number(r.amount), 0)
  return (
    <>
      <PageHeader title="Expenses" subtitle="Driver expense claims awaiting review." />
      <DataTable rows={data} loading={loading} error={error} onRetry={reload} mobileTitle="reference" caption="Expenses" empty={<EmptyState title="Nothing to show" text={status === 'submitted' ? 'No expenses awaiting review.' : undefined} />}
        toolbar={<><Chips label="Status" value={status} onChange={setStatus} options={[{ value: 'submitted', label: 'Awaiting review' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }, { value: '', label: 'All' }]} />
          {data?.length > 0 && <span className="ml-auto text-sm text-slate">{data.length} claims · <strong className="text-navy">{fmtMoney(total)}</strong></span>}</>}
        columns={[{ key: 'reference', header: 'Ref' }, { key: 'expense_date', header: 'Date', render: (r) => fmtDate(r.expense_date) }, { key: 'driver', header: 'Driver', render: (r) => r.drivers?.profiles?.full_name || '—' }, { key: 'category', header: 'Category', render: (r) => titleCase(r.category) },
          { key: 'vehicle', header: 'Vehicle', hideOnMobile: true, render: (r) => r.vehicles?.registration_number || '—' }, { key: 'amount', header: 'Amount', align: 'right', render: (r) => fmtMoney(r.amount, r.currency) },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} map={EXPENSE_STATUS} /> },
          { key: 'a', header: '', render: (r) => <span className="flex flex-wrap gap-1">{r.receipt_path && <Btn size="sm" icon={ExternalLink} onClick={() => open(r)}>Receipt</Btn>}{review && r.status === 'submitted' && <><Btn size="sm" variant="primary" onClick={() => setDlg({ r, to: 'approved' })}>Approve</Btn><Btn size="sm" variant="danger-outline" onClick={() => setDlg({ r, to: 'rejected' })}>Reject</Btn></>}</span> }]} />
      <ConfirmDialog open={!!dlg} onClose={() => setDlg(null)} tone={dlg?.to === 'rejected' ? 'danger' : 'primary'} title={`${dlg?.to === 'approved' ? 'Approve' : 'Reject'} ${dlg?.r.reference}`}
        message={dlg && `${titleCase(dlg.r.category)} · ${fmtMoney(dlg.r.amount, dlg.r.currency)}${dlg.r.description ? ` — ${dlg.r.description}` : ''}`} confirmLabel={dlg?.to === 'approved' ? 'Approve' : 'Reject'}
        reasonLabel={dlg?.to === 'rejected' ? 'Reason' : 'Note (optional)'} reasonRequired={dlg?.to === 'rejected'} onConfirm={async (n) => { await reviewExpense(dlg.r.id, dlg.to, n); reload() }} />
    </>
  )
}
