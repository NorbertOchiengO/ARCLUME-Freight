import { ArrowRight } from 'lucide-react'

const base =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-sm px-6 text-[0.9375rem] font-semibold transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-70'

const variants = {
  // Orange is reserved for primary actions. Navy text keeps contrast above 4.5:1.
  primary: 'bg-orange text-navy hover:bg-orange-dark',
  secondary: 'bg-navy text-white hover:bg-navy-2',
  'outline-light': 'border border-white/35 text-white hover:border-white hover:bg-white/10',
  'outline-dark': 'border border-slate-300 text-navy hover:border-navy hover:bg-warm',
  'on-orange': 'bg-navy text-white hover:bg-navy-2',
}

/**
 * Renders an <a> when `href` is given, otherwise a <button>.
 * `arrow` adds a trailing arrow icon for navigational CTAs.
 */
export default function Button({ href, variant = 'primary', arrow = false, className = '', children, ...rest }) {
  const classes = `${base} ${variants[variant]} ${className}`
  const content = (
    <>
      {children}
      {arrow && <ArrowRight size={17} strokeWidth={2} aria-hidden="true" />}
    </>
  )

  if (href) {
    return (
      <a href={href} className={classes} {...rest}>
        {content}
      </a>
    )
  }
  return (
    <button type="button" className={classes} {...rest}>
      {content}
    </button>
  )
}
