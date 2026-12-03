-- A declaração é exclusiva da competência. A preparação mensal não copia este campo.
alter table financas.routine_payroll add column reported_tax numeric(14,2)
  check (reported_tax >= 0 and reported_tax <> 'NaN'::numeric);
grant update(reported_tax) on financas.routine_payroll to authenticated;
create trigger review_reported_tax after update of reported_tax on financas.routine_payroll
  for each row when (old.reported_tax is distinct from new.reported_tax)
  execute function financas.reopen_routine_check();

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
  basis.hours as effective_hours,basis.days as effective_days,basis.origin as work_origin, p.reported_tax, round(x.gross*p.tax_rate/100,2) as estimated_tax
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
cross join lateral (select coalesce(p.reported_tax,round(x.gross*p.tax_rate/100,2)) as tax) t;

-- A agenda orienta competências futuras. As ocorrências existentes preservam seu histórico.
create policy obligation_schedule_edit on financas.routine_obligations
  for update to authenticated using (company_id in (select financas.writable_companies()))
  with check (company_id in (select financas.writable_companies()));
grant update(annual_month,active,value) on financas.routine_obligations to authenticated;
notify pgrst, 'reload schema';
