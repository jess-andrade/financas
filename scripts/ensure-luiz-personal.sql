do $$ declare u uuid; begin
  select m.user_id into strict u from financas.members m join financas.companies c on c.id=m.company_id
    join auth.users a on a.id=m.user_id
    where c.name='Luiz & Giovanni' and c.kind='shared' and m.role='owner'
      and not m.password_pending and lower(a.email)='luiz.sntn@outlook.com';
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform financas.ensure_personal_workspace();
end $$;
