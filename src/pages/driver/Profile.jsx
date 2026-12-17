import { useEffect, useState } from 'react'
import { LogOut } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { useToast } from '../../contexts/ToastContext.jsx'
import { useDriverBundle } from '../../hooks/useDriverBundle.js'
import { updateOwnProfile } from '../../services/auth/authService.js'
import { uploadOwn } from '../../services/supabase/storage.js'
import { clearOfflineData, onQueueChange, queue } from '../../services/offline/queue.js'
import { fmtDate } from '../../lib/format.js'
import { Alert, Avatar, Btn, Card, Field } from '../../components/app/index.js'
import { Big, Row, Section } from './ui.jsx'

function SyncIssues() {
  const [items, setItems] = useState([])
  const toast = useToast()
  useEffect(() => { let live = true; const load = () => queue.list().then((x) => live && setItems(x)); load(); const off = onQueueChange(load); return () => { live = false; off() } }, [])
  if (!items.length) return <p className="text-sm text-slate">Everything is synced.</p>
  return (
    <ul className="space-y-2">{items.map((i) => (
      <li key={i.id} className="rounded-sm border border-line bg-white p-3 text-sm">
        <p className="font-semibold text-navy">{i.label || i.name}</p>
        <p className={i.status === 'failed' ? 'text-red-800' : 'text-slate'}>{i.status === 'failed' ? `Could not be saved: ${i.error}` : 'Waiting to sync'}</p>
        <div className="mt-2 flex gap-2">{i.status === 'failed' && <Btn size="sm" onClick={async () => { await queue.retry(i.id); queue.flush().catch(() => {}) }}>Retry</Btn>}
          <Btn size="sm" variant="danger-outline" onClick={async () => { if (window.confirm('Discard this saved change? It will never reach dispatch.')) { await queue.remove(i.id); toast.info('Discarded') } }}>Discard</Btn></div>
      </li>))}</ul>
  )
}

export default function Profile() {
  const { profile, setProfile, signOut } = useAuth()
  const toast = useToast()
  const b = useDriverBundle()
  const [phone, setPhone] = useState(profile.phone || '')
  const [busy, setBusy] = useState(false)
  const d = b.data?.driver
  async function savePhone() { setBusy(true); try { setProfile(await updateOwnProfile(profile.id, { full_name: profile.full_name, phone, avatar_path: profile.avatar_path })); toast.success('Saved') } catch (e) { toast.error(e) } finally { setBusy(false) } }
  async function avatar(e) {
    const file = e.target.files[0]; if (!file) return
    try { const path = await uploadOwn('avatars', profile.id, file, { name: 'avatar' }); setProfile(await updateOwnProfile(profile.id, { full_name: profile.full_name, phone: profile.phone, avatar_path: path })); toast.success('Photo updated') } catch (x) { toast.error(x) }
  }
  async function out() {
    const pending = (await queue.list()).length
    if (pending && !window.confirm(`${pending} change(s) have not synced yet. Signing out keeps them on this device, but they only send when you sign in again. Continue?`)) return
    await signOut()
  }
  return (
    <>
      <Big>Me</Big>
      <Card className="mb-6"><div className="flex items-center gap-4"><Avatar name={profile.full_name} size={64} /><div><p className="text-lg font-bold text-navy">{profile.full_name}</p><p className="text-sm text-slate">{profile.email}</p>{d && <p className="text-sm text-slate">{d.driver_code}</p>}</div></div>
        <label className="mt-4 block text-sm font-semibold text-navy">Profile photo<input type="file" accept="image/*" onChange={avatar} className="mt-1 block w-full text-sm" /></label>
        <div className="mt-4 flex items-end gap-2"><Field label="Phone" type="tel" className="flex-1" value={phone} onChange={(e) => setPhone(e.target.value)} /><Btn loading={busy} disabled={phone === (profile.phone || '')} onClick={savePhone}>Save</Btn></div></Card>
      {d && <Section title="Licence & employment"><Card><Row label="Licence number" value={d.licence_number} /><Row label="Category" value={d.licence_category} /><Row label="Expires" value={fmtDate(d.licence_expiry)} /><Row label="Employment" value={d.employment_status} /><Row label="Emergency contact" value={[d.emergency_contact_name, d.emergency_contact_phone].filter(Boolean).join(' · ')} /><p className="mt-2 text-xs text-slate">To change these, contact your administrator.</p></Card></Section>}
      <Section title="Sync status"><SyncIssues /></Section>
      <Section title="More"><div className="grid gap-2"><Btn to="/driver/attendance">Attendance</Btn><Btn to="/driver/expenses">Expenses</Btn></div></Section>
      <Alert className="mb-4" title="Install this app">On your phone browser menu choose “Add to Home screen” for faster access. Location is only used during an active journey and for clock-in.</Alert>
      <Btn size="lg" icon={LogOut} className="w-full" onClick={out}>Sign out</Btn>
      <button type="button" className="mt-4 w-full text-center text-xs text-slate underline" onClick={async () => { if (window.confirm('Remove cached runs and ALL unsynced changes from this device?')) { await clearOfflineData(); toast.info('Device data cleared') } }}>Clear data stored on this device</button>
    </>
  )
}
