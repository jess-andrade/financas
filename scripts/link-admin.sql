-- Run after the administrator has created Luiz's account in Supabase Auth.
do $$
declare c uuid; u uuid;
begin
  select id into strict c from financas.companies where name in('Minha empresa','Luiz & Giovanni');
  select id into strict u from auth.users
    where lower(email)='luiz.sntn@outlook.com' and email_confirmed_at is not null and length(encrypted_password)>0;
  insert into financas.members(company_id,user_id,name,role)
    values(c,u,'Luiz','admin') on conflict(company_id,user_id) do nothing;
  if not exists(select 1 from financas.members where company_id=c and user_id=u and role in('admin','owner')) then
    raise exception 'Luiz já possui outro perfil. Revise o vínculo existente.';
  end if;
  update financas.professionals set user_id=u where company_id=c and name='Luiz' and user_id is distinct from u;
end $$;
