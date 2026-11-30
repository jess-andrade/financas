select set_config('request.jwt.claim.sub',(
  select id::text from auth.users where lower(email)='luiz.sntn@outlook.com'
),true);
set local role authenticated;
select current_user,
  (select count(*) from financas.companies) as visible_workspaces,
  (select count(*) from financas.history_entries) as visible_history_entries,
  (select count(*) from financas.companies c where c.kind='personal' and c.id in(select financas.my_companies(true))) as personal_admin_scope;
