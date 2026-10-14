const controlClasses =
  'block w-full rounded-sm border bg-white px-3.5 py-3 text-base text-ink placeholder:text-slate/70 transition-colors focus:border-navy-2 focus-visible:outline-offset-0'

/**
 * Label + control + hint + inline error, wired together with aria attributes.
 * Designed to receive React Hook Form's `register()` output as props, e.g.
 *   <FormField label="Email" error={errors.email?.message} {...register('email')} />
 * `as` selects the control: 'input' (default), 'textarea' or 'select'.
 */
export default function FormField({
  label,
  name,
  as = 'input',
  error,
  hint,
  optional = false,
  options = [],
  placeholder,
  className = '',
  ...rest
}) {
  const id = `field-${name}`
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined

  const shared = {
    id,
    name,
    'aria-invalid': error ? 'true' : 'false',
    'aria-describedby': describedBy,
    className: `${controlClasses} ${error ? 'border-red-600' : 'border-slate-300'}`,
    ...rest,
  }

  let control
  if (as === 'textarea') {
    control = <textarea rows={4} placeholder={placeholder} {...shared} />
  } else if (as === 'select') {
    control = (
      <select {...shared}>
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    )
  } else {
    control = <input placeholder={placeholder} {...shared} />
  }

  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 flex items-baseline gap-2 text-sm font-semibold text-navy">
        {label}
        {optional ? (
          <span className="text-xs font-normal text-slate">Optional</span>
        ) : (
          <span aria-hidden="true" className="text-red-700">
            *
          </span>
        )}
      </label>
      {control}
      {hint && (
        <p id={hintId} className="mt-1.5 text-xs text-slate">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-1.5 text-sm font-medium text-red-700">
          {error}
        </p>
      )}
    </div>
  )
}
