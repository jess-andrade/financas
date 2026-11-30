select
  (select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='financas' and c.relkind='r') as rls_on_all_tables,
  not has_schema_privilege('anon','financas','USAGE') as anonymous_blocked,
  (select exists(select 1 from storage.buckets where id='financas-avatars' and not public)) as private_avatar_bucket,
  (select exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='financas_own_avatar')) as avatar_policy,
  (select count(*) from financas.companies c join financas.members m on m.company_id=c.id join auth.users u on u.id=m.user_id
    where m.role='owner' and not m.password_pending and u.email_confirmed_at is not null and lower(u.email)='luiz.sntn@outlook.com') as luiz_owned_workspaces;
