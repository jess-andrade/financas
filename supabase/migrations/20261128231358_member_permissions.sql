create function financas.set_member_role(c uuid, member_id uuid, new_role text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform financas.lock_company(c);
  if c not in (select financas.my_companies(true)) then raise exception 'Apenas administradores podem alterar permissões.'; end if;
  if new_role not in ('admin','operator') then raise exception 'Perfil inválido.'; end if;
  if new_role='operator' and exists(select 1 from financas.members where company_id=c and user_id=member_id and role='admin')
    and not exists(select 1 from financas.members where company_id=c and user_id<>member_id and role='admin' and not password_pending) then
    raise exception 'Mantenha pelo menos um administrador com acesso ativo.';
  end if;
  update financas.members set role=new_role where company_id=c and user_id=member_id;
  if not found then raise exception 'Membro indisponível.'; end if;
end $$;
revoke execute on function financas.set_member_role(uuid,uuid,text) from public, anon;
grant execute on function financas.set_member_role(uuid,uuid,text) to authenticated;
notify pgrst, 'reload schema';
