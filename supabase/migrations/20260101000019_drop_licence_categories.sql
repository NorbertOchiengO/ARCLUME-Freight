-- ============================================================================
-- ARCLUME Freight LMS — 0019 drop licence_categories (Phase 2, part 5 of 5)
-- licence_classes (0017) is the source of truth; nothing in the database reads licence_categories any more
-- (check_assignment was moved in 0018). Kept as its own, last migration so the swap can be rolled back separately.
--
-- ROLLBACK: restore the backup, or recreate:
--   create table public.licence_categories (code text primary key, rank int not null, description text not null);
--   insert into public.licence_categories select code, rank, description from public.licence_classes where region_code = 'GB';
-- ============================================================================
do $$
begin
  if exists (select 1 from pg_depend d join pg_rewrite r on r.oid = d.objid join pg_class c on c.oid = r.ev_class
              where d.refobjid = 'public.licence_categories'::regclass and c.relkind = 'v') then
    raise exception 'A view still depends on licence_categories';
  end if;
  if exists (select 1 from pg_proc where prosrc like '%licence_categories%' and pronamespace in ('public'::regnamespace, 'app'::regnamespace)) then
    raise exception 'A function still references licence_categories';
  end if;
end $$;
drop table public.licence_categories;
