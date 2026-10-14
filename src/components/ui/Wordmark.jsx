/** Simple typographic wordmark. `tone="dark"` is for use on navy backgrounds. */
export default function Wordmark({ tone = 'light', className = '' }) {
  const dark = tone === 'dark'
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true" className="shrink-0">
        <rect width="32" height="32" rx="4" fill={dark ? '#F28C28' : '#14263D'} />
        <path
          d="M16 6 6.5 26h4.2l1.9-4.3h6.8l1.9 4.3h4.2L16 6Zm0 8.6 2.3 5.2h-4.6L16 14.6Z"
          fill={dark ? '#14263D' : '#F28C28'}
        />
      </svg>
      <span className="leading-none">
        <span className={`block text-[1.0625rem] font-extrabold tracking-[0.12em] ${dark ? 'text-white' : 'text-navy'}`}>
          ARCLUME
        </span>
        <span className="mt-1 block text-[0.625rem] font-semibold uppercase tracking-[0.34em] text-orange">Freight</span>
      </span>
    </span>
  )
}
