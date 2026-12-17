import { useState } from 'react'
import { Link } from 'react-router-dom'
import { sendPasswordReset } from '../../services/auth/authService.js'
import { Alert } from '../../components/app/primitives.jsx'
import Btn from '../../components/app/Btn.jsx'
import Field from '../../components/app/Field.jsx'
import AuthShell from './AuthShell.jsx'

export default function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr('')
    try { await sendPasswordReset(email); setSent(true) } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  return (
    <AuthShell title="Reset password" subtitle="We’ll email you a link to choose a new password." footer={<Link to="/login" className="underline">← Back to sign in</Link>}>
      {sent ? <Alert tone="success">If an account exists for <strong>{email}</strong>, a reset link is on its way. Check your inbox.</Alert> : (
        <form onSubmit={submit} className="space-y-4">
          {err && <Alert tone="error">{err}</Alert>}
          <Field label="Email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <Btn type="submit" variant="primary" size="lg" loading={busy} disabled={!email} className="w-full">Send reset link</Btn>
        </form>
      )}
    </AuthShell>
  )
}
