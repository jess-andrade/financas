select set_config('request.jwt.claim.sub',(select id::text from auth.users where lower(email)='luiz.sntn@outlook.com'),true);
set local role authenticated;
select (financas.save_my_preferences('{}'::jsonb)).user_id=auth.uid() as saved_as_signed_in_user,
  (select count(*) from financas.user_preferences) as visible_profiles;
