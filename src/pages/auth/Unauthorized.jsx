import { Link } from 'react-router-dom'
import { ShieldOff } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { homeForRole } from '../../services/auth/authService.js'
import { EmptyState } from '../../components/app/primitives.jsx'
import Btn from '../../components/app/Btn.jsx'

export default function Unauthorized() {
  const { role } = useAuth()
  return <EmptyState icon={ShieldOff} title="You don’t have access to this area" text="Your role doesn’t include this module. If you think that’s wrong, ask a Super Admin." action={<Btn variant="primary" to={homeForRole(role)}>Go to my dashboard</Btn>} />
}
export function NotFound() {
  return <div className="grid min-h-[60vh] place-items-center"><EmptyState title="Page not found" text="That address doesn’t exist." action={<Link to="/" className="font-semibold text-navy underline">Go home</Link>} /></div>
}
