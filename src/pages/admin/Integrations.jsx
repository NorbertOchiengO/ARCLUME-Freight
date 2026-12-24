import { useState } from 'react'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { connectPlatformIntegration, disconnectIntegration, listIntegrations, listSyncRuns, platformStatus, setIntegrationEnabled, startQuickBooksConnect } from '../../services/integrations/integrationsService.js'
import { Alert, Badge, Btn, Card, CardHeader, ConfirmDialog, DataTable, EmptyState, Modal } from '../../components/app/index.js'
import { fmtDateTime } from '../../lib/format.js'
import QuickBooksPanel from './QuickBooksPanel.jsx'

const CATEGORY = { verification: 'Verification', routing: 'Routing', accounting: 'Accounting', eld: 'ELD / telematics', load_source: 'Load boards', fuel_card: 'Fuel cards', factoring: 'Factoring' }

/** Honest state of one provider for this organisation. Never shows "connected" unless a connection row says so. */
function stateOf(p, platform) {
  const c = p.connection
  if (!p.available) return { tone: 'slate', label: `Planned (phase ${p.phase})` }
  if (!p.region_ok) return { tone: 'slate', label: 'Not available for this region' }
  if (!c) return { tone: 'slate', label: 'Not connected' }
  if (!c.enabled) return { tone: 'amber', label: 'Switched off' }
  if (c.status === 'error') return { tone: 'red', label: 'Error' }
  if (c.status === 'pending') return { tone: 'amber', label: p.auth_kind === 'platform_key' && platform && !platform[p.provider]?.configured ? 'Waiting for platform key' : 'Enabled, not yet used' }
  return { tone: 'green', label: 'Connected' }
}

function Runs({ provider, onClose }) {
  const { data, loading, error, reload } = useQuery(() => listSyncRuns(provider, 25), [provider])
  return (
    <Modal open onClose={onClose} title={`Recent activity: ${provider}`} size="lg">
      <DataTable caption="Sync runs" rows={data} loading={loading} error={error} onRetry={reload} mobileTitle="kind" rowKey="id" empty={<EmptyState title="Nothing has run yet" />}
        columns={[{ key: 'finished_at', header: 'When', render: (r) => fmtDateTime(r.finished_at) }, { key: 'kind', header: 'What' },
          { key: 'status', header: 'Result', render: (r) => <Badge tone={r.status === 'ok' ? 'green' : r.status === 'partial' ? 'amber' : 'red'}>{r.status}</Badge> },
          { key: 'stats', header: 'Counts', hideOnMobile: true, render: (r) => Object.entries(r.stats || {}).map(([k, v]) => `${k}: ${v}`).join(', ') || '—' },
          { key: 'error', header: 'Error', hideOnMobile: true }]} />
    </Modal>
  )
}

export default function Integrations() {
  const { data, loading, error, reload } = useQuery(listIntegrations, [])
  const status = useQuery(() => platformStatus().catch(() => null), [])
  const { busy, run } = useAction()
  const [runs, setRuns] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const platform = status.data?.platform
  const encKey = status.data?.encryption_key

  return (
    <div className="space-y-4">
      <Alert tone="info" title="How connections work">
        Platform keys (FMCSA, HERE) are set once on the server by the platform administrator. Your own accounts (for example QuickBooks) are connected here and their tokens are stored encrypted on the server;
        they are never shown in the browser. A provider that fails never stops dispatch: the error is recorded here and you can switch the connection off at any time.
      </Alert>
      {status.data === null && !status.loading && <Alert tone="warning">Could not read the server configuration, so "platform key" states below may be incomplete.</Alert>}
      {error && <Alert tone="error">{error.message || String(error)} <Btn size="sm" onClick={reload}>Retry</Btn></Alert>}
      {loading && <p className="text-sm text-slate">Loading…</p>}
      {data && Object.entries(Object.groupBy ? Object.groupBy(data, (p) => p.category) : data.reduce((a, p) => ((a[p.category] ||= []).push(p), a), {})).map(([cat, items]) => (
        <Card key={cat}><CardHeader title={CATEGORY[cat] || cat} />
          <ul className="divide-y divide-line">
            {items.map((p) => {
              const st = stateOf(p, platform); const c = p.connection; const pf = platform?.[p.provider]
              const usable = p.available && p.region_ok
              return (
                <li key={p.provider} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-semibold text-navy">{p.name} <Badge tone={st.tone}>{st.label}</Badge></p>
                    <p className="text-sm text-slate">{p.description}</p>
                    {c?.last_sync_at && <p className="text-xs text-slate">Last activity {fmtDateTime(c.last_sync_at)}</p>}
                    {c?.last_error && <p className="text-xs text-red-700">Last error: {c.last_error}</p>}
                    {usable && p.auth_kind === 'platform_key' && pf && !pf.configured && <p className="text-xs text-amber-700">The platform administrator has not set {pf.missing.join(', ')} on the server.</p>}
                    {usable && p.auth_kind === 'oauth2' && platform && !pf?.configured && <p className="text-xs text-amber-700">Platform setup incomplete: {pf?.missing?.join(', ')} not set on the server.</p>}
                    {usable && p.auth_kind === 'oauth2' && status.data && !encKey && <p className="text-xs text-amber-700">INTEGRATION_ENC_KEY is not set on the server, so credentials cannot be stored yet.</p>}
                    {p.source_note && <p className="text-xs text-slate">{p.source_note}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {usable && !c && p.auth_kind === 'platform_key' && <Btn variant="primary" size="sm" loading={busy} onClick={async () => { if (await run(() => connectPlatformIntegration(p.provider), { success: `${p.name} turned on` })) reload() }}>Turn on</Btn>}
                    {usable && !c && p.auth_kind === 'oauth2' && p.provider === 'quickbooks' && <Btn variant="primary" size="sm" loading={busy} onClick={() => run(async () => { window.location.assign(await startQuickBooksConnect()) })}>Connect</Btn>}
                    {c && <Btn size="sm" loading={busy} onClick={async () => { if (await run(() => setIntegrationEnabled(p.provider, !c.enabled), { success: c.enabled ? 'Switched off' : 'Switched on' })) reload() }}>{c.enabled ? 'Switch off' : 'Switch on'}</Btn>}
                    {c && <Btn size="sm" onClick={() => setRuns(p.provider)}>Activity</Btn>}
                    {c && <Btn size="sm" variant="danger" onClick={() => setConfirm(p)}>Disconnect</Btn>}
                  </div>
                </li>
              )
            })}
          </ul>
        </Card>
      ))}
      {(data || []).filter((p) => p.provider === 'quickbooks' && p.connection && p.connection.status !== 'pending').map((p) => <QuickBooksPanel key={p.provider} connection={p.connection} onChanged={reload} />)}
      {runs && <Runs provider={runs} onClose={() => setRuns(null)} />}
      {confirm && <ConfirmDialog open title={`Disconnect ${confirm.name}?`} confirmLabel="Disconnect" tone="danger" onClose={() => setConfirm(null)}
        message="Stored credentials are deleted. Past activity stays in the history. For QuickBooks, also revoke the app in your Intuit account if you want the grant removed there."
        onConfirm={async () => { const p = confirm; setConfirm(null); if (await run(() => disconnectIntegration(p.provider), { success: 'Disconnected' })) reload() }} />}
    </div>
  )
}
