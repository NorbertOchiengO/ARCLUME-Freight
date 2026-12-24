-- ============================================================================
-- ARCLUME Freight LMS — 0025 truck-routing coverage flag (Phase 3c)
-- region_profiles.features.here_truck_restrictions: how much truck-restriction data HERE documents for the region.
--   'full'  = listed under HERE's full truck-restriction coverage; 'none' = not listed; absent = unknown.
-- Source: HERE Routing API v8 "truck routing coverage" page, read during Phase 3. It is vendor data that changes: edit it in Settings → Regions.
-- Kenya is NOT on that list, so routes there are computed WITHOUT truck restrictions and the UI says so.
-- ROLLBACK: update public.region_profiles set features = features - 'here_truck_restrictions';
-- ============================================================================
update public.region_profiles set features = features || '{"here_truck_restrictions": "full"}'::jsonb where code in ('GB', 'US');
update public.region_profiles set features = features || '{"here_truck_restrictions": "none"}'::jsonb where code = 'KE';
