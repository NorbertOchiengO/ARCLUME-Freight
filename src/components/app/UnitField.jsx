import { useEffect, useRef, useState } from 'react'
import Field from './Field.jsx'
import { useRegion } from '../../hooks/useRegion.js'
import { displayToKg, displayToKm, kgToDisplay, kmToDisplay } from '../../lib/units.js'

/**
 * Number input for a distance or weight. The PARENT holds the stored metric value (km / kg, as a string or number);
 * the person sees and types the region's unit. `kind`: 'distance' | 'weight'. The unit is appended to the label.
 */
export default function UnitField({ kind, label, value, onChange, ...rest }) {
  const { distanceUnit, weightUnit } = useRegion()
  const unit = kind === 'distance' ? distanceUnit : weightUnit
  const toDisplay = kind === 'distance' ? kmToDisplay : kgToDisplay
  const toStored = kind === 'distance' ? displayToKm : displayToKg
  const fmt = (v) => { const d = toDisplay(v, unit, 2); return d === null ? '' : String(d) }
  const [text, setText] = useState(() => fmt(value))
  const last = useRef(value)
  // external change (form reset, record loaded, unit switched) -> refresh the text; our own edits are left alone
  useEffect(() => {
    if (String(value ?? '') !== String(last.current ?? '')) { last.current = value; setText(fmt(value)) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  useEffect(() => { setText(fmt(last.current)) /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [unit])
  return (
    <Field
      {...rest}
      label={label ? `${label} (${unit})` : undefined}
      type="number"
      step={rest.step || 'any'}
      value={text}
      onChange={(e) => {
        const t = e.target.value
        setText(t)
        const stored = toStored(t, unit)
        last.current = stored === null ? '' : stored
        onChange(stored === null ? '' : stored)
      }}
    />
  )
}
