import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { homeForRole, setPassword, signOut } from '../../services/auth/authService.js'
import { Alert, Spinner } from '../../components/app/primitives.jsx'
import Btn from '../../components/app/Btn.jsx'
import Field from '../../components/app/Field.jsx'
import AuthShell from './AuthShell.jsx'

/** Shared by /reset-password (recovery link) and /accept-invite (invitation link). Both arrive with a short-lived session in the URL. */
export default function SetPassword({ mode = 'reset' }) {
  const { session, loading, refreshProfile, profile } = useAuth()
  const nav = useNavigate()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [waited, setWaited] = useState(false)
  useEffect(() => { const t = setTimeout(() => setWaited(true), 2500); return () => clearTimeout(t) }, [])

  const invite = mode === 'invite'
  const first = mode === 'first'
  const problems = []
  if (pw && pw.length < 10) problems.push('Use at least 10 characters.')
  if (pw2 && pw !== pw2) problems.push('Passwords do not match.')
  const ready = pw.length >= 10 && pw === pw2

  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr('')
    try {
      await setPassword(pw)
      if (first) { await refreshProfile(); nav(homeForRole(profile?.role), { replace: true }) }
      else { await signOut(); nav('/login', { replace: true, state: { notice: invite ? 'Your account is active. Sign in with your new password.' : 'Password updated. Sign in with your new password.' } }) }
    } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }

  if (loading || (!session && !waited)) return <AuthShell title="One moment…"><div className="grid place-items-center py-6"><Spinner className="h-7 w-7" /></div></AuthShell>
  if (!session) return (
    <AuthShell title="Link expired" footer={<Link to="/login" className="underline">Back to sign in</Link>}>
      <Alert tone="warning">This {invite ? 'invitation' : 'reset'} link is invalid or has expired. {invite ? 'Ask your administrator to resend the invitation.' : <>Request a new one from <Link to="/forgot-password" className="underline">Forgot password</Link>.</>}</Alert>
    </AuthShell>
  )
  return (
    <AuthShell title={first ? 'Set your own password' : invite ? 'Welcome — set your password' : 'Choose a new password'} subtitle={first ? 'Your account requires you to choose a password before you continue.' : invite ? 'This activates your account.' : undefined}>
      <form onSubmit={submit} className="space-y-4">
        {err && <Alert tone="error">{err}</Alert>}
        <Field label="New password" type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} hint="At least 10 characters." />
        <Field label="Confirm password" type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} error={problems.find((p) => p.startsWith('Passwords'))} />
        <Btn type="submit" variant="primary" size="lg" loading={busy} disabled={!ready} className="w-full">{invite || first ? 'Activate account' : 'Save password'}</Btn>
      </form>
    </AuthShell>
  )
}
