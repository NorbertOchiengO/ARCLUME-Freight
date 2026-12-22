import { from, rpc, unwrap } from '../supabase/helpers.js'

// Region reference data is GLOBAL (not per organisation), so plain from() is used on purpose.
export async function listRegions() {
  const [regions, taxCodes] = await Promise.all([
    unwrap(from('region_profiles').select('*').order('name')),
    unwrap(from('tax_codes').select('*').order('region_code').order('code')),
  ])
  return regions.map((r) => ({ ...r, taxCodes: taxCodes.filter((t) => t.region_code === r.code) }))
}
export const updateRegion = (code, patch) => rpc('update_region_profile', { p_code: code, p_patch: patch })
export const setRegionVerified = (code, verified) => rpc('set_region_verified', { p_code: code, p_verified: verified })
export const saveTaxCode = (t) => rpc('save_tax_code', { p_region: t.region_code, p_code: t.code, p_label: t.label, p_rate: Number(t.rate), p_kind: t.kind, p_verified: !!t.verified, p_note: t.source_note || null })

export const listLicenceClasses = (regionCode) => unwrap(from('licence_classes').select('*').eq('region_code', regionCode).order('rank'))
export const saveLicenceClass = (c) => unwrap(from('licence_classes').upsert({ region_code: c.region_code, code: c.code, rank: Number(c.rank), description: c.description, verified: !!c.verified, source_note: c.source_note || null }, { onConflict: 'region_code,code' }))
export const deleteLicenceClass = (regionCode, code) => unwrap(from('licence_classes').delete().eq('region_code', regionCode).eq('code', code))

export const listRequirements = (regionCode) => unwrap(from('compliance_requirements').select('*').eq('region_code', regionCode).order('subject_type').order('sort_order'))
export const saveRequirement = (r) => unwrap(from('compliance_requirements').update({
  label: r.label, requires_expiry: r.requires_expiry, blocks_assignment_if_missing_or_expired: r.blocks_assignment_if_missing_or_expired,
  missing_is_blocker: r.missing_is_blocker, verified: !!r.verified, source_note: r.source_note || null,
}).eq('region_code', r.region_code).eq('subject_type', r.subject_type).eq('requirement_code', r.requirement_code))

export const listEquipmentTypes = () => unwrap(from('vehicle_equipment_types').select('*').order('sort_order'))
