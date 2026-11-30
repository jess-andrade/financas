alter table financas.income_sources
  add column shared_company_id uuid,
  add column shared_professional_id uuid,
  add column accounting_note text,
  add foreign key(shared_company_id,shared_professional_id) references financas.professionals(company_id,id) match full;
create unique index income_source_accounting_link on financas.income_sources(company_id,shared_company_id,shared_professional_id)
  where shared_company_id is not null;

alter table financas.income_terms
  add column month_only boolean not null default false,
  add column deduction_rules jsonb not null default '[]' check(jsonb_typeof(deduction_rules)='array'),
  add column deduction_origin text not null default 'manual' check(deduction_origin in ('manual','historical_estimate')),
  add column override_shared boolean not null default false,
  add check(not month_only or (extract(day from effective)=1 and mode='hourly')),
  drop constraint income_terms_pkey,
  add primary key(company_id,source_id,effective,month_only);

drop policy income_personal_update on financas.income_terms;
create policy income_month_edit on financas.income_terms for update to authenticated
using(month_only and company_id in(select id from financas.companies where personal_owner=(select auth.uid())))
with check(month_only and company_id in(select id from financas.companies where personal_owner=(select auth.uid())));
create policy income_month_reset on financas.income_terms for delete to authenticated
using(month_only and company_id in(select id from financas.companies where personal_owner=(select auth.uid())));
grant update(hourly,fixed_deduction,percent_deduction,deduction_rules,deduction_origin,override_shared),delete on financas.income_terms to authenticated;

create function financas.income_term_for_day(c uuid, source uuid, d date)
returns setof financas.income_terms language sql stable security invoker set search_path='' as $$
  select t.* from financas.income_terms t where t.company_id=c and t.source_id=source and t.effective<=d
    and (not t.month_only or t.effective=date_trunc('month',d)::date)
  order by t.month_only desc,t.effective desc limit 1
$$;
revoke execute on function financas.income_term_for_day(uuid,uuid,date) from public,anon;
grant execute on function financas.income_term_for_day(uuid,uuid,date) to authenticated;

create function financas.save_income_months(c uuid, source uuid, months date[], fields jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare m date; base financas.income_terms; patch financas.income_terms;
begin
  if not exists(select 1 from financas.income_sources s where s.company_id=c and s.id=source)
    or c not in(select financas.writable_companies()) then raise exception 'Fonte indisponível.' using errcode='42501'; end if;
  if coalesce(cardinality(months),0) not between 1 and 24 then raise exception 'Selecione entre 1 e 24 competências.'; end if;
  perform financas.lock_company(c);
  foreach m in array months loop
    if m is null or extract(day from m)<>1 or not exists(select 1 from financas.income_sources s where s.company_id=c and s.id=source
      and date_trunc('month',s.starts_on)::date<=m and (s.ends_on is null or s.ends_on>=m))
      then raise exception 'Competência fora do período da fonte.'; end if;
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
      interval_months,start_time,end_time,break_minutes,weekdays,month_only,deduction_rules,deduction_origin,override_shared)
    values(c,source,m,'hourly',patch.hourly,base.overtime,patch.fixed_deduction,patch.percent_deduction,base.payday,
      base.interval_months,base.start_time,base.end_time,base.break_minutes,base.weekdays,true,patch.deduction_rules,patch.deduction_origin,patch.override_shared)
    on conflict(company_id,source_id,effective,month_only) do update
      set hourly=excluded.hourly,fixed_deduction=excluded.fixed_deduction,percent_deduction=excluded.percent_deduction,
        deduction_rules=excluded.deduction_rules,deduction_origin=excluded.deduction_origin,override_shared=excluded.override_shared;
  end loop;
end $$;
revoke execute on function financas.save_income_months(uuid,uuid,date[],jsonb) from public,anon;
grant execute on function financas.save_income_months(uuid,uuid,date[],jsonb) to authenticated;

create view financas.income_accounting with(security_invoker=true) as
select s.company_id,s.id source_id,p.company_id shared_company_id,p.professional_id shared_professional_id,
  p.month competence,p.gross,p.net,p.hours,p.hourly,p.tax_rate,p.tax,p.deductions,p.revision,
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
grant select on financas.income_accounting to authenticated;

create view financas.income_bonus_positions with(security_invoker=true) as
select s.company_id,s.id source_id,p.bonus_reserve reserve_id,b.balance,
  (select max(m.day) from financas.reserve_moves m where m.company_id=p.company_id and p.bonus_reserve in (m.source_id,m.destination_id)) last_day
from financas.income_sources s
join financas.companies personal on personal.id=s.company_id and personal.personal_owner=(select auth.uid())
join financas.professionals f on f.company_id=s.shared_company_id and f.id=s.shared_professional_id and f.user_id=personal.personal_owner
join financas.routine_people p on p.company_id=f.company_id and p.professional_id=f.id
join financas.reserve_balances b on b.company_id=p.company_id and b.id=p.bonus_reserve
where p.company_id in(select financas.my_companies());
grant select on financas.income_bonus_positions to authenticated;

create view financas.income_bonus_movements with(security_invoker=true) as
select s.company_id,s.id source_id,m.id,m.day,m.reference_month,m.kind,
  case when m.destination_id=p.bonus_reserve then m.amount else -m.amount end amount
from financas.income_sources s
join financas.companies personal on personal.id=s.company_id and personal.personal_owner=(select auth.uid())
join financas.professionals f on f.company_id=s.shared_company_id and f.id=s.shared_professional_id and f.user_id=personal.personal_owner
join financas.routine_people p on p.company_id=f.company_id and p.professional_id=f.id
join financas.reserve_moves m on m.company_id=p.company_id and p.bonus_reserve in (m.source_id,m.destination_id)
where p.company_id in(select financas.my_companies());
grant select on financas.income_bonus_movements to authenticated;

create or replace function financas.save_income_days(c uuid, source uuid, changes jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare count_saved integer;
begin
  if not exists(select 1 from financas.companies where id=c and personal_owner=(select auth.uid()))
    or c not in(select financas.writable_companies()) then raise exception 'Controle de horas privado.' using errcode='42501'; end if;
  if source is not null and exists(
    select 1 from jsonb_to_recordset(changes) input(day date) where not exists(
      select 1 from financas.income_sources s join lateral (
        select mode from financas.income_term_for_day(c,source,input.day)
      ) t on t.mode='hourly' where s.company_id=c and s.id=source and s.starts_on<=input.day and (s.ends_on is null or s.ends_on>=input.day)
    )
  ) then raise exception 'Fonte por hora indisponível para os dias selecionados.'; end if;
  count_saved:=financas.save_private_days(c,changes);
  update financas.work_entries w set income_source_id=source
  from jsonb_to_recordset(changes) i(day date,status text),financas.personal_clock k
  where w.company_id=c and k.company_id=c and w.professional_id=k.professional_id and w.day=i.day
    and w.mode='daily' and not w.cancelled and i.status='worked';
  return count_saved;
end $$;
create or replace view financas.work_values with (security_invoker=true) as
select w.company_id,w.id,w.professional_id,w.day,w.mode,w.days,w.hours,w.extra,w.notes,w.cancelled,
  v.total_hours,round((v.total_hours-w.extra)*r.hourly+w.extra*coalesce(r.overtime,r.hourly),2) gross,r.tax_rate,
  w.started_at,w.ended_at,w.break_minutes,w.extra_in_total,coalesce(w.income_source_id,linked.id) income_source_id
from financas.work_entries w
left join lateral (
  select s.id from financas.income_sources s join financas.personal_clock k on k.company_id=s.company_id
    and k.professional_id=w.professional_id
  join financas.income_term_for_day(w.company_id,s.id,w.day) linked_term on linked_term.mode='hourly'
  where w.income_source_id is null and s.company_id=w.company_id and s.shared_company_id is not null
    and s.active and w.day>=s.starts_on and (s.ends_on is null or w.day<=s.ends_on)
  order by s.starts_on desc,s.id limit 1
) linked on true
join lateral (
  select coalesce(source.hourly,legacy.hourly) hourly,source.overtime,
    coalesce(legacy.daily_hours,8) daily_hours,coalesce(legacy.tax_rate,0)::numeric(7,4) tax_rate
  from (select 1) seed
  left join lateral (select hourly,overtime from financas.income_term_for_day(w.company_id,coalesce(w.income_source_id,linked.id),w.day)) source on true
  left join lateral (select hourly,daily_hours,tax_rate from financas.rates r where r.company_id=w.company_id
    and r.professional_id=w.professional_id and r.valid_from<=w.day order by valid_from desc limit 1) legacy on true
  where coalesce(source.hourly,legacy.hourly) is not null
) r on true cross join lateral (select coalesce(w.hours,w.days*r.daily_hours)+case when w.extra_in_total then 0 else w.extra end total_hours) v
where not w.cancelled;

notify pgrst,'reload schema';
