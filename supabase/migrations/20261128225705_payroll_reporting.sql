create view financas.work_values with (security_invoker=true) as
select w.*, v.total_hours, round(v.total_hours*r.hourly,2) gross, r.tax_rate
from financas.work_entries w join lateral (
  select hourly,daily_hours,tax_rate from financas.rates r where r.company_id=w.company_id
    and r.professional_id=w.professional_id and r.valid_from<=w.day order by valid_from desc limit 1
) r on true cross join lateral (select coalesce(w.hours,w.days*r.daily_hours)+w.extra total_hours) v
where not w.cancelled;

create view financas.payroll_base with (security_invoker=true) as
select company_id, professional_id, date_trunc('month',day)::date as month,
  sum(total_hours) hours,sum(gross) gross,round(sum(gross*tax_rate/100),2) tax
from financas.work_values group by 1,2,3;

create view financas.payroll_deductions with (security_invoker=true) as
select p.company_id,p.professional_id,p.month,r.id,r.name,r.treatment,r.reserve_id,
  case r.kind when 'percent' then round(p.gross*r.amount/100,2) when 'tax' then p.tax else round(r.amount,2) end amount
from financas.payroll_base p join lateral (
  select * from (
    select distinct on(name) * from financas.deduction_rules d
    where d.company_id=p.company_id and d.professional_id=p.professional_id and d.valid_from<p.month+interval '1 month'
    order by name,valid_from desc
  ) latest where valid_until is null or valid_until>=p.month
) r on true;

create view financas.payroll with (security_invoker=true) as
select p.*,coalesce(x.deductions,0) deductions, coalesce(x.additions,0) additions,
  p.gross-coalesce(x.deductions,0)+coalesce(x.additions,0) net,coalesce(x.allocated,0) allocated,
  coalesce((select sum(t.settled) from financas.title_balances t where t.company_id=p.company_id
    and t.payroll_professional_id=p.professional_id and t.payroll_month=p.month and t.direction='out'),0) paid
from financas.payroll_base p left join lateral (
  select sum(amount) filter(where treatment='deduction') deductions,sum(amount) filter(where treatment='addition') additions,
    sum(amount) filter(where treatment='deduction' and reserve_id is not null) allocated
  from financas.payroll_deductions d where d.company_id=p.company_id and d.professional_id=p.professional_id and d.month=p.month
) x on true;
grant select on financas.work_values,financas.payroll_base,financas.payroll_deductions,financas.payroll to authenticated;

create function financas.create_installments(c uuid, request uuid, description text, counterparty text, direction text,
  total numeric, count_installments integer, first_due date, competence date, category uuid, memo text) returns void
language plpgsql security invoker set search_path='' as $$
declare i integer; split numeric;
begin
  if count_installments not between 1 and 120 or total < count_installments * 0.01 then raise exception 'Parcelamento inválido.'; end if;
  split:=trunc(total/count_installments,2);
  for i in 0..count_installments-1 loop
    insert into financas.titles(company_id,id,title,party,direction,amount,competence,due,category_id,notes)
      values(c,md5(request::text||':'||i::text)::uuid,
        description||case when count_installments>1 then ' ('||(i+1)||'/'||count_installments||')' else '' end,
        counterparty,direction,case when i=count_installments-1 then total-split*i else split end,
        competence,(first_due+make_interval(months=>i))::date,category,memo)
      on conflict(company_id,id) do nothing;
  end loop;
end $$;
create function financas.generate_recurring(c uuid, through_date date) returns integer
language plpgsql security invoker set search_path='' as $$
declare affected integer;
begin
  if through_date > (now() at time zone 'America/Bahia')::date + interval '2 years' then raise exception 'Selecione um horizonte de até dois anos.'; end if;
  insert into financas.titles(company_id,title,party,direction,amount,competence,due,category_id,recurring_id)
  select r.company_id,r.title,r.party,r.direction,r.amount,date_trunc('month',d.due)::date,d.due,r.category_id,r.id
    from financas.recurring r cross join generate_series(0,240) n
    cross join lateral (select (r.first_due+make_interval(months=>n*r.every_months))::date due) d
    where r.company_id=c and r.active and d.due<=through_date
      and not exists(select 1 from financas.titles t where t.company_id=c and t.recurring_id=r.id and t.due=d.due)
    on conflict(company_id,recurring_id,due) do nothing;
  get diagnostics affected=row_count;
  return affected;
end $$;
grant execute on function financas.create_installments(uuid,uuid,text,text,text,numeric,integer,date,date,uuid,text),
  financas.generate_recurring(uuid,date) to authenticated;

create function financas.monthly_statement(c uuid, m date) returns jsonb
language sql stable security invoker set search_path='' as $$
with bounds as(select date_trunc('month',m)::date first, (date_trunc('month',m)+interval '1 month')::date last),
cash_scope as(select a.*, t.direction from financas.cash a left join financas.titles t on t.company_id=a.company_id and t.id=a.title_id
  cross join bounds b where a.company_id=c and a.day<b.last)
select jsonb_build_object(
  'initial',coalesce((select sum((case when destination_id is not null then amount else 0 end)-(case when source_id is not null then amount else 0 end)) from cash_scope,bounds where day<first),0),
  'final',coalesce((select sum((case when destination_id is not null then amount else 0 end)-(case when source_id is not null then amount else 0 end)) from cash_scope),0),
  'received',coalesce((select sum(case when kind='reversal' then -amount else amount end) from cash_scope,bounds where day>=first and direction='in'),0),
  'paid',coalesce((select sum(case when kind='reversal' then -amount else amount end) from cash_scope,bounds where day>=first and direction='out'),0),
  'deposits',coalesce((select sum(amount) from financas.reserve_moves,bounds where company_id=c and day>=first and day<last and kind='deposit'),0),
  'annual_provision',coalesce((select round(sum(amount)/12,2) from financas.recurring where company_id=c and active and direction='out' and every_months=12),0),
  'pending',coalesce((select jsonb_agg(to_jsonb(t) order by t.due) from financas.title_balances t,bounds where company_id=c and competence>=first and competence<last and outstanding>0),'[]'::jsonb),
  'payroll',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('name',pro.name,'lines',coalesce((select jsonb_agg(to_jsonb(d) order by d.name)
    from financas.payroll_deductions d where d.company_id=c and d.professional_id=p.professional_id and d.month=first),'[]'::jsonb)) order by pro.name)
    from financas.payroll p join financas.professionals pro on pro.company_id=p.company_id and pro.id=p.professional_id, bounds
    where p.company_id=c and p.month=first),'[]'::jsonb)
) where c in(select financas.my_companies())
$$;

create function financas.save_closing(c uuid,m date, operation text, explanation text default '') returns jsonb
language plpgsql security definer set search_path='' as $$
declare report jsonb; current_status text;
begin
  if c not in(select financas.my_companies(true)) then raise exception 'Apenas administradores podem gerenciar fechamentos.'; end if;
  perform financas.lock_company(c);
  m:=date_trunc('month',m)::date;
  select status into current_status from financas.closings where company_id=c and month=m;
  if operation='reopen' then
    if current_status is distinct from 'closed' or length(trim(explanation))<5 then raise exception 'Informe o motivo da reabertura.'; end if;
    if exists(select 1 from financas.closings where company_id=c and month>m and status='closed') then
      raise exception 'Reabra primeiro os fechamentos posteriores.';
    end if;
    update financas.closings set status='draft',reason=explanation,updated_at=now(),updated_by=auth.uid() where company_id=c and month=m returning snapshot into report;
    return report;
  end if;
  if operation not in ('draft','closed') or current_status='closed' then raise exception 'Operação de fechamento inválida.'; end if;
  if operation='closed' and m>=date_trunc('month',now() at time zone 'America/Bahia')::date then raise exception 'Confirme o fechamento após o fim do mês.'; end if;
  perform financas.check_open(c,m);
  report:=financas.monthly_statement(c,m);
  insert into financas.closings(company_id,month,status,snapshot,reason) values(c,m,operation,report,explanation)
    on conflict(company_id,month) do update set status=excluded.status,snapshot=excluded.snapshot,reason=excluded.reason,updated_at=now(),updated_by=auth.uid();
  return report;
end $$;
grant execute on function financas.monthly_statement(uuid,date),financas.save_closing(uuid,date,text,text) to authenticated;
revoke execute on all functions in schema financas from public, anon;
notify pgrst, 'reload schema';
