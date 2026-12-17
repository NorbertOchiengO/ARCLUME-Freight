import { Link } from 'react-router-dom'
import { Truck } from 'lucide-react'

export default function AuthShell({ title, subtitle, children, footer }) {
  return (
    <div className="grid min-h-screen place-items-center bg-navy px-4 py-10">
      <div className="w-full max-w-md">
        <Link to="/" className="mb-6 flex items-center justify-center gap-2.5 text-xl font-extrabold tracking-tight text-white"><span className="grid h-9 w-9 place-items-center rounded-sm bg-orange text-navy"><Truck size={20} /></span>ARCLUME Freight</Link>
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
