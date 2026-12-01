-- A competência reutiliza apenas previsões. Cada quitação continua vinculada ao caixa.
alter table financas.routine_obligations add column starts_on date;
alter table financas.routine_expenses add column payer_id uuid,
  add foreign key(company_id,payer_id) references financas.professionals(company_id,id);


create or replace function financas.prepare_accounting_month(c uuid,m date) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from financas.writable_companies() as allowed(id) where id=c)
     or not exists(select 1 from financas.routine where company_id=c) then
    raise exception 'Espaço indisponível para preparar a competência.' using errcode='42501';
  end if;
  if m is null or m<>date_trunc('month',m)::date or
     m>date_trunc('month',now() at time zone 'America/Bahia')::date+interval '1 year' then
    raise exception 'Competência fora do intervalo de planejamento.';
  end if;
  perform financas.lock_company(c);
  if exists(select 1 from financas.routine_months where company_id=c and month=m)
     or exists(select 1 from financas.history_entries where company_id=c and competence=m and kind='payroll') then return; end if;
  perform financas.check_open(c,m);
  insert into financas.routine_months(company_id,month) values(c,m);
  insert into financas.routine_payroll(company_id,month,professional_id,hourly,daily_hours,tax_rate,inss,business,bonus,other,inherited_from)
  select c,m,p.professional_id,coalesce(prior.hourly,r.hourly),coalesce(r.daily_hours,prior.daily_hours),
    case when prior.month>=r.valid_from then coalesce(prior.tax_rate,r.tax_rate) else coalesce(r.tax_rate,prior.tax_rate) end,
    coalesce(prior.inss,d.inss,0),coalesce(prior.business,d.business,0),coalesce(prior.bonus,d.bonus,0),coalesce(prior.other,0),prior.month
  from financas.routine_people p
  join financas.professionals person on person.company_id=p.company_id and person.id=p.professional_id
  left join lateral (
    select * from financas.rates a where a.company_id=c and a.professional_id=p.professional_id
      and a.valid_from<=m order by a.valid_from desc limit 1
  ) r on true
  left join lateral (
    select candidate.* from (
      select a.month,a.hourly,a.daily_hours,a.tax_rate,a.inss,a.business,a.bonus,a.other,1 priority
      from financas.routine_payroll a where a.company_id=c and a.professional_id=p.professional_id and a.month<m
      union all
      select h.competence,(h.details->>'hourly')::numeric,null,(h.details->>'tax_rate')::numeric,
        (planned.details->>'inss')::numeric,(planned.details->>'help')::numeric,(planned.details->>'bonus')::numeric,null,0
      from financas.history_entries h left join financas.history_entries planned
        on planned.company_id=h.company_id and planned.competence=h.competence and planned.person=h.person and planned.kind='planned_deduction'
      where h.company_id=c and h.competence<m and h.kind='payroll' and lower(h.person)=lower(person.name)
        and jsonb_typeof(h.details->'hourly')='number'
    ) candidate order by candidate.month desc,candidate.priority desc limit 1
  ) prior on true
  left join lateral (
    select max(amount) filter(where name='INSS') inss,
      max(amount) filter(where name='Ajuda de custo') business,
      max(amount) filter(where name='Décimo terceiro') bonus
    from (select distinct on(name) name,amount,valid_until,kind,treatment from financas.deduction_rules
      where company_id=c and professional_id=p.professional_id and valid_from<=m
      order by name,valid_from desc) active
    where (valid_until is null or valid_until>=m) and kind='fixed' and treatment='deduction'
  ) d on true
  where p.company_id=c and coalesce(prior.hourly,r.hourly) is not null
    and coalesce(r.daily_hours,prior.daily_hours) is not null and coalesce(prior.tax_rate,r.tax_rate) is not null;

  insert into financas.routine_expenses(company_id,month,obligation_id,label,amount,notes,inherited_from)
  select c,m,o.id,o.label,coalesce(prior.amount,o.value),coalesce(prior.notes,o.note),prior.month
  from financas.routine_obligations o
  left join lateral (
    select b.amount,b.notes,b.month from (
      select e.amount,e.notes,e.month,1 priority from financas.routine_expenses e
      where e.company_id=c and e.obligation_id=o.id and e.month<m
      union all
      select abs(h.amount),null,h.competence,0 from financas.history_entries h
      where h.company_id=c and h.kind='expense' and lower(h.label)=lower(o.label) and h.competence<m and h.amount<>0
        and o.starts_on is null
    ) b order by b.month desc,b.priority desc limit 1
  ) prior on true
  where o.company_id=c and o.active and (o.starts_on is null or o.starts_on<=m) and coalesce(prior.amount,o.value) is not null
    and (o.annual_month is null or o.annual_month=extract(month from m));

  insert into financas.routine_contribution_plans(company_id,month,professional_id,amount)
  select distinct on (p.professional_id) c,m,p.professional_id,p.amount
  from financas.routine_contribution_plans p
  where p.company_id=c and p.month<m and not exists (
    select 1 from financas.routine_contribution_plans current_plan
    where current_plan.company_id=c and current_plan.month=m and current_plan.professional_id=p.professional_id)
  order by p.professional_id,p.month desc;
end $$;

create function financas.register_routine_bill(c uuid,m date,bill_label text,bill_value numeric,memo text,frequency text)
returns void language plpgsql security definer set search_path='' as $$
declare obligation uuid;
begin
  if not exists(select 1 from financas.writable_companies() allowed(id) where id=c) then
    raise exception 'Acesso negado.' using errcode='42501';
  end if;
  if frequency is null or frequency not in ('monthly','annual') or length(trim(bill_label)) not between 1 and 150
    or bill_value is null or bill_value<=0 or bill_value='NaN'::numeric then raise exception 'Conta inválida.'; end if;
  perform financas.prepare_accounting_month(c,m);
  perform financas.check_open(c,m);
  if not exists(select 1 from financas.routine_months where company_id=c and month=m) then
    raise exception 'Competência histórica.'; end if;
  insert into financas.routine_obligations(company_id,label,value,note,annual_month,starts_on)
    values(c,trim(bill_label),bill_value,coalesce(memo,''),case when frequency='annual' then extract(month from m)::int end,m)
    returning id into obligation;
  insert into financas.routine_expenses(company_id,month,obligation_id,label,amount,notes)
    select c,r.month,obligation,trim(bill_label),bill_value,coalesce(memo,'') from financas.routine_months r
    where r.company_id=c and r.month>=m and (frequency='monthly' or extract(month from r.month)=extract(month from m))
      and not exists(select 1 from financas.closings cl where cl.company_id=c and cl.month>=r.month and cl.status='closed');
end $$;

create function financas.pay_bill_with_payer(c uuid,expense uuid,account uuid,paid_on date,payer uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare original uuid; movement uuid;
begin
  if not exists(select 1 from financas.writable_companies() allowed(id) where id=c) then
    raise exception 'Acesso negado.' using errcode='42501';
  end if;
  perform financas.lock_company(c);
  select payment_id into strict original from financas.routine_expenses where company_id=c and id=expense;
  if original is not null then return original; end if;
  if payer is not null and not exists(select 1 from financas.routine_people where company_id=c and professional_id=payer)
    then raise exception 'Pagador indisponível.'; end if;
  movement:=financas.pay_routine_expense(c,expense,account,paid_on);
  update financas.routine_expenses set payer_id=payer where company_id=c and id=expense;
  return movement;
end $$;
-- Libera a atribuição ao corrigir um pagamento, inclusive nos clientes anteriores.
create function financas.clear_expense_payer() returns trigger language plpgsql set search_path='' as $$
begin
  if new.payment_id is null then new.payer_id:=null; end if;
  return new;
end $$;
create trigger clear_expense_payer before update of payment_id on financas.routine_expenses
for each row execute function financas.clear_expense_payer();

revoke all on function financas.clear_expense_payer(),financas.register_routine_bill(uuid,date,text,numeric,text,text),
  financas.pay_bill_with_payer(uuid,uuid,uuid,date,uuid) from public,anon;
grant execute on function financas.register_routine_bill(uuid,date,text,numeric,text,text),
  financas.pay_bill_with_payer(uuid,uuid,uuid,date,uuid) to authenticated;

-- Compartilhamento contínuo requer uma escolha do titular. O vínculo antigo vale só para o mês.
create table financas.payroll_calendar_links (
  personal_id uuid not null references financas.companies on delete cascade,
  company_id uuid not null, professional_id uuid not null, starts_on date not null,
  primary key(company_id,professional_id),
  foreign key(company_id,professional_id) references financas.routine_people
);
alter table financas.payroll_calendar_links enable row level security;
create policy own_calendar_links on financas.payroll_calendar_links for select to authenticated
  using(exists(select 1 from financas.companies c where c.id=personal_id and c.personal_owner=(select auth.uid())));
grant select on financas.payroll_calendar_links to authenticated;
create index calendar_links_personal on financas.payroll_calendar_links(personal_id);

create function financas.connect_future_payroll(c uuid,target uuid,m date,enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
declare person uuid; period date;
begin
  perform financas.connect_payroll_calendar(c,target,m,enabled);
  select id into strict person from financas.professionals where company_id=target and user_id=(select auth.uid());
  if enabled then
    insert into financas.payroll_calendar_links values(c,target,person,m)
      on conflict(company_id,professional_id) do update set personal_id=excluded.personal_id,starts_on=least(financas.payroll_calendar_links.starts_on,m);
  else
    delete from financas.payroll_calendar_links where personal_id=c and company_id=target and professional_id=person;
  end if;
  for period in select r.month from financas.routine_payroll r where r.company_id=target and r.professional_id=person and r.month>m
    and not exists(select 1 from financas.closings cl where cl.company_id=target and cl.month>=r.month and cl.status='closed')
    order by r.month loop
    perform financas.connect_payroll_calendar(c,target,period,enabled);
  end loop;
end $$;

create function financas.apply_future_calendar() returns trigger language plpgsql security definer set search_path='' as $$
declare personal uuid;
begin
  select l.personal_id into personal from financas.payroll_calendar_links l
    join financas.companies c on c.id=l.personal_id
    join financas.professionals p on p.company_id=l.company_id and p.id=l.professional_id and p.user_id=c.personal_owner
    join financas.members member on member.company_id=p.company_id and member.user_id=p.user_id
    where l.company_id=new.company_id and l.professional_id=new.professional_id and l.starts_on<=new.month
      and not member.password_pending and member.role<>'viewer';
  if personal is not null then
    update financas.routine_payroll set calendar_enabled=true where company_id=new.company_id and professional_id=new.professional_id and month=new.month;
    perform financas.refresh_calendar_totals(personal,new.month);
  end if;
  return null;
end $$;
create trigger apply_future_calendar after insert on financas.routine_payroll for each row execute function financas.apply_future_calendar();
revoke all on function financas.apply_future_calendar(),financas.connect_future_payroll(uuid,uuid,date,boolean) from public,anon;
grant execute on function financas.connect_future_payroll(uuid,uuid,date,boolean) to authenticated;

create or replace view financas.routine_payroll_values with(security_invoker=true) as
select p.company_id,p.month,p.professional_id,
  r.hourly::numeric(12,2),p.daily_hours,p.tax_rate,p.gross_input,p.hours,
  p.inss,p.business,p.bonus,p.other,p.applied_inss,p.applied_business,p.applied_bonus,p.applied_other,
  p.revision,p.updated_by,
  x.gross,t.tax,t.tax+coalesce(p.applied_inss,p.inss)+coalesce(p.applied_business,p.business)+
    coalesce(p.applied_bonus,p.bonus)+coalesce(p.applied_other,p.other) as deductions,
  x.gross-t.tax-coalesce(p.applied_inss,p.inss)-coalesce(p.applied_business,p.business)-
    coalesce(p.applied_bonus,p.bonus)-coalesce(p.applied_other,p.other) as net,
  p.inherited_from,p.hourly_edited,p.manual_days,p.calendar_enabled,p.calendar_hours,p.calendar_days,r.rate_month,
  basis.hours as effective_hours,basis.days as effective_days,basis.origin as work_origin
from financas.routine_payroll p
left join lateral (
  select q.hourly,q.month from financas.routine_payroll q
  where p.inherited_from is not null and not p.hourly_edited and q.company_id=p.company_id
    and q.professional_id=p.professional_id and q.month<p.month
    and (q.hourly_edited or q.inherited_from is null)
    and not exists(select 1 from financas.history_entries h join financas.professionals person
      on person.company_id=h.company_id and lower(person.name)=lower(h.person)
      where h.company_id=p.company_id and person.id=p.professional_id and h.kind='payroll'
        and h.competence>q.month and h.competence<p.month and jsonb_typeof(h.details->'hourly')='number')
    and not exists(select 1 from financas.closings cl where cl.company_id=p.company_id and cl.month>=p.month and cl.status='closed')
  order by q.month desc limit 1
) previous on true
cross join lateral (select coalesce(previous.hourly,p.hourly) as hourly,coalesce(previous.month,p.inherited_from) as rate_month) r
cross join lateral (
  select coalesce(p.hours,round(p.manual_days*p.daily_hours,2),case when p.gross_input is null then p.calendar_hours end) as hours,
    coalesce(p.manual_days,p.hours/p.daily_hours,case when p.gross_input is null then p.calendar_days end) as days,
    case when num_nonnulls(p.hours,p.gross_input,p.manual_days)>0 then 'manual'
      when p.calendar_hours is not null then 'calendar' end as origin
) basis
cross join lateral (select coalesce(p.gross_input,round(basis.hours*r.hourly,2)) as gross) x
cross join lateral (select round(x.gross*p.tax_rate/100,2) as tax) t;

-- Revisões materiais reabrem somente a conferência correspondente.
create function financas.reopen_routine_check() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='routine_expenses' then
    update financas.routine_months set accounts_checked=false
      where company_id=new.company_id and month=new.month and accounts_checked;
  else
    update financas.routine_months set deductions_checked=false
      where company_id=new.company_id and month=new.month and deductions_checked;
  end if;
  return null;
end $$;
revoke all on function financas.reopen_routine_check() from public,anon,authenticated;
create trigger review_new_expense after insert on financas.routine_expenses
for each row execute function financas.reopen_routine_check();
create trigger review_edited_expense after update on financas.routine_expenses for each row
when ((old.label,old.amount,old.payment_id,old.payer_id) is distinct from (new.label,new.amount,new.payment_id,new.payer_id))
execute function financas.reopen_routine_check();
create trigger review_edited_payroll after update on financas.routine_payroll for each row
when ((old.hourly,old.tax_rate,old.inss,old.business,old.bonus,old.other,old.applied_inss,old.applied_business,old.applied_bonus,old.applied_other,
       old.hours,old.manual_days,old.gross_input,old.calendar_hours)
  is distinct from
      (new.hourly,new.tax_rate,new.inss,new.business,new.bonus,new.other,new.applied_inss,new.applied_business,new.applied_bonus,new.applied_other,
       new.hours,new.manual_days,new.gross_input,new.calendar_hours))
execute function financas.reopen_routine_check();
