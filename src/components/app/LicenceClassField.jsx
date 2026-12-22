import Field from './Field.jsx'
import { useQuery } from '../../hooks/useQuery.js'
import { useRegion } from '../../hooks/useRegion.js'
import { listLicenceCategories } from '../../services/drivers/driversService.js'

/** Licence class picker fed by the region's licence_classes. A region without classes gets a free-text box (and dispatch will say it cannot compare classes). */
export default function LicenceClassField({ label = 'Licence class', value, onChange, required, placeholder = 'Select…', ...rest }) {
  const { region } = useRegion()
  const { data: cats, loading } = useQuery(() => listLicenceCategories(region?.code), [region?.code])
  if (!loading && (cats || []).length === 0) {
    return <Field label={label} required={required} value={value || ''} onChange={onChange} hint="No licence classes are defined for this region, so dispatch cannot compare it with a vehicle's requirement." {...rest} />
  }
  return <Field as="select" label={label} required={required} value={value || ''} onChange={onChange} placeholder={placeholder}
    options={(cats || []).map((c) => ({ value: c.code, label: `${c.code} — ${c.description}${c.verified ? '' : ' (unverified)'}` }))} {...rest} />
}
