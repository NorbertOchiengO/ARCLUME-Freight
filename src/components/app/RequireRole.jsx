import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { homeForRole } from '../../services/auth/authService.js'
import { Spinner } from './primitives.jsx'

/** Route guard. UX only — the database enforces access regardless. */
export default function RequireRole({ roles, permission, children }) {
  const { loading, session, profile, role, can } = useAuth()
  const loc = useLocation()
  if (loading) return <div className="grid min-h-screen place-items-center"><Spinner className="h-8 w-8" /></div>
  if (!session || !profile) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />
  if (session.user?.user_metadata?.must_change_password) return <Navigate to="/change-password" replace />
  if (roles && !roles.includes(role)) return <Navigate to={homeForRole(role)} replace />
  if (permission && !can(permission) && !can(permission.replace('.view', '.manage'))) return <Navigate to="/admin/unauthorized" replace />
  return children
}
