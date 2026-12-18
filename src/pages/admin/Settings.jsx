import { useState } from 'react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useAction } from '../../hooks/useAction.js'
import { inviteUser, resendInvite, setPassword, updateOwnProfile } from '../../services/auth/authService.js'
import { listAudit, listSettings, listStaff, saveSetting, setActive, setRole } from '../../services/settings/settingsService.js'
import { fmtDateTime, titleCase } from '../../lib/format.js'
import { ROLE_LABELS } from '../../lib/status.js'
import { Alert, Badge, Btn, Card, CardHeader, DataTable, EmptyState, Field, FormGrid, Modal, PageHeader, Tabs } from '../../components/app/index.js'

const STAFF = ['super_admin', 'operations_manager', 'dispatcher', 'finance_officer']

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
  const [f, setF] = useState({ email: '', full_name: '', role: 'dispatcher' })
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const ok = /^\S+@\S+\.\S+$/.test(f.email) && f.full_name.trim().length >= 2
  return (
    <Modal open onClose={onClose} size="sm" title="Invite staff member" footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" type="submit" form="inv-staff" loading={busy} disabled={!ok}>Send invitation</Btn></>}>
      <form id="inv-staff" className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (await run(() => inviteUser(f), { success: (r) => `Account created for ${f.email}. Temporary password: ${r?.temporary_password || 'Password123!'} (they must change it at first sign-in)` })) { onDone(); onClose() } }}>
        <Field label="Full name" required value={f.full_name} onChange={set('full_name')} /><Field label="Email" type="email" required value={f.email} onChange={set('email')} />
        <Field as="select" label="Role" value={f.role} onChange={set('role')} options={STAFF.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} hint="Drivers are invited from the Drivers page." />
      </form>
    </Modal>
  )
}

function Users() {
  const { profile } = useAuth()
  const { data, loading, error, reload } = useQuery(() => listStaff(), [])
  const { run } = useAction()
  const [invite, setInvite] = useState(false)
  return (
    <>
      <div className="mb-4 flex justify-end"><Btn variant="primary" onClick={() => setInvite(true)}>Invite staff member</Btn></div>
      <DataTable caption="Users" rows={data} loading={loading} error={error} onRetry={reload} mobileTitle="full_name" empty={<EmptyState title="No users" />}
        columns={[{ key: 'full_name', header: 'Name', render: (r) => <>{r.full_name || '—'}<span className="block text-xs text-slate">{r.email}</span></> },
          { key: 'role', header: 'Role', render: (r) => (r.id === profile.id || r.role === 'driver' ? ROLE_LABELS[r.role] : <select aria-label={`Role for ${r.full_name}`} value={r.role} onChange={async (e) => { if (await run(() => setRole(r.id, e.target.value), { success: 'Role updated' })) reload() }} className="rounded-sm border border-slate-300 bg-white px-2 py-1 text-sm">{STAFF.map((x) => <option key={x} value={x}>{ROLE_LABELS[x]}</option>)}</select>) },
          { key: 'state', header: 'Account', render: (r) => (!r.activated_at ? <Badge tone="amber">Invited</Badge> : r.is_active ? <Badge tone="green">Active</Badge> : <Badge tone="slate">Deactivated</Badge>) },
          { key: 'last', header: 'Last seen', hideOnMobile: true, render: (r) => fmtDateTime(r.last_seen_at) },
          { key: 'a', header: '', render: (r) => r.id !== profile.id && <span className="flex gap-1">{!r.activated_at && <Btn size="sm" onClick={() => run(() => resendInvite(r.email), { success: 'Temporary password reset to Password123!' })}>Resend</Btn>}
            <Btn size="sm" variant={r.is_active ? 'danger-outline' : 'outline'} onClick={async () => { if (await run(() => setActive(r.id, !r.is_active), { success: r.is_active ? 'Account deactivated' : 'Account reactivated' })) reload() }}>{r.is_active ? 'Deactivate' : 'Reactivate'}</Btn></span> }]} />
      {invite && <InviteModal onClose={() => setInvite(false)} onDone={reload} />}
    </>
  )
}

const SECTIONS = {
  company: { title: 'Company (printed on documents)', fields: [['name', 'Company name'], ['address', 'Address'], ['email', 'Email'], ['phone', 'Phone'], ['tax_number', 'Tax / VAT number']] },
  finance: { title: 'Finance defaults', fields: [['currency', 'Currency (ISO)'], ['default_vat_rate', 'Default VAT %', 'number'], ['payment_terms_days', 'Payment terms (days)', 'number'], ['payment_instructions', 'Payment instructions', 'textarea']] },
  operations: { title: 'Operations', fields: [['timezone', 'Time zone'], ['gps_interval_seconds', 'GPS interval (s)', 'number'], ['gps_min_distance_m', 'GPS min distance (m)', 'number'], ['stale_gps_minutes', 'Stale GPS after (min)', 'number'], ['on_time_grace_minutes', 'On-time grace (min)', 'number'], ['min_trips_for_ranking', 'Min trips before ranking drivers', 'number'], ['missed_shift_after_minutes', 'Mark shift missed after (min)', 'number'], ['expiry_warning_days', 'Expiry warning (days)', 'number']] },
}
function SettingBlock({ k, value, onSaved }) {
  const { busy, run } = useAction()
  const [v, setV] = useState(value || {})
  const def = SECTIONS[k]
  return (
    <Card><CardHeader title={def.title} />
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); const out = { ...v }; def.fields.forEach(([f, , t]) => { if (t === 'number' && out[f] !== '' && out[f] != null) out[f] = Number(out[f]) }); if (await run(() => saveSetting(k, out), { success: 'Settings saved' })) onSaved() }}>
        <FormGrid>{def.fields.map(([f, l, t]) => <Field key={f} label={l} as={t === 'textarea' ? 'textarea' : 'input'} type={t === 'number' ? 'number' : 'text'} className={t === 'textarea' ? 'sm:col-span-2' : ''} value={v[f] ?? ''} onChange={(e) => setV({ ...v, [f]: e.target.value })} />)}</FormGrid>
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
  const { can, role } = useAuth()
  const admin = role === 'super_admin'
  const tabs = [{ value: 'profile', label: 'My profile' }, ...(admin ? [{ value: 'users', label: 'Users & invitations' }, { value: 'company', label: 'Company & operations' }] : []), ...(can('audit.view') ? [{ value: 'audit', label: 'Audit log' }] : [])]
  const [tab, setTab] = useState('profile')
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'profile' && <Profile />}{tab === 'users' && admin && <Users />}{tab === 'company' && admin && <Company />}{tab === 'audit' && <Audit />}
    </>
  )
}
