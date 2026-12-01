alter table financas.income_terms
  add column carry_hourly boolean check (carry_hourly is distinct from true or month_only);

comment on column financas.income_terms.carry_hourly is
  'True carries an explicit hourly rate forward. False keeps the monthly adjustments and inherits the hourly rate. Null preserves legacy terms.';

-- Reuse the monthly term without carrying its deductions, schedule or payment rules.
create or replace function financas.income_term_for_day(c uuid, source uuid, d date)
returns setof financas.income_terms language sql stable security invoker set search_path='' as $$
  select t.company_id,t.source_id,t.effective,t.mode,t.gross,t.net,
    coalesce(rate.hourly,case when base.mode='hourly' then base.hourly end,t.hourly),t.overtime,
    t.fixed_deduction,t.percent_deduction,t.payday,t.interval_months,t.start_time,t.end_time,t.break_minutes,t.weekdays,
    t.month_only,t.deduction_rules,t.deduction_origin,t.override_shared,t.carry_hourly
  from (
    select term.* from financas.income_terms term
    where term.company_id=c and term.source_id=source and term.effective<=d
      and (not term.month_only or term.effective=date_trunc('month',d)::date)
    order by term.month_only desc, term.effective desc limit 1
  ) t
  left join lateral (
    select term.effective,term.mode,term.hourly from financas.income_terms term
    where t.month_only and t.carry_hourly is false and term.company_id=c
      and term.source_id=source and not term.month_only and term.effective<=d
    order by term.effective desc limit 1
  ) base on true
  left join lateral (
    select prior.hourly from financas.income_terms prior
    where t.mode='hourly' and (not t.month_only or base.mode='hourly') and prior.carry_hourly and prior.company_id=c
      and prior.source_id=source and prior.effective<=d and prior.effective>=coalesce(base.effective,t.effective)
    order by prior.effective desc limit 1
  ) rate on true;
$$;

-- The original invoker could not call the private advisory-lock helper.
create or replace function financas.save_income_months(c uuid,source uuid,months date[],fields jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare m date; base financas.income_terms; patch financas.income_terms;
begin
  if not exists(select 1 from financas.companies where id=c and personal_owner=(select auth.uid()))
     or not exists(select 1 from financas.writable_companies() as allowed(id) where id=c)
     or not exists(select 1 from financas.income_sources where company_id=c and id=source) then
    raise exception 'Fonte indisponível.' using errcode='42501';
  end if;
  if coalesce(cardinality(months),0) not between 1 and 24 then
    raise exception 'Selecione entre 1 e 24 competências.';
  end if;
  perform financas.lock_company(c);
  foreach m in array months loop
    if m is null or extract(day from m)<>1 or not exists(
      select 1 from financas.income_sources s where s.company_id=c and s.id=source
        and date_trunc('month',s.starts_on)::date<=m and (s.ends_on is null or s.ends_on>=m)
    ) then raise exception 'Competência fora do período da fonte.'; end if;
    perform financas.check_open(c,m);
    select * into base from financas.income_term_for_day(c,source,(m+interval '1 month - 1 day')::date) where mode='hourly';
    if not found then
      select * into base from financas.income_terms t where t.company_id=c and t.source_id=source and t.mode='hourly'
      order by (t.effective<=m) desc,t.effective desc limit 1;
    end if;
    if base.hourly is null then raise exception 'Configure uma jornada por hora antes de adicionar meses.'; end if;
    patch:=jsonb_populate_record(base,fields);
    if exists(select 1 from jsonb_array_elements(patch.deduction_rules) d
      where coalesce(length(trim(d->>'name')),0) not between 1 and 100 or coalesce(d->>'kind','') not in ('fixed','percent')
      or coalesce(jsonb_typeof(d->'value'),'')<>'number' or (d->>'value')::numeric<0
      or (d->>'kind'='percent' and (d->>'value')::numeric>100))
      then raise exception 'Revise os descontos da competência.'; end if;
    insert into financas.income_terms(company_id,source_id,effective,mode,hourly,overtime,fixed_deduction,percent_deduction,payday,
      interval_months,start_time,end_time,break_minutes,weekdays,month_only,deduction_rules,deduction_origin,override_shared,carry_hourly)
    values(c,source,m,'hourly',patch.hourly,base.overtime,patch.fixed_deduction,patch.percent_deduction,base.payday,
      base.interval_months,base.start_time,base.end_time,base.break_minutes,base.weekdays,true,patch.deduction_rules,patch.deduction_origin,
      patch.override_shared,coalesce(fields ? 'hourly',false))
    on conflict(company_id,source_id,effective,month_only) do update
      set hourly=excluded.hourly,fixed_deduction=excluded.fixed_deduction,percent_deduction=excluded.percent_deduction,
        deduction_rules=excluded.deduction_rules,deduction_origin=excluded.deduction_origin,override_shared=excluded.override_shared,
        carry_hourly=case when excluded.carry_hourly then true else financas.income_terms.carry_hourly end;
  end loop;
end $$;

create function financas.save_hourly_month(c uuid, source uuid, m date, value numeric) returns void
language plpgsql security invoker set search_path='' as $$
begin
  if m is null or m<>date_trunc('month',m)::date or value is null or value='NaN'::numeric
     or value<0.01 or value>99999999.99 then
    raise exception 'Informe uma competência e um valor por hora válidos.';
  end if;
  perform financas.save_income_months(c,source,array[m],jsonb_build_object('hourly',value));
end $$;
revoke execute on function financas.save_hourly_month(uuid,uuid,date,numeric) from public,anon;
grant execute on function financas.save_hourly_month(uuid,uuid,date,numeric) to authenticated;

alter table financas.routine_payroll
  add column inherited_from date,
  add column hourly_edited boolean not null default false,
  add column manual_days numeric(8,2) check (manual_days>0),
  add column calendar_enabled boolean not null default false,
  add column calendar_hours numeric(10,2) check (calendar_hours>=0),
  add column calendar_days integer check (calendar_days between 0 and 31),
  add check (num_nonnulls(gross_input,hours,manual_days)<=1);
alter table financas.routine_expenses add column inherited_from date;
grant update(manual_days) on financas.routine_payroll to authenticated;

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
    case when prior.month>=r.valid_from then prior.tax_rate else coalesce(r.tax_rate,prior.tax_rate) end,
    coalesce(prior.inss,d.inss,0),coalesce(prior.business,d.business,0),coalesce(prior.bonus,d.bonus,0),0,prior.month
  from financas.routine_people p
  left join lateral (
    select * from financas.rates a where a.company_id=c and a.professional_id=p.professional_id
      and a.valid_from<=m order by a.valid_from desc limit 1
  ) r on true
  left join lateral (
    select * from financas.routine_payroll a where a.company_id=c and a.professional_id=p.professional_id
      and a.month<m order by a.month desc limit 1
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
  where p.company_id=c and coalesce(prior.hourly,r.hourly) is not null;

  insert into financas.routine_expenses(company_id,month,obligation_id,label,amount,notes,inherited_from)
  select c,m,o.id,o.label,coalesce(prior.amount,o.value),coalesce(prior.notes,o.note),prior.month
  from financas.routine_obligations o
  left join financas.routine_expenses prior on prior.company_id=c and prior.obligation_id=o.id
    and prior.month=(m-interval '1 month')::date and o.annual_month is null
  where o.company_id=c and o.active and coalesce(prior.amount,o.value) is not null
    and (o.annual_month is null or o.annual_month=extract(month from m));
end $$;

create or replace function financas.edit_routine_rate(c uuid,m date,p uuid,field_name text,new_value numeric,expected integer,carry boolean default false) returns void
language plpgsql security definer set search_path='' as $$
declare item financas.routine_payroll; effective date:=(m+interval '1 month')::date;
begin
  if not exists(select 1 from financas.writable_companies() as allowed(id) where id=c) then
    raise exception 'Acesso negado.' using errcode='42501';
  end if;
  if field_name is null or field_name not in('hourly','tax_rate') or new_value is null or new_value='NaN'::numeric then
    raise exception 'Parâmetro inválido.';
  end if;
  perform financas.lock_company(c);
  update financas.routine_payroll set hourly=case when field_name='hourly' then new_value else hourly end,
    hourly_edited=hourly_edited or field_name='hourly',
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

-- Monthly publication stores only totals. Manual values continue taking precedence.
create function financas.refresh_calendar_totals(c uuid,m date) returns void
language sql security definer set search_path='' as $$
  with totals as (
    select r.company_id,r.professional_id,r.month,
      sum(w.total_hours) filter(where w.total_hours>0) as hours,
      nullif(count(distinct w.day) filter(where w.total_hours>0),0)::integer as days
    from financas.companies personal
    join financas.personal_clock k on k.company_id=personal.id
    join financas.professionals p on p.user_id=personal.personal_owner
    join financas.routine_payroll r on r.company_id=p.company_id and r.professional_id=p.id and r.month=m and r.calendar_enabled
    join financas.members membership on membership.company_id=p.company_id and membership.user_id=p.user_id
      and not membership.password_pending and membership.role<>'viewer'
    left join financas.work_values w on w.company_id=k.company_id and w.professional_id=k.professional_id
      and w.day>=m and w.day<m+interval '1 month'
      and (w.income_source_id is null or exists(
        select 1 from financas.income_sources s where s.company_id=k.company_id and s.id=w.income_source_id
          and (s.shared_company_id is null or (s.shared_company_id=p.company_id and s.shared_professional_id=p.id))
      ))
    where personal.id=c and personal.kind='personal' and not exists(
      select 1 from financas.closings cl where cl.company_id=r.company_id and cl.month>=m and cl.status='closed'
    )
    group by r.company_id,r.professional_id,r.month
  )
  update financas.routine_payroll r set calendar_hours=t.hours, calendar_days=t.days
  from totals t where r.company_id=t.company_id and r.month=t.month and r.professional_id=t.professional_id
    and (r.calendar_hours,r.calendar_days) is distinct from (t.hours,t.days);
$$;
revoke execute on function financas.refresh_calendar_totals(uuid,date) from public,anon,authenticated;

create function financas.sync_calendar_payroll() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op in ('UPDATE','DELETE') then
    perform financas.refresh_calendar_totals(old.company_id,date_trunc('month',old.day)::date);
  end if;
  if tg_op='INSERT' or (tg_op='UPDATE' and (old.company_id,date_trunc('month',old.day))
    is distinct from (new.company_id,date_trunc('month',new.day))) then
    perform financas.refresh_calendar_totals(new.company_id,date_trunc('month',new.day)::date);
  end if;
  return null;
end $$;
revoke execute on function financas.sync_calendar_payroll() from public,anon,authenticated;
create trigger sync_calendar_payroll after insert or update or delete on financas.work_entries
for each row execute function financas.sync_calendar_payroll();

create function financas.connect_payroll_calendar(c uuid,target uuid,m date,enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
declare professional uuid;
begin
  if not exists(select 1 from financas.companies where id=c and personal_owner=(select auth.uid()))
     or not exists(select 1 from financas.writable_companies() as allowed(id) where id=c)
     or not exists(select 1 from financas.writable_companies() as allowed(id) where id=target) then
    raise exception 'Calendário indisponível para este espaço.' using errcode='42501';
  end if;
  select p.id into professional from financas.professionals p
  join financas.routine_people r on r.company_id=p.company_id and r.professional_id=p.id
  where p.company_id=target and p.user_id=(select auth.uid());
  if professional is null or m is null or m<>date_trunc('month',m)::date or enabled is null then
    raise exception 'Profissional ou competência indisponível.';
  end if;
  perform financas.lock_company(c);
  if enabled then perform financas.prepare_accounting_month(target,m); end if;
  perform financas.lock_company(target);
  update financas.routine_payroll
  set calendar_enabled=enabled, calendar_hours=null, calendar_days=null
  where company_id=target and month=m and professional_id=professional;
  if not found then raise exception 'A competência não pode ser vinculada.'; end if;
  if enabled then perform financas.refresh_calendar_totals(c,m); end if;
end $$;
revoke execute on function financas.connect_payroll_calendar(uuid,uuid,date,boolean) from public,anon;
grant execute on function financas.connect_payroll_calendar(uuid,uuid,date,boolean) to authenticated;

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

create or replace view financas.income_accounting with(security_invoker=true) as
select s.company_id,s.id source_id,p.company_id shared_company_id,p.professional_id shared_professional_id,
  p.month competence,p.gross,p.net,p.effective_hours::numeric(8,2) as hours,p.hourly,p.tax_rate,p.tax,p.deductions,p.revision,
  coalesce(p.applied_inss,p.inss) inss,coalesce(p.applied_business,p.business) business,
  coalesce(p.applied_bonus,p.bonus) bonus,coalesce(p.applied_other,p.other) other,
  coalesce(m.deductions_checked,false) deductions_checked,coalesce(cl.status='closed',false) closed
from financas.income_sources s
join financas.companies personal on personal.id=s.company_id and personal.personal_owner=(select auth.uid())
join financas.professionals f on f.company_id=s.shared_company_id and f.id=s.shared_professional_id and f.user_id=personal.personal_owner
join financas.routine_payroll_values p on p.company_id=f.company_id and p.professional_id=f.id
join financas.routine_months m on m.company_id=p.company_id and m.month=p.month
left join financas.closings cl on cl.company_id=p.company_id and cl.month=p.month
where p.company_id in(select financas.my_companies());

-- Freeze the effective rate as part of the original close transaction.
create function financas.freeze_routine_hourly() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='closed' and (tg_op='INSERT' or old.status is distinct from new.status) then
    update financas.routine_payroll p set hourly=v.hourly
    from financas.routine_payroll_values v
    where p.company_id=new.company_id and p.month<=new.month
      and v.company_id=p.company_id and v.month=p.month and v.professional_id=p.professional_id
      and p.hourly is distinct from v.hourly
      and not exists(select 1 from financas.closings cl where cl.company_id=p.company_id and cl.month>=p.month and cl.status='closed');
  end if;
  return new;
end $$;
revoke execute on function financas.freeze_routine_hourly() from public,anon,authenticated;
create trigger freeze_routine_hourly before insert or update of status on financas.closings
for each row execute function financas.freeze_routine_hourly();

notify pgrst,'reload schema';
