create table financas.routine (
  company_id uuid primary key references financas.companies,
  tax_reserve uuid not null, expense_reserve uuid not null,
  foreign key(company_id,tax_reserve) references financas.reserves,
  foreign key(company_id,expense_reserve) references financas.reserves
);
create table financas.routine_people (
  company_id uuid not null references financas.routine, professional_id uuid not null, bonus_reserve uuid not null,
  primary key(company_id,professional_id), unique(company_id,bonus_reserve),
  foreign key(company_id,professional_id) references financas.professionals, foreign key(company_id,bonus_reserve) references financas.reserves
);
create table financas.routine_months (
  company_id uuid not null references financas.routine, month date not null check(extract(day from month)=1),
  accounts_checked boolean not null default false, deductions_checked boolean not null default false,
  primary key(company_id,month)
);
create table financas.routine_payroll (
  company_id uuid not null, month date not null, professional_id uuid not null,
  hourly numeric(12,2) not null check(hourly>0), daily_hours numeric(5,2) not null check(daily_hours>0),
  tax_rate numeric(7,4) not null check(tax_rate between 0 and 100),
  gross_input numeric(14,2) check(gross_input>0), hours numeric(8,2) check(hours>0),
  inss numeric(14,2) not null default 0 check(inss>=0), business numeric(14,2) not null default 0 check(business>=0),
  bonus numeric(14,2) not null default 0 check(bonus>=0), other numeric(14,2) not null default 0 check(other>=0),
  applied_inss numeric(14,2) check(applied_inss>=0), applied_business numeric(14,2) check(applied_business>=0),
  applied_bonus numeric(14,2) check(applied_bonus>=0), applied_other numeric(14,2) check(applied_other>=0),
  revision integer not null default 1, updated_by uuid default auth.uid(),
  primary key(company_id,month,professional_id),
  foreign key(company_id,month) references financas.routine_months, foreign key(company_id,professional_id) references financas.routine_people,
  check(num_nonnulls(gross_input,hours)<=1)
);
create table financas.routine_obligations (
  company_id uuid not null references financas.routine, id uuid not null default gen_random_uuid(),
  label text not null, value numeric(14,2) check(value>0), annual_month integer check(annual_month between 1 and 12),
  active boolean not null default true, note text not null default '',
  primary key(company_id,id), unique(company_id,label)
);
create table financas.routine_expenses (
  company_id uuid not null, month date not null, id uuid not null default gen_random_uuid(), obligation_id uuid,
  label text not null check(length(trim(label))>0), amount numeric(14,2) not null check(amount>0),
  notes text not null default '', payment_id uuid, payment_day date, revision integer not null default 1,
  primary key(company_id,id), unique(company_id,month,obligation_id),
  foreign key(company_id,month) references financas.routine_months, foreign key(company_id,obligation_id) references financas.routine_obligations,
  foreign key(company_id,payment_id) references financas.cash, check((payment_id is null)=(payment_day is null))
);
create table financas.routine_deposits (
  company_id uuid not null references financas.routine, month date not null check(extract(day from month)=1), reserve_id uuid not null,
  amount numeric(14,2) not null check(amount>0), posted_day date not null, movement_id uuid not null, correction_id uuid,
  confirmed_by uuid not null references auth.users, primary key(company_id,month,reserve_id),
  foreign key(company_id,reserve_id) references financas.reserves, foreign key(company_id,movement_id) references financas.reserve_moves,
  foreign key(company_id,correction_id) references financas.reserve_moves
);
create table financas.routine_withdrawals (
  company_id uuid not null references financas.routine, reserve_id uuid not null, contribution_year integer not null check(contribution_year between 2000 and 9998),
  movement_id uuid not null, amount numeric(14,2) not null check(amount>0), posted_day date not null,
  confirmed_by uuid not null references auth.users, primary key(company_id,reserve_id,contribution_year),
  foreign key(company_id,reserve_id) references financas.reserves, foreign key(company_id,movement_id) references financas.reserve_moves
);

do $$ declare t text; begin
  foreach t in array array['routine','routine_people','routine_months','routine_payroll','routine_obligations','routine_expenses','routine_deposits','routine_withdrawals'] loop
    execute format('alter table financas.%I enable row level security',t);
    execute format('create policy accounting_read on financas.%I for select to authenticated using(company_id in(select financas.my_companies()))',t);
    execute format('grant select on financas.%I to authenticated',t);
    execute format('create trigger routine_audit after insert or update on financas.%I for each row execute function financas.audit_change()',t);
  end loop;
  foreach t in array array['routine_months','routine_payroll','routine_expenses'] loop
    execute format('create policy accounting_edit on financas.%I for update to authenticated using(company_id in(select financas.writable_companies()))',t);
  end loop;
end $$;
create policy accounting_expense_insert on financas.routine_expenses for insert to authenticated
  with check(company_id in(select financas.writable_companies()) and payment_id is null and obligation_id is null);
grant update(accounts_checked,deductions_checked) on financas.routine_months to authenticated;
grant update(hours,gross_input,inss,business,bonus,other,applied_inss,applied_business,applied_bonus,applied_other) on financas.routine_payroll to authenticated;
grant insert(company_id,month,label,amount,notes),update(label,amount,notes) on financas.routine_expenses to authenticated;

create function financas.guard_routine_update() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform financas.lock_company(new.company_id);
  perform financas.check_open(new.company_id,new.month);
  if tg_table_name='routine_expenses' and tg_op='UPDATE' then
    if old.payment_id is not null and new.amount<>old.amount then raise exception 'O valor de uma despesa paga não pode ser alterado.'; end if;
    new.revision:=old.revision+1;
  elsif tg_table_name='routine_payroll' and tg_op='UPDATE' then
    new.revision:=old.revision+1;new.updated_by:=auth.uid();
  end if;
  return new;
end $$;
revoke execute on function financas.guard_routine_update() from public,anon;
create trigger guard_routine_expenses before insert or update on financas.routine_expenses for each row execute function financas.guard_routine_update();
create trigger guard_routine_payroll before update on financas.routine_payroll for each row execute function financas.guard_routine_update();
create trigger guard_routine_months before update on financas.routine_months for each row execute function financas.guard_routine_update();

create view financas.routine_payroll_values with(security_invoker=true) as
select p.*, x.gross, t.tax, t.tax+coalesce(p.applied_inss,p.inss)+coalesce(p.applied_business,p.business)+
  coalesce(p.applied_bonus,p.bonus)+coalesce(p.applied_other,p.other) deductions,
  x.gross-t.tax-coalesce(p.applied_inss,p.inss)-coalesce(p.applied_business,p.business)-
  coalesce(p.applied_bonus,p.bonus)-coalesce(p.applied_other,p.other) net
from financas.routine_payroll p cross join lateral (select coalesce(p.gross_input,round(p.hours*p.hourly,2)) gross) x
cross join lateral (select round(x.gross*p.tax_rate/100,2) tax) t;
grant select on financas.routine_payroll_values to authenticated;

create function financas.prepare_accounting_month(c uuid, m date) returns void
language plpgsql security definer set search_path='' as $$
begin
  if c not in(select financas.writable_companies()) or not exists(select 1 from financas.routine where company_id=c)
    then raise exception 'Espaço indisponível para preparar a competência.' using errcode='42501'; end if;
  if m>date_trunc('month',now() at time zone 'America/Bahia')::date+interval '1 year' then raise exception 'Competência fora do intervalo de planejamento.'; end if;
  perform financas.lock_company(c);
  if exists(select 1 from financas.routine_months where company_id=c and month=m)
    or exists(select 1 from financas.history_entries where company_id=c and competence=m and kind='payroll') then return; end if;
  perform financas.check_open(c,m);
  insert into financas.routine_months(company_id,month) values(c,m);
  insert into financas.routine_payroll(company_id,month,professional_id,hourly,daily_hours,tax_rate,inss,business,bonus)
    select c,m,p.professional_id,r.hourly,r.daily_hours,r.tax_rate,
      coalesce(d.inss,0),coalesce(d.business,0),coalesce(d.bonus,0)
    from financas.routine_people p
    join lateral (select * from financas.rates r where r.company_id=c and r.professional_id=p.professional_id and r.valid_from<=m order by r.valid_from desc limit 1) r on true
    left join lateral (
      select max(amount) filter(where name='INSS') inss,max(amount) filter(where name='Ajuda de custo') business,
        max(amount) filter(where name='Décimo terceiro') bonus
      from (select distinct on(name) name,amount,valid_until,kind,treatment from financas.deduction_rules
        where company_id=c and professional_id=p.professional_id and valid_from<=m order by name,valid_from desc) active
      where (valid_until is null or valid_until>=m) and kind='fixed' and treatment='deduction'
    ) d on true where p.company_id=c;
  insert into financas.routine_expenses(company_id,month,obligation_id,label,amount,notes)
    select c,m,id,label,value,note from financas.routine_obligations where company_id=c and active and value is not null
    and (annual_month is null or annual_month=extract(month from m));
end $$;

create function financas.pay_routine_expense(c uuid, expense uuid, account uuid, paid_on date) returns uuid
language plpgsql security definer set search_path='' as $$
declare item financas.routine_expenses; title_id uuid:=gen_random_uuid(); movement uuid:=gen_random_uuid();
begin
  if c not in(select financas.writable_companies()) then raise exception 'Acesso negado.' using errcode='42501'; end if;
  perform financas.lock_company(c);
  select * into strict item from financas.routine_expenses where company_id=c and id=expense;
  if item.payment_id is not null then return item.payment_id; end if;
  insert into financas.titles(company_id,id,title,direction,amount,competence,due,notes)
    values(c,title_id,item.label,'out',item.amount,item.month,paid_on,item.notes);
  perform financas.post_cash(c,movement,paid_on,'payment',item.amount,account,null,title_id,null,'Conta da contabilidade mensal');
  update financas.routine_expenses set payment_id=movement,payment_day=paid_on where company_id=c and id=expense;
  return movement;
end $$;

create function financas.confirm_routine_deposit(c uuid,m date,box uuid,value numeric,posted date,reason text default '') returns void
language plpgsql security definer set search_path='' as $$
declare item financas.routine_deposits; tx uuid:=gen_random_uuid();
begin
  if c not in(select financas.writable_companies()) or not exists(
    select 1 from financas.routine r where r.company_id=c and box in(r.tax_reserve,r.expense_reserve)
    union all select 1 from financas.routine_people p where p.company_id=c and p.bonus_reserve=box
  ) then raise exception 'Caixinha indisponível.' using errcode='42501'; end if;
  perform financas.lock_company(c);
  perform financas.check_open(c,m);
  select * into item from financas.routine_deposits where company_id=c and month=m and reserve_id=box;
  if value is null then
    if item.movement_id is null or item.correction_id is not null then return; end if;
    if length(trim(reason))<3 or posted<item.posted_day then raise exception 'Informe o motivo e a data da correção.'; end if;
    perform financas.move_reserve(c,tx,posted,'withdrawal',item.amount,box,null,'Correção de depósito · '||reason);
    update financas.routine_deposits set correction_id=tx where company_id=c and month=m and reserve_id=box;
  else
    if item.movement_id is not null and item.correction_id is null then return; end if;
    if posted<m then raise exception 'A data real do depósito não pode preceder a competência.'; end if;
    perform financas.move_reserve(c,tx,posted,'deposit',value,null,box,'Depósito da competência '||to_char(m,'YYYY-MM')||' · '||reason);
    insert into financas.routine_deposits(company_id,month,reserve_id,amount,posted_day,movement_id,confirmed_by)
      values(c,m,box,value,posted,tx,auth.uid())
      on conflict(company_id,month,reserve_id) do update set amount=excluded.amount,posted_day=excluded.posted_day,
        movement_id=excluded.movement_id,confirmed_by=excluded.confirmed_by,correction_id=null;
  end if;
end $$;

create function financas.confirm_annual_withdrawal(c uuid,box uuid,year_ref integer,value numeric,posted date,reason text default '') returns void
language plpgsql security definer set search_path='' as $$
declare tx uuid:=gen_random_uuid();
begin
  if c not in(select financas.writable_companies()) or not exists(select 1 from financas.routine_people where company_id=c and bonus_reserve=box)
    then raise exception 'Caixinha indisponível.' using errcode='42501'; end if;
  if extract(month from posted)<>1 or extract(year from posted)<>year_ref+1 then raise exception 'Informe uma data de janeiro do ano seguinte.'; end if;
  perform financas.lock_company(c);
  if exists(select 1 from financas.routine_withdrawals where company_id=c and reserve_id=box and contribution_year=year_ref) then return; end if;
  perform financas.move_reserve(c,tx,posted,'withdrawal',value,box,null,'Retirada anual '||year_ref||' · '||reason);
  insert into financas.routine_withdrawals values(c,box,year_ref,tx,value,posted,auth.uid());
end $$;
revoke execute on function financas.prepare_accounting_month(uuid,date),financas.pay_routine_expense(uuid,uuid,uuid,date),
  financas.confirm_routine_deposit(uuid,date,uuid,numeric,date,text),financas.confirm_annual_withdrawal(uuid,uuid,integer,numeric,date,text) from public,anon;
grant execute on function financas.prepare_accounting_month(uuid,date),financas.pay_routine_expense(uuid,uuid,uuid,date),
  financas.confirm_routine_deposit(uuid,date,uuid,numeric,date,text),financas.confirm_annual_withdrawal(uuid,uuid,integer,numeric,date,text) to authenticated;
notify pgrst,'reload schema';
