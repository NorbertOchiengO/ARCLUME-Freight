import { Link } from 'react-router-dom'
import Wordmark from '../../components/ui/Wordmark.jsx'

export default function AuthShell({ title, subtitle, children, footer }) {
  return (
    <div className="grid min-h-screen place-items-center bg-navy px-4 py-10">
      <div className="w-full max-w-md">
        <Link to="/" aria-label="ARCLUME Freight home" className="mb-6 flex justify-center"><Wordmark tone="dark" height={52} /></Link>
        <main className="rounded-sm bg-white p-6 shadow-2xl sm:p-8">
          <h1 className="text-2xl font-extrabold text-navy">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-slate">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </main>
        {footer && <p className="mt-5 text-center text-sm text-white/70">{footer}</p>}
      </div>
    </div>
  )
}
