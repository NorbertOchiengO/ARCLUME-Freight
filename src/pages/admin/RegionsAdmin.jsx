import { useEffect, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { deleteLicenceClass, listLicenceClasses, listRegions, listRequirements, saveLicenceClass, saveRequirement, saveTaxCode, setRegionVerified, updateRegion } from '../../services/regions/regionService.js'
import { Alert, Badge, Btn, Card, CardHeader, Checkbox, DataTable, EmptyState, Field, FormGrid } from '../../components/app/index.js'

const Verified = ({ v }) => (v ? <Badge tone="green">Confirmed</Badge> : <Badge tone="amber">Unverified — confirm with the authority</Badge>)
const parseJson = (t, fallback) => { try { return JSON.parse(t) } catch { return fallback } }

function RegionForm({ region, onSaved }) {
  const { busy, run } = useAction()
  const [v, setV] = useState(null)
  useEffect(() => setV({
    name: region.name, currency_symbol: region.currency_symbol, locale: region.locale, default_timezone: region.default_timezone, tax_label: region.tax_label,
    default_tax_rate: region.default_tax_rate, distance_unit: region.distance_unit, weight_unit: region.weight_unit, allow_org_overrides: region.allow_org_overrides,
    features: JSON.stringify(region.features, null, 1), identifier_labels: JSON.stringify(region.identifier_labels, null, 1), regulators: JSON.stringify(region.regulators), source_note: region.source_note || '',
  }), [region])
  if (!v) return null
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }))
  const bad = parseJson(v.features, null) === null || parseJson(v.identifier_labels, null) === null || parseJson(v.regulators, null) === null
  return (
    <Card><CardHeader title={`${region.name} (${region.code})`} subtitle={<Verified v={region.verified} />} />
      <p className="mb-3 text-xs text-slate">Currency code ({region.currency_code}) and region code are structural and cannot be edited. Saving any change marks the region unverified until you confirm it again.</p>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault()
        const patch = { ...v, default_tax_rate: Number(v.default_tax_rate), features: parseJson(v.features, {}), identifier_labels: parseJson(v.identifier_labels, {}), regulators: parseJson(v.regulators, []) }
        if (await run(() => updateRegion(region.code, patch), { success: 'Region saved (now unverified)' })) onSaved()
      }}>
        <FormGrid>
          <Field label="Name" value={v.name} onChange={set('name')} />
          <Field label="Currency symbol" value={v.currency_symbol} onChange={set('currency_symbol')} />
          <Field label="Locale" value={v.locale} onChange={set('locale')} hint="e.g. en-KE, en-US, en-GB" />
          <Field label="Default time zone" value={v.default_timezone} onChange={set('default_timezone')} hint="IANA name. An organisation can set its own." />
          <Field label="Tax label" value={v.tax_label} onChange={set('tax_label')} />
          <Field label="Default tax rate %" type="number" min="0" max="100" step="0.01" value={v.default_tax_rate} onChange={set('default_tax_rate')} />
          <Field as="select" label="Distance unit" value={v.distance_unit} onChange={set('distance_unit')} options={['km', 'mi']} />
          <Field as="select" label="Weight unit" value={v.weight_unit} onChange={set('weight_unit')} options={['kg', 'lb']} />
        </FormGrid>
        <Checkbox label="Allow organisations to override currency and default tax rate" checked={v.allow_org_overrides} onChange={(e) => setV((x) => ({ ...x, allow_org_overrides: e.target.checked }))} />
        <FormGrid>
          <Field as="textarea" label="Feature flags (JSON)" value={v.features} onChange={set('features')} hint='e.g. {"etims": true, "hos": true}' error={parseJson(v.features, null) === null ? 'Invalid JSON' : undefined} />
          <Field as="textarea" label="Identifier labels (JSON)" value={v.identifier_labels} onChange={set('identifier_labels')} error={parseJson(v.identifier_labels, null) === null ? 'Invalid JSON' : undefined} />
          <Field label="Regulators (JSON list, display only)" value={v.regulators} onChange={set('regulators')} error={parseJson(v.regulators, null) === null ? 'Invalid JSON' : undefined} />
          <Field as="textarea" label="Source note" value={v.source_note} onChange={set('source_note')} />
        </FormGrid>
        <div className="flex flex-wrap gap-2">
          <Btn type="submit" variant="primary" loading={busy} disabled={bad}>Save</Btn>
          <Btn loading={busy} onClick={async () => { if (await run(() => setRegionVerified(region.code, !region.verified), { success: region.verified ? 'Marked unverified' : 'Confirmed' })) onSaved() }}>{region.verified ? 'Mark unverified' : 'Mark confirmed'}</Btn>
        </div>
      </form>
    </Card>
  )
}

function TaxCodes({ region, onSaved }) {
  const { run } = useAction()
  return (
    <Card><CardHeader title="Tax codes" subtitle="Which services use which code is NOT preset. Confirm tax treatment with the tax authority or an adviser." />
      <DataTable caption="Tax codes" rows={region.taxCodes} rowKey="code" mobileTitle="label" empty={<EmptyState title="No tax codes" />}
        columns={[{ key: 'code', header: 'Code' }, { key: 'label', header: 'Label' }, { key: 'kind', header: 'Kind' }, { key: 'rate', header: 'Rate %', align: 'right' },
          { key: 'verified', header: 'Status', render: (t) => <Verified v={t.verified} /> },
          { key: 'a', header: '', render: (t) => <Btn size="sm" onClick={async () => { if (await run(() => saveTaxCode({ ...t, verified: !t.verified }), { success: t.verified ? 'Marked unverified' : 'Confirmed' })) onSaved() }}>{t.verified ? 'Unconfirm' : 'Confirm'}</Btn> }]} />
    </Card>
  )
}

function Classes({ region }) {
  const q = useQuery(() => listLicenceClasses(region.code), [region.code])
  const { busy, run } = useAction()
  const [n, setN] = useState({ code: '', rank: '', description: '' })
  return (
    <Card><CardHeader title="Licence classes" subtitle="Higher rank = may drive heavier vehicles. Dispatch compares ranks within this region only." />
      {(q.data || []).length === 0 && !q.loading && <Alert tone="warning" className="mb-3">No classes are defined for this region, so dispatch cannot compare a driver&apos;s class with a vehicle&apos;s requirement (it shows a warning instead). Add the classes once confirmed with the regulator.</Alert>}
      <DataTable caption="Licence classes" rows={q.data} loading={q.loading} error={q.error} onRetry={q.reload} rowKey="code" mobileTitle="code" empty={<EmptyState title="No classes" />}
        columns={[{ key: 'code', header: 'Code' }, { key: 'rank', header: 'Rank', align: 'right' }, { key: 'description', header: 'Description' }, { key: 'v', header: 'Status', render: (c) => <Verified v={c.verified} /> },
          { key: 'a', header: '', render: (c) => <span className="flex gap-1">
            <Btn size="sm" onClick={async () => { if (await run(() => saveLicenceClass({ ...c, verified: !c.verified }), { success: 'Updated' })) q.reload() }}>{c.verified ? 'Unconfirm' : 'Confirm'}</Btn>
            <Btn size="sm" variant="danger-outline" onClick={async () => { if (window.confirm(`Delete class ${c.code}? Drivers or vehicles using it keep their value but can no longer be saved with it.`) && await run(() => deleteLicenceClass(region.code, c.code), { success: 'Deleted' })) q.reload() }}>Delete</Btn></span> }]} />
      <form className="mt-4 grid items-end gap-3 sm:grid-cols-[8rem_6rem_1fr_auto]" onSubmit={async (e) => { e.preventDefault(); if (await run(() => saveLicenceClass({ ...n, region_code: region.code, verified: false }), { success: 'Class added (unverified)' })) { setN({ code: '', rank: '', description: '' }); q.reload() } }}>
        <Field label="Code" value={n.code} onChange={(e) => setN({ ...n, code: e.target.value })} required />
        <Field label="Rank" type="number" min="1" value={n.rank} onChange={(e) => setN({ ...n, rank: e.target.value })} required />
        <Field label="Description" value={n.description} onChange={(e) => setN({ ...n, description: e.target.value })} required />
        <Btn type="submit" variant="primary" loading={busy}>Add class</Btn>
      </form>
    </Card>
  )
}

function Requirements({ region }) {
  const q = useQuery(() => listRequirements(region.code), [region.code])
  const { run } = useAction()
  const toggle = (r, k) => async () => { if (await run(() => saveRequirement({ ...r, [k]: !r[k] }), { success: 'Updated' })) q.reload() }
  return (
    <Card><CardHeader title="Compliance requirements" subtitle="Checked by dispatch for each driver and vehicle. These are seeded from what the application already checked, not an official list." />
      <DataTable caption="Compliance requirements" rows={q.data} loading={q.loading} error={q.error} onRetry={q.reload} rowKey="requirement_code" mobileTitle="label" empty={<EmptyState title="No requirements" />}
        columns={[{ key: 'subject_type', header: 'Applies to' }, { key: 'label', header: 'Requirement' }, { key: 'value_column', header: 'Recorded in', hideOnMobile: true },
          { key: 'b', header: 'Expired blocks', render: (r) => <Checkbox label="" aria-label={`Expired ${r.label} blocks dispatch`} checked={r.blocks_assignment_if_missing_or_expired} onChange={toggle(r, 'blocks_assignment_if_missing_or_expired')} /> },
          { key: 'm', header: 'Missing blocks', render: (r) => <Checkbox label="" aria-label={`Missing ${r.label} blocks dispatch`} checked={r.missing_is_blocker} onChange={toggle(r, 'missing_is_blocker')} /> },
          { key: 'v', header: 'Status', render: (r) => <Verified v={r.verified} /> },
          { key: 'a', header: '', render: (r) => <Btn size="sm" onClick={toggle(r, 'verified')}>{r.verified ? 'Unconfirm' : 'Confirm'}</Btn> }]} />
    </Card>
  )
}

export default function RegionsAdmin() {
  const { refreshRegions } = useAuth()
  const q = useQuery(() => listRegions(), [])
  const [code, setCode] = useState('')
  const regions = q.data || []
  const region = regions.find((r) => r.code === code) || regions[0]
  const saved = async () => { await q.reload(); await refreshRegions?.() }
  if (q.error) return <Alert tone="error">{q.error.message}</Alert>
  if (!region) return <p className="text-sm text-slate">Loading…</p>
  return (
    <div className="space-y-5">
      <Alert tone="info">Everything seeded here is <strong>unverified</strong> until a Super Admin confirms it. Tax, licensing and compliance values are configuration, not legal advice.</Alert>
      <Field as="select" label="Region" value={region.code} onChange={(e) => setCode(e.target.value)} options={regions.map((r) => ({ value: r.code, label: `${r.name} (${r.code})${r.verified ? '' : ' — unverified'}` }))} className="max-w-sm" />
      <RegionForm region={region} onSaved={saved} />
      <TaxCodes region={region} onSaved={saved} />
      <Classes region={region} />
      <Requirements region={region} />
    </div>
  )
}
