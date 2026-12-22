-- Shared helpers (t.login / t.ok / t.fails ...) for the DB test files. Included with \ir.
\pset pager off
set client_min_messages = notice;
drop schema if exists t cascade;
create schema t;
create table t.results (label text, ok boolean);
grant usage on schema t to public;
grant all on t.results to public;

create function t.login(p_email text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', coalesce((select id::text from public.profiles where email = p_email), ''), false);
  execute 'set role authenticated';
end $$;
create function t.anon() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.jwt.claim.sub', '', false); execute 'set role anon'; end $$;
create function t.root() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create function t.ok(p_label text, p_cond boolean) returns void language plpgsql as $$
begin
  insert into t.results values (p_label, coalesce(p_cond, false));
  raise notice '% %', case when coalesce(p_cond, false) then 'PASS ' else 'FAIL ' end, p_label;
end $$;
create function t.fails(p_label text, p_stmt text) returns void language plpgsql as $$
begin
  begin
    execute p_stmt;
    insert into t.results values (p_label, false); raise notice 'FAIL  % (statement succeeded but should have been refused)', p_label;
  exception when others then
    insert into t.results values (p_label, true); raise notice 'PASS  % [%]', p_label, left(sqlerrm, 100);
  end;
end $$;
create function t.noeffect(p_label text, p_stmt text) returns void language plpgsql as $$
declare n int;
begin
  begin
    execute p_stmt; get diagnostics n = row_count;
    insert into t.results values (p_label, n = 0); raise notice '% % (rows affected: %)', case when n = 0 then 'PASS ' else 'FAIL ' end, p_label, n;
  exception when others then
    insert into t.results values (p_label, true); raise notice 'PASS  % [%]', p_label, left(sqlerrm, 100);
  end;
end $$;
create function t.affects1(p_label text, p_stmt text) returns void language plpgsql as $$
declare n int;
begin
  execute p_stmt; get diagnostics n = row_count;
  insert into t.results values (p_label, n = 1); raise notice '% % (rows affected: %)', case when n = 1 then 'PASS ' else 'FAIL ' end, p_label, n;
exception when others then insert into t.results values (p_label, false); raise notice 'FAIL  % [%]', p_label, sqlerrm;
end $$;
create function t.succeeds(p_label text, p_stmt text) returns void language plpgsql as $$
begin
  execute p_stmt; insert into t.results values (p_label, true); raise notice 'PASS  %', p_label;
exception when others then insert into t.results values (p_label, false); raise notice 'FAIL  % [%]', p_label, sqlerrm;
end $$;
create function t.uid(p_email text) returns uuid language sql stable security definer as $$ select id from public.profiles where email = p_email $$;
grant execute on all functions in schema t to public;
