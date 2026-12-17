import { LoaderCircle } from 'lucide-react'
import { Link } from 'react-router-dom'

const variants = {
  primary: 'bg-orange text-navy hover:bg-orange-dark',
  secondary: 'bg-navy text-white hover:bg-navy-2',
  outline: 'border border-slate-300 bg-white text-navy hover:border-navy hover:bg-warm',
  ghost: 'text-navy hover:bg-navy/5',
  danger: 'bg-red-700 text-white hover:bg-red-800',
  'danger-outline': 'border border-red-300 bg-white text-red-700 hover:bg-red-50',
}
const sizes = { sm: 'min-h-9 px-3 text-sm', md: 'min-h-10 px-4 text-sm', lg: 'min-h-12 px-5 text-base', xl: 'min-h-14 px-6 text-lg' }

/** Compact application button. Renders <Link> when `to`, <a> when `href`, else <button>. */
export default function Btn({ variant = 'outline', size = 'md', icon: Icon, loading = false, to, href, className = '', children, disabled, type = 'button', ...rest }) {
  const cls = `inline-flex items-center justify-center gap-2 rounded-sm font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${variants[variant]} ${sizes[size]} ${className}`
  const inner = (
    <>
      {loading ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : Icon ? <Icon size={size === 'sm' ? 15 : 17} aria-hidden="true" /> : null}
      {children}
    </>
  )
  if (to) return <Link to={to} className={cls} {...rest}>{inner}</Link>
  if (href) return <a href={href} className={cls} {...rest}>{inner}</a>
  return <button type={type} className={cls} disabled={disabled || loading} {...rest}>{inner}</button>
}
