select
  exists(select 1 from auth.users where lower(email)='luiz.sntn@outlook.com') as auth_user_exists,
  exists(select 1 from auth.users where lower(email)='luiz.sntn@outlook.com' and email_confirmed_at is not null) as email_confirmed,
  exists(select 1 from auth.users where lower(email)='luiz.sntn@outlook.com' and length(encrypted_password)>0) as password_set,
  exists(select 1 from auth.users where lower(email)='luiz.sntn@outlook.com' and banned_until>now()) as account_banned,
  exists(select 1 from auth.identities i join auth.users u on u.id=i.user_id
    where lower(u.email)='luiz.sntn@outlook.com' and i.provider='email') as email_identity_exists,
  exists(select 1 from financas.members m join auth.users u on u.id=m.user_id
    where lower(u.email)='luiz.sntn@outlook.com' and m.role in('admin','owner')) as admin_linked,
  exists(select 1 from financas.members m join auth.users u on u.id=m.user_id
    where lower(u.email)='luiz.sntn@outlook.com' and m.password_pending) as first_password_change_required,
  (select count(*) from financas.professionals where name='Luiz') as professional_records,
  (select count(*) from financas.professionals where name='Luiz' and user_id is not null) as linked_professionals,
  has_schema_privilege('authenticated','financas','USAGE') as authenticated_schema_usage,
  has_schema_privilege('anon','financas','USAGE') as anonymous_schema_usage,
  (select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='financas' and c.relkind='r') as rls_on_all_tables;
