import { useEffect, useState } from 'react'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { useRegion } from '../../hooks/useRegion.js'
import { accountingOverview, listRegionTaxCodes, qboCatalog, qboPush, qboSaveMapping, retryAccountingLink } from '../../services/integrations/integrationsService.js'
import { Alert, Badge, Btn, Card, CardHeader, Field, FormGrid } from '../../components/app/index.js'

/** QuickBooks settings: what maps to what, what is waiting, what failed. One-way push; ARCLUME stays the record. */
export default function QuickBooksPanel({ connection, onChanged }) {
  const { region } = useRegion()
  const cfg = connection.config || {}
  const overview = useQuery(accountingOverview, [])
  const taxCodes = useQuery(() => (region?.code ? listRegionTaxCodes(region.code) : Promise.resolve([])), [region?.code])
  const { busy, run } = useAction()
  const [catalog, setCatalog] = useState(null)
  const [catalogErr, setCatalogErr] = useState('')
  const [item, setItem] = useState(cfg.item_id || '')
  const [map, setMap] = useState(cfg.tax_map || {})
  useEffect(() => { setItem(cfg.item_id || ''); setMap(cfg.tax_map || {}) }, [connection]) // eslint-disable-line react-hooks/exhaustive-deps

  async function loadCatalog() {
    setCatalogErr('')
    await run(async () => { setCatalog(await qboCatalog()) }, { onError: (e) => { setCatalogErr(e.message); return false } })
  }
  const counts = overview.data?.counts || {}
  const waiting = overview.data?.waiting || {}
  const total = (type, status) => counts[`${type}:${status}`] || 0
  const mapped = !!item

  return (
    <Card className="mt-3">
      <CardHeader title="QuickBooks Online" subtitle={<span>Company {cfg.realm_id || '?'} · {cfg.environment === 'production' ? 'Production' : 'Sandbox (test data)'}</span>} />
      <Alert tone="info" className="mb-3">One-way push. ARCLUME stays your record: issued invoices, customers and payments are sent to QuickBooks; nothing is read back. Void invoices are not sent: void them in QuickBooks yourself. QuickBooks decides its own tax from the codes you map below; a mismatch in totals is flagged, never silently accepted.</Alert>

      <h4 className="mb-2 font-bold text-navy">1. Mapping</h4>
      <FormGrid>
        <Field as="select" label="Service item for freight lines" value={item} onChange={(e) => setItem(e.target.value)}
          options={[{ value: '', label: catalog ? 'Choose…' : item ? `Item ${item}` : 'Load from QuickBooks first' }, ...(catalog?.items || []).map((i) => ({ value: i.id, label: i.name }))]} hint="Every invoice line is booked to this QuickBooks service item." />
      </FormGrid>
      <div className="mt-3 space-y-2">
        <p className="text-sm font-semibold text-navy">Tax codes</p>
        {(taxCodes.data || []).map((t) => (
          <Field key={t.code} as="select" label={`${t.label || t.code} (${t.rate}%)`} value={map[t.code] || ''} onChange={(e) => setMap((m) => ({ ...m, [t.code]: e.target.value }))}
            options={[{ value: '', label: 'Not mapped' }, ...(catalog?.tax_codes || []).map((c) => ({ value: c.id, label: c.name })), ...(!catalog && map[t.code] ? [{ value: map[t.code], label: `QuickBooks tax code ${map[t.code]}` }] : [])]} />
        ))}
        <p className="text-xs text-slate">A taxed invoice line whose code is not mapped is not sent; it appears under Problems with the reason. Zero-rated lines need no mapping.</p>
      </div>
      {catalogErr && <Alert tone="error" className="mt-2">{catalogErr}</Alert>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Btn size="sm" loading={busy} onClick={loadCatalog}>Load items and tax codes from QuickBooks</Btn>
        <Btn size="sm" variant="primary" loading={busy} disabled={!item} onClick={async () => { if (await run(() => qboSaveMapping(item, Object.fromEntries(Object.entries(map).filter(([, v]) => v))), { success: 'Mapping saved' })) onChanged() }}>Save mapping</Btn>
      </div>

      <h4 className="mb-2 mt-6 font-bold text-navy">2. Sync</h4>
      <p className="text-sm text-slate">Waiting: {waiting.invoices ?? '-'} invoice(s), {waiting.payments ?? '-'} payment(s). Sent: {total('invoice', 'synced') + total('invoice', 'mismatch')} invoice(s), {total('customer', 'synced')} customer(s), {total('payment', 'synced')} payment(s).</p>
      <div className="mt-2"><Btn size="sm" variant="primary" loading={busy} disabled={!mapped} onClick={async () => { const r = await run(() => qboPush(), { success: (x) => `Sent ${x.stats.invoices} invoice(s), ${x.stats.payments} payment(s)${x.stats.failed ? `, ${x.stats.failed} failed` : ''}${x.stats.throttled ? '. QuickBooks asked us to slow down; the rest will follow.' : ''}` }); if (r) { overview.reload(); onChanged() } }}>Sync now</Btn>
        {!mapped && <span className="ml-2 text-xs text-slate">Save the mapping first.</span>}</div>
      <p className="mt-1 text-xs text-slate">A scheduled sync also runs if your administrator has set one up. Failed items retry automatically with a growing delay, then wait for you here.</p>

      {(overview.data?.problems || []).length > 0 && (
        <div className="mt-4"><h4 className="mb-2 font-bold text-navy">Problems</h4>
          <ul className="divide-y divide-line rounded-sm border border-line">
            {overview.data.problems.map((p) => (
              <li key={p.id} className="flex flex-col gap-1 px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div><span className="font-semibold text-navy">{p.label || p.entity_type}</span> <Badge tone={p.status === 'mismatch' ? 'amber' : 'red'}>{p.status}</Badge> <span className="text-xs text-slate">{p.entity_type}, {p.attempts} attempt(s)</span>
                  <p className="text-xs text-red-700">{p.last_error}</p></div>
                {p.status === 'failed' && <Btn size="sm" loading={busy} onClick={async () => { if (await run(() => retryAccountingLink(p.id), { success: 'Queued again' })) overview.reload() }}>Retry</Btn>}
              </li>))}
          </ul></div>)}
    </Card>
  )
}
