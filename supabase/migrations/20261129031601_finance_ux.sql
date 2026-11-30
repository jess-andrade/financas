alter table financas.reminders add column start_time time, add column all_day boolean not null default true,
  add column description text not null default '' check(length(description)<=2000),
  add column color text not null default '#8bb6ff' check(color~'^#[0-9a-fA-F]{6}$'),
  add column repeat_rule text not null default 'none' check(repeat_rule in('none','daily','weekly','monthly')),
  add column revision integer not null default 1;
alter table financas.reminders add constraint reminder_time check(all_day or start_time is not null);
grant update(start_time,all_day,description,color,repeat_rule),delete on financas.reminders to authenticated;
create policy reminders_delete on financas.reminders for delete to authenticated using(company_id in(select financas.writable_companies()));
create function financas.bump_reminder_version() returns trigger language plpgsql set search_path='' as $$
begin new.revision:=old.revision+1; return new; end $$;
revoke execute on function financas.bump_reminder_version() from public,anon;
create trigger bump_reminder_version before update on financas.reminders for each row execute function financas.bump_reminder_version();
create trigger audit_reminder after insert or update or delete on financas.reminders for each row execute function financas.audit_change();

alter table financas.custom_sheets add column workbook jsonb
  check(workbook is null or (jsonb_typeof(workbook)='object' and octet_length(workbook::text)<=5000000));
grant update(workbook) on financas.custom_sheets to authenticated;

create table financas.routine_contributions (
  company_id uuid not null, month date not null check(extract(day from month)=1), professional_id uuid not null,
  kind text not null check(kind in('bonus','expense')), reserve_id uuid not null, amount numeric(14,2) not null check(amount>0),
  confirmed_by uuid not null references auth.users, confirmed_at timestamptz not null default now(), posted_day date,
  movement_id uuid, correction_id uuid, historical boolean not null default false, cancelled_at timestamptz, notes text not null default '',
  primary key(company_id,month,professional_id,kind),
  foreign key(company_id,professional_id) references financas.routine_people,
  foreign key(company_id,reserve_id) references financas.reserves,
  foreign key(company_id,movement_id) references financas.reserve_moves,
  foreign key(company_id,correction_id) references financas.reserve_moves,
  check((historical and posted_day is null and movement_id is null) or
        (not historical and posted_day is not null and movement_id is not null))
);
create table financas.routine_contribution_plans (
  company_id uuid not null, month date not null check(extract(day from month)=1), professional_id uuid not null,
  amount numeric(14,2) not null check(amount>=0), primary key(company_id,month,professional_id),
  foreign key(company_id,professional_id) references financas.routine_people
);
alter table financas.routine_contributions enable row level security;
alter table financas.routine_contribution_plans enable row level security;
create policy contribution_read on financas.routine_contributions for select to authenticated using(company_id in(select financas.my_companies()));
create policy plan_read on financas.routine_contribution_plans for select to authenticated using(company_id in(select financas.my_companies()));
create policy plan_write on financas.routine_contribution_plans for all to authenticated
  using(company_id in(select financas.writable_companies())) with check(company_id in(select financas.writable_companies()));
grant select on financas.routine_contributions,financas.routine_contribution_plans to authenticated;
grant insert,update(amount) on financas.routine_contribution_plans to authenticated;
create trigger contribution_audit after insert or update on financas.routine_contributions for each row execute function financas.audit_change();
create trigger contribution_plan_audit after insert or update on financas.routine_contribution_plans for each row execute function financas.audit_change();
create trigger contribution_plan_open before insert or update on financas.routine_contribution_plans for each row execute function financas.guard_routine_update();

create function financas.confirm_contribution(c uuid,m date,p uuid,k text,value numeric,d date,memo text default '') returns void
language plpgsql security definer set search_path='' as $$
declare box uuid; item financas.routine_contributions; move_id uuid:=gen_random_uuid();
begin
  if c not in(select financas.writable_companies()) or k not in('expense','bonus') then raise exception 'Acesso negado.' using errcode='42501'; end if;
  select case when k='bonus' then v.bonus_reserve else r.expense_reserve end into strict box
    from financas.routine_people v join financas.routine r on r.company_id=v.company_id where v.company_id=c and v.professional_id=p;
  perform financas.lock_company(c);
  perform financas.check_open(c,m);
  select * into item from financas.routine_contributions where company_id=c and month=m and professional_id=p and kind=k;
  if value is null then
    if item.professional_id is null or item.cancelled_at is not null then return; end if;
    if length(trim(coalesce(memo,'')))<3 then raise exception 'Informe o motivo da correção.'; end if;
    if not item.historical then
      if d<item.posted_day then raise exception 'A data da correção precede o depósito.'; end if;
      perform financas.move_reserve(c,move_id,d,'withdrawal',item.amount,box,null,'Correção de contribuição · '||memo);
    end if;
    update financas.routine_contributions set cancelled_at=now(),correction_id=case when not historical then move_id end,notes=memo
      where company_id=c and month=m and professional_id=p and kind=k;
  else
    if item.professional_id is not null and item.cancelled_at is null then return; end if;
    if exists(select 1 from financas.routine_deposits where company_id=c and month=m and reserve_id=box and correction_id is null)
      then raise exception 'A caixinha já possui um depósito consolidado para este mês.'; end if;
    if d is null or d<m then raise exception 'Informe a data efetiva da contribuição.'; end if;
    perform financas.move_reserve(c,move_id,d,'deposit',value,null,box,'Contribuição · '||to_char(m,'YYYY-MM'));
    insert into financas.routine_contributions(company_id,month,professional_id,kind,reserve_id,amount,confirmed_by,posted_day,movement_id,notes)
      values(c,m,p,k,box,value,auth.uid(),d,move_id,memo)
      on conflict(company_id,month,professional_id,kind) do update set amount=excluded.amount,confirmed_by=excluded.confirmed_by,
        confirmed_at=now(), posted_day=excluded.posted_day,movement_id=excluded.movement_id,correction_id=null,cancelled_at=null,historical=false,notes=excluded.notes;
  end if;
end $$;
create function financas.undo_routine_expense(c uuid,expense uuid,d date,memo text) returns void
language plpgsql security definer set search_path='' as $$
declare item financas.routine_expenses; payment financas.cash;
begin
  if c not in(select financas.writable_companies()) then raise exception 'Acesso negado.' using errcode='42501'; end if;
  perform financas.lock_company(c);
  select * into strict item from financas.routine_expenses where company_id=c and id=expense;
  if item.payment_id is null then return; end if;
  select * into strict payment from financas.cash where company_id=c and id=item.payment_id;
  if not exists(select 1 from financas.cash where company_id=c and reverses=payment.id) then
    perform financas.post_cash(c,gen_random_uuid(),d,'reversal',payment.amount,null,null,null,payment.id,memo);
  end if;
  update financas.titles set status='cancelled' where company_id=c and id=payment.title_id;
  update financas.routine_expenses set payment_id=null,payment_day=null where company_id=c and id=expense;
end $$;
create function financas.edit_routine_rate(c uuid,m date,p uuid,field_name text,new_value numeric,expected integer,carry boolean default false) returns void
language plpgsql security definer set search_path='' as $$
declare item financas.routine_payroll; effective date:=(m+interval '1 month')::date;
begin
  if c not in(select financas.writable_companies()) then raise exception 'Acesso negado.' using errcode='42501'; end if;
  if field_name not in('hourly','tax_rate') or new_value is null then raise exception 'Parâmetro inválido.'; end if;
  perform financas.lock_company(c);
  update financas.routine_payroll set hourly=case when field_name='hourly' then new_value else hourly end,
    tax_rate=case when field_name='tax_rate' then new_value else tax_rate end
    where company_id=c and month=m and professional_id=p and revision=expected returning * into item;
  if not found then raise exception 'O registro foi alterado em outra sessão.' using errcode='40001'; end if;
  if carry then
    if c not in(select financas.my_companies(true)) then raise exception 'Somente administradores podem alterar a vigência.'; end if;
    insert into financas.rates(company_id,professional_id,valid_from,hourly,daily_hours,tax_rate)
      values(c,p,effective,item.hourly,item.daily_hours,item.tax_rate)
      on conflict(company_id,professional_id,valid_from) do update set
        hourly=case when field_name='hourly' then excluded.hourly else financas.rates.hourly end,
        tax_rate=case when field_name='tax_rate' then excluded.tax_rate else financas.rates.tax_rate end;
  end if;
end $$;
revoke execute on function financas.confirm_contribution(uuid,date,uuid,text,numeric,date,text),financas.undo_routine_expense(uuid,uuid,date,text),
  financas.edit_routine_rate(uuid,date,uuid,text,numeric,integer,boolean) from public,anon;
grant execute on function financas.confirm_contribution(uuid,date,uuid,text,numeric,date,text),financas.undo_routine_expense(uuid,uuid,date,text),
  financas.edit_routine_rate(uuid,date,uuid,text,numeric,integer,boolean) to authenticated;
notify pgrst,'reload schema';
