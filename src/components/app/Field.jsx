import { useId } from 'react'

const control = 'block w-full rounded-sm border bg-white px-3 py-2 text-sm text-ink placeholder:text-slate/70 transition-colors focus:border-navy-2 focus-visible:outline-offset-0 disabled:bg-slate-50 disabled:text-slate'

/**
 * Accessible labelled control. Works controlled (value/onChange) or with React Hook Form (`{...register('x')}`).
 * `as`: 'input' | 'select' | 'textarea'. For selects pass `options=[{value,label}]` or strings.
 */
export default function Field({ label, as = 'input', error, hint, required = false, options = [], placeholder, className = '', children, id: idProp, ...rest }) {
  const auto = useId()
  const id = idProp || `f-${auto}`
  const describedBy = [hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(' ') || undefined
  const shared = { id, 'aria-invalid': error ? 'true' : 'false', 'aria-describedby': describedBy, 'aria-required': required || undefined, className: `${control} ${error ? 'border-red-600' : 'border-slate-300'}`, ...rest }
  let el
  if (as === 'textarea') el = <textarea rows={3} placeholder={placeholder} {...shared} />
  else if (as === 'select') {
    el = (
      <select {...shared}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => { const v = typeof o === 'object' ? o.value : o; const l = typeof o === 'object' ? o.label : o; return <option key={v} value={v} disabled={o.disabled}>{l}</option> })}
        {children}
      </select>
    )
  } else el = <input placeholder={placeholder} {...shared} />
  return (
    <div className={className}>
      {label && <label htmlFor={id} className="mb-1.5 flex items-baseline gap-1.5 text-sm font-semibold text-navy">{label}{required && <span aria-hidden="true" className="text-red-700">*</span>}</label>}
      {el}
      {hint && <p id={`${id}-hint`} className="mt-1 text-xs text-slate">{hint}</p>}
      {error && <p id={`${id}-err`} className="mt-1 text-xs font-medium text-red-700">{error}</p>}
    </div>
  )
}

export function Checkbox({ label, hint, className = '', ...rest }) {
  const id = useId()
  return (
    <div className={className}>
      <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 text-sm text-ink">
        <input id={id} type="checkbox" className="mt-0.5 h-4 w-4 rounded-sm border-slate-300 accent-orange" {...rest} />
        <span><span className="font-medium">{label}</span>{hint && <span className="block text-xs text-slate">{hint}</span>}</span>
      </label>
    </div>
  )
}

export function FormGrid({ children, cols = 2, className = '' }) {
  return <div className={`grid gap-4 ${cols === 3 ? 'sm:grid-cols-3' : cols === 1 ? '' : 'sm:grid-cols-2'} ${className}`}>{children}</div>
}
