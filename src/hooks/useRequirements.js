import { useQuery } from './useQuery.js'
import { useRegion } from './useRegion.js'
import { listRequirements } from '../services/regions/regionService.js'

/** Compliance requirements of the active organisation's region, e.g. to show a "medical certificate expiry" field only where one is defined. */
export function useRequirements() {
  const { region } = useRegion()
  const q = useQuery(() => (region?.code ? listRequirements(region.code) : Promise.resolve([])), [region?.code])
  const rows = q.data || []
  return { rows, has: (valueColumn) => rows.some((r) => r.value_column === valueColumn), loading: q.loading }
}
