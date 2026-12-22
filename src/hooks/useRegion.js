import { useSyncExternalStore } from 'react'
import { getRegion, onRegionChange } from '../lib/region.js'
import { distanceUnit, weightUnit } from '../lib/units.js'

/** Active organisation's region + unit/label helpers. Re-renders when the organisation (hence region) changes. */
export function useRegion() {
  const region = useSyncExternalStore(onRegionChange, getRegion, getRegion)
  return {
    region,
    loaded: !!region,
    taxLabel: region?.tax_label || 'Tax',
    distanceUnit: distanceUnit(region?.distance_unit),
    weightUnit: weightUnit(region?.weight_unit),
    currency: region?.currency_code || null,
    taxCodes: region?.taxCodes || [],
    feature: (flag) => !!region?.features?.[flag],
    idLabel: (key, fallback) => region?.identifier_labels?.[key] || fallback,
  }
}
