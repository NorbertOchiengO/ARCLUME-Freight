import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { homeForRole } from '../../services/auth/authService.js'
import { Alert } from '../../components/app/primitives.jsx'
import Btn from '../../components/app/Btn.jsx'
import Field from '../../components/app/Field.jsx'
import AuthShell from './AuthShell.jsx'

export default function Login() {
  const { signIn, session, profile, role, loading, error: authError, configured } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  if (!loading && session && profile) {
    const from = loc.state?.from
    const home = homeForRole(role)
    return <Navigate to={from && from.startsWith(home) ? from : home} replace />
  }

  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true)
    try { await signIn(email, password); nav(loc.state?.from || '/', { replace: true }) } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  return (
    <AuthShell title="Sign in" subtitle="Staff and drivers. Accounts are created by invitation only." footer={<Link to="/" className="underline">← Back to website</Link>}>
      {!configured && <Alert tone="warning" className="mb-4" title="Backend not configured">Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (see .env.example) and restart.</Alert>}
      {loc.state?.notice && !err && <Alert tone="success" className="mb-4">{loc.state.notice}</Alert>}
      {(err || authError) && <Alert tone="error" className="mb-4">{err || authError}</Alert>}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <Btn type="submit" variant="primary" size="lg" loading={busy} disabled={!email || !password || !configured} className="w-full">Sign in</Btn>
      </form>
      <p className="mt-4 text-center text-sm"><Link to="/forgot-password" className="font-medium text-navy-2 underline">Forgot your password?</Link></p>
    </AuthShell>
  )
}
