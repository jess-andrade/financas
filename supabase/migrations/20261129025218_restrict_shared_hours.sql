create function financas.keep_routine_hours_private() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is not null and exists(select 1 from financas.routine where company_id=new.company_id) then
    raise exception 'Registre a jornada no espaço pessoal. Compartilhe somente o total.' using errcode='42501';
  end if;
  return new;
end $$;
revoke execute on function financas.keep_routine_hours_private() from public,anon;
create trigger keep_routine_hours_private before insert or update on financas.work_entries
  for each row execute function financas.keep_routine_hours_private();
notify pgrst,'reload schema';
