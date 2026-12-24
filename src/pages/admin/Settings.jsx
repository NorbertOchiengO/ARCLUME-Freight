import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useToast } from '../../contexts/ToastContext.jsx'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { inviteUser, resendInvite, setPassword, updateOwnProfile } from '../../services/auth/authService.js'
import { createOrganization, listAudit, listMembers, listOrganizations, listSettings, saveSetting, setMemberRole, setMemberStatus, updateOrganization } from '../../services/settings/settingsService.js'
import { fmtDateTime, titleCase } from '../../lib/format.js'
import { ROLE_LABELS } from '../../lib/status.js'
import { listRegions } from '../../services/regions/regionService.js'
import { useRegion } from '../../hooks/useRegion.js'
import RegionsAdmin from './RegionsAdmin.jsx'
import Integrations from './Integrations.jsx'
import { Alert, Badge, Btn, Card, CardHeader, DataTable, EmptyState, Field, FormGrid, Modal, PageHeader, Tabs } from '../../components/app/index.js'

const STAFF = ['operations_manager', 'dispatcher', 'finance_officer']

function Profile() {
  const { profile, setProfile } = useAuth()
  const { busy, run } = useAction()
  const [f, setF] = useState({ full_name: profile.full_name, phone: profile.phone || '' })
  const [pw, setPw] = useState({ a: '', b: '' })
  const pwOk = pw.a.length >= 10 && pw.a === pw.b
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card><CardHeader title="My profile" subtitle={`${profile.email} · ${ROLE_LABELS[profile.role]}`} />
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); const p = await run(() => updateOwnProfile(profile.id, f), { success: 'Profile updated' }); if (p?.id) setProfile(p) }}>
          <Field label="Full name" required value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /><Field label="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          <Btn type="submit" variant="primary" loading={busy} disabled={f.full_name.trim().length < 2}>Save profile</Btn></form></Card>
      <Card><CardHeader title="Change password" />
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (await run(() => setPassword(pw.a), { success: 'Password changed' })) setPw({ a: '', b: '' }) }}>
          <Field label="New password" type="password" autoComplete="new-password" hint="At least 10 characters." value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} />
          <Field label="Confirm" type="password" autoComplete="new-password" value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} error={pw.b && pw.a !== pw.b ? 'Passwords do not match' : undefined} />
          <Btn type="submit" variant="primary" loading={busy} disabled={!pwOk}>Update password</Btn></form></Card>
    </div>
  )
}

function InviteModal({ onClose, onDone }) {
  const { busy, run } = useAction()
  const { isPlatformAdmin } = useAuth()
  const roles = isPlatformAdmin ? STAFF : STAFF.filter((r) => r !== 'operations_manager')
  const [f, setF] = useState({ email: '', full_name: '', role: 'dispatcher' })
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const ok = /^\S+@\S+\.\S+$/.test(f.email) && f.full_name.trim().length >= 2
  return (
    <Modal open onClose={onClose} size="sm" title="Invite staff member" footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="inv-staff" loading={busy} disabled={!ok}>Send invitation</Btn></>}>
      <form id="inv-staff" className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (await run(() => inviteUser(f), { success: `Invitation sent to ${f.email}` })) { onDone(); onClose() } }}>
        <Field label="Full name" required value={f.full_name} onChange={set('full_name')} /><Field label="Email" type="email" required value={f.email} onChange={set('email')} />
        <Field as="select" label="Role" value={f.role} onChange={set('role')} options={roles.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} hint="Drivers are invited from the Drivers page." />
      </form>
    </Modal>
  )
}

function Users() {
  const { profile, isPlatformAdmin } = useAuth()
  const { data, loading, error, reload } = useQuery(() => listMembers(), [])
  const { run } = useAction()
  const [invite, setInvite] = useState(false)
  const rows = (data || []).map((m) => ({ ...m.profile, org_role: m.org_role, member_status: m.status })).filter((r) => r.id)
  const roleOptions = isPlatformAdmin ? STAFF : STAFF.filter((x) => x !== 'operations_manager')
  return (
    <>
      <div className="mb-4 flex justify-end"><Btn variant="primary" onClick={() => setInvite(true)}>Invite staff member</Btn></div>
      <DataTable caption="Members" rows={rows} loading={loading} error={error} onRetry={reload} mobileTitle="full_name" rowKey="id" empty={<EmptyState title="No members" />}
        columns={[{ key: 'full_name', header: 'Name', render: (r) => <>{r.full_name || '—'}<span className="block text-xs text-slate">{r.email}</span></> },
          { key: 'role', header: 'Role', render: (r) => (r.id === profile.id || r.org_role === 'driver' || (!isPlatformAdmin && r.org_role === 'operations_manager') ? ROLE_LABELS[r.org_role] : <select aria-label={`Role for ${r.full_name}`} value={r.org_role} onChange={async (e) => { if (await run(() => setMemberRole(r.id, e.target.value), { success: 'Role updated' })) reload() }}>{roleOptions.map((x) => <option key={x} value={x}>{ROLE_LABELS[x]}</option>)}</select>) },
          { key: 'state', header: 'Account', render: (r) => (!r.activated_at ? <Badge tone="amber">Invited</Badge> : r.member_status === 'active' && r.is_active ? <Badge tone="green">Active</Badge> : <Badge tone="slate">Deactivated</Badge>) },
          { key: 'last', header: 'Last seen', hideOnMobile: true, render: (r) => fmtDateTime(r.last_seen_at) },
          { key: 'a', header: '', render: (r) => r.id !== profile.id && <span className="flex gap-1">{!r.activated_at && <Btn size="sm" onClick={() => run(() => resendInvite(r.email), { success: 'Invitation resent' })}>Resend invite</Btn>}
            <Btn size="sm" variant={r.member_status === 'active' ? 'danger-outline' : 'outline'} onClick={async () => { if (await run(() => setMemberStatus(r.id, r.member_status !== 'active'), { success: r.member_status === 'active' ? 'Access removed' : 'Access restored' })) reload() }}>{r.member_status === 'active' ? 'Deactivate' : 'Reactivate'}</Btn></span> }]} />
      {invite && <InviteModal onClose={() => setInvite(false)} onDone={reload} />}
    </>
  )
}

function Organisations() {
  const { data, loading, error, reload } = useQuery(() => listOrganizations(), [])
  const { busy, run } = useAction()
  const regions = useQuery(() => listRegions(), [])
  const [f, setF] = useState({ code: '', name: '', slug: '', region: '' })
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: k === 'code' ? e.target.value.toUpperCase() : e.target.value }))
  const ok = /^[A-Z0-9]{2,6}$/.test(f.code) && f.name.trim().length >= 2
  return (
    <div className="space-y-5">
      <Card><CardHeader title="New carrier organisation" subtitle="The code is used in references (e.g. ABC-SHP-2026-0001) and cannot be changed later." />
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (await run(() => createOrganization(f), { success: 'Organisation created' })) { setF({ code: '', name: '', slug: '', region: '' }); reload() } }}>
          <FormGrid><Field label="Code (2–6 letters/digits)" required value={f.code} onChange={set('code')} maxLength={6} /><Field label="Name" required value={f.name} onChange={set('name')} /><Field label="Public slug" hint="Optional, for ?carrier=slug" value={f.slug} onChange={set('slug')} /><Field as="select" label="Region" required placeholder="Select…" value={f.region} onChange={set('region')} options={(regions.data || []).map((r) => ({ value: r.code, label: `${r.name} (${r.currency_code})` }))} hint="Sets currency, units, tax, licence rules and labels." /></FormGrid>
          <Btn type="submit" variant="primary" loading={busy} disabled={!ok || !f.region}>Create organisation</Btn></form></Card>
      <DataTable caption="Organisations" rows={data} loading={loading} error={error} onRetry={reload} mobileTitle="name" rowKey="id" empty={<EmptyState title="No organisations" />}
        columns={[{ key: 'code', header: 'Code' }, { key: 'name', header: 'Name', render: (r) => <>{r.name}{r.is_intake && <Badge tone="blue" className="ml-2">Intake</Badge>}</> }, { key: 'slug', header: 'Slug' }, { key: 'region_code', header: 'Region', render: (r) => <select aria-label={`Region for ${r.name}`} value={r.region_code} onChange={async (e) => { if (window.confirm(`Change ${r.name} to region ${e.target.value}? Currency, tax, units and licence rules change immediately; existing invoices keep their own currency.`) && await run(() => updateOrganization(r.id, { region: e.target.value }), { success: 'Region changed. Reload to apply it everywhere.' })) { reload(); setTimeout(() => window.location.reload(), 800) } }}>{(regions.data || []).map((x) => <option key={x.code} value={x.code}>{x.code}</option>)}</select> },
          { key: 'status', header: 'Status', render: (r) => <Badge tone={r.status === 'active' ? 'green' : 'slate'}>{titleCase(r.status)}</Badge> },
          { key: 'a', header: '', render: (r) => <span className="flex gap-1">
            <Btn size="sm" onClick={async () => { if (await run(() => updateOrganization(r.id, { status: r.status === 'active' ? 'suspended' : 'active' }), { success: 'Status updated' })) reload() }}>{r.status === 'active' ? 'Suspend' : 'Activate'}</Btn>
            {!r.is_intake && r.status === 'active' && <Btn size="sm" onClick={async () => { if (await run(() => updateOrganization(r.id, { makeIntake: true }), { success: 'Now receives public quotes' })) reload() }}>Make intake</Btn>}</span> }]} />
    </div>
  )
}

const SECTIONS = {
  company: { title: 'Company (printed on documents)', fields: [['name', 'Company name'], ['address', 'Address'], ['email', 'Email'], ['phone', 'Phone'], ['tax_number', 'Tax number']] },
  finance: { title: 'Finance defaults', fields: [['payment_terms_days', 'Payment terms (days)', 'number'], ['payment_instructions', 'Payment instructions', 'textarea']] },
  operations: { title: 'Operations', fields: [['timezone', 'Time zone (IANA; blank = region default)'], ['gps_interval_seconds', 'GPS interval (s)', 'number'], ['gps_min_distance_m', 'GPS min distance (m)', 'number'], ['stale_gps_minutes', 'Stale GPS after (min)', 'number'], ['on_time_grace_minutes', 'On-time grace (min)', 'number'], ['min_trips_for_ranking', 'Min trips before ranking drivers', 'number'], ['missed_shift_after_minutes', 'Mark shift missed after (min)', 'number'], ['expiry_warning_days', 'Expiry warning (days)', 'number']] },
}
function SettingBlock({ k, value, onSaved }) {
  const { busy, run } = useAction()
  const [v, setV] = useState(value || {})
  const def = SECTIONS[k]
  const { region, idLabel } = useRegion()
  return (
    <Card><CardHeader title={def.title} />
      {k === 'finance' && <Alert tone="info" className="mb-3">Currency ({region?.currency_code || '—'}), tax label ({region?.tax_label || '—'}) and default tax rate ({region ? `${region.default_tax_rate}%` : '—'}) come from this organisation&apos;s region. A platform admin changes them under Regions.</Alert>}
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); const out = { ...v }; def.fields.forEach(([f, , t]) => { if (t === 'number' && out[f] !== '' && out[f] != null) out[f] = Number(out[f]) }); if (await run(() => saveSetting(k, out), { success: 'Settings saved' })) onSaved() }}>
        <FormGrid>{def.fields.map(([f, l, t]) => <Field key={f} label={k === 'company' && f === 'tax_number' ? `Tax number (${idLabel('tax_id', 'tax ID')})` : l} as={t === 'textarea' ? 'textarea' : 'input'} type={t === 'number' ? 'number' : 'text'} className={t === 'textarea' ? 'sm:col-span-2' : ''} value={v[f] ?? ''} onChange={(e) => setV({ ...v, [f]: e.target.value })} />)}</FormGrid>
        <Btn type="submit" variant="primary" loading={busy}>Save</Btn></form></Card>
  )
}
function Company() {
  const { data, error, reload } = useQuery(() => listSettings(), [])
  if (error) return <Alert tone="error">{error.message}</Alert>
  if (!data) return <p className="text-sm text-slate">Loading…</p>
  return <div className="space-y-5">{Object.keys(SECTIONS).map((k) => <SettingBlock key={k} k={k} value={data[k]} onSaved={reload} />)}</div>
}

function Audit() {
  const [table, setTable] = useState('')
  const { data, loading, error, reload } = useQuery(() => listAudit({ table: table || undefined, limit: 150 }), [table])
  return (
    <DataTable caption="Audit log" rows={data} loading={loading} error={error} onRetry={reload} mobileTitle="action" rowKey="id" empty={<EmptyState title="No audit entries" />}
      toolbar={<Field aria-label="Filter by table" placeholder="Filter by table name, e.g. shipments" value={table} onChange={(e) => setTable(e.target.value.trim())} className="w-72" />}
      columns={[{ key: 'created_at', header: 'When', render: (r) => fmtDateTime(r.created_at) }, { key: 'actor', header: 'Who', render: (r) => r.profiles?.full_name || r.actor_role || 'System' }, { key: 'action', header: 'Action', render: (r) => titleCase(r.action) },
        { key: 'table_name', header: 'Table' }, { key: 'record_id', header: 'Record', hideOnMobile: true, render: (r) => <span className="font-mono text-xs">{String(r.record_id || '').slice(0, 8)}</span> }, { key: 'reason', header: 'Reason', hideOnMobile: true }]} />
  )
}

export default function Settings() {
  const { can, role, isPlatformAdmin } = useAuth()
  const admin = role === 'operations_manager' || isPlatformAdmin
  const platform = isPlatformAdmin
  const tabs = [{ value: 'profile', label: 'My profile' }, ...(admin ? [{ value: 'users', label: 'Users & invitations' }, { value: 'company', label: 'Company & operations' }] : []), ...(can('integrations.manage') ? [{ value: 'integrations', label: 'Integrations' }] : []), ...(platform ? [{ value: 'orgs', label: 'Organisations' }, { value: 'regions', label: 'Regions' }] : []), ...(can('audit.view') ? [{ value: 'audit', label: 'Audit log' }] : [])]
  const [params] = useSearchParams()
  const [tab, setTab] = useState(params.get('tab') || 'profile')
  const toast = useToast()
  useEffect(() => {
    const q = params.get('qbo')
    if (q === 'connected') toast.success('QuickBooks connected')
    else if (q === 'error') toast.error(new Error(params.get('reason') === 'declined' ? 'QuickBooks access was not granted' : 'Could not connect QuickBooks. Try again, or ask your administrator to check the server setup.'))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'profile' && <Profile />}{tab === 'users' && admin && <Users />}{tab === 'company' && admin && <Company />}{tab === 'integrations' && can('integrations.manage') && <Integrations />}{tab === 'orgs' && platform && <Organisations />}{tab === 'regions' && platform && <RegionsAdmin />}{tab === 'audit' && <Audit />}
    </>
  )
}
