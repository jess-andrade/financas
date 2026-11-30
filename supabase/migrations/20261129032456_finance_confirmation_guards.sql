create function financas.guard_aggregate_contribution() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.correction_id is null and exists(
    select 1 from financas.routine_contributions r where r.company_id=new.company_id and r.month=new.month
      and r.reserve_id=new.reserve_id and r.cancelled_at is null
  ) then raise exception 'Caixinha com contribuições individuais. Confira pela contabilidade mensal.'; end if;
  return new;
end $$;
revoke execute on function financas.guard_aggregate_contribution() from public,anon;
create trigger reject_aggregate_contribution before insert or update on financas.routine_deposits
  for each row execute function financas.guard_aggregate_contribution();

create function financas.register_annual_withdrawal(c uuid,box uuid,year_ref integer,value numeric,posted date,reason text default '')
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if c not in(select financas.writable_companies()) then raise exception 'Acesso negado.' using errcode='42501'; end if;
  perform financas.lock_company(c);
  if exists(select 1 from financas.routine_withdrawals where company_id=c and reserve_id=box and contribution_year=year_ref) then return false; end if;
  perform financas.confirm_annual_withdrawal(c,box,year_ref,value,posted,reason);
  return true;
end $$;
revoke execute on function financas.register_annual_withdrawal(uuid,uuid,integer,numeric,date,text) from public,anon;
grant execute on function financas.register_annual_withdrawal(uuid,uuid,integer,numeric,date,text) to authenticated;
