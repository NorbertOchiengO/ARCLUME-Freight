/**
 * Eyebrow + h2 + optional supporting text. `tone="dark"` is for navy sections.
 * Pass `id` so the parent <section> can use aria-labelledby.
 */
export default function SectionHeading({ id, eyebrow, title, text, tone = 'light', className = '' }) {
  const dark = tone === 'dark'
  return (
    <div className={`max-w-2xl ${className}`}>
      <p
        className={`flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.16em] ${
          dark ? 'text-orange' : 'text-navy-2'
        }`}
      >
        <span aria-hidden="true" className="h-0.5 w-6 bg-orange" />
        {eyebrow}
      </p>
      <h2
        id={id}
        className={`mt-4 text-balance text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl ${
          dark ? 'text-white' : 'text-navy'
        }`}
      >
        {title}
      </h2>
      {text && (
        <p className={`mt-4 max-w-xl text-base leading-relaxed sm:text-lg ${dark ? 'text-slate-300' : 'text-slate'}`}>
          {text}
        </p>
      )}
    </div>
  )
}
