select
  (select array_agg(tablename order by tablename) from pg_tables where schemaname='financas') as tables,
  (select count(*) from financas.companies) as companies,
  (select count(*) from financas.cash) as cash_entries,
  (select count(*) from financas.reserve_moves) as reserve_entries,
  (select count(*) from financas.members) as members,
  (select count(*) from financas.titles) as titles,
  (select round(sum(amount)/12,2) from financas.recurring where direction='out' and every_months=12) as annual_monthly_provision,
  (select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='financas' and c.relkind='r') as tables_have_rls,
  has_schema_privilege('anon','financas','USAGE') as anon_has_schema_access;
