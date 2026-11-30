create or replace function financas.monthly_statement(c uuid, m date) returns jsonb
language sql stable security invoker set search_path='' as $$
with bounds as (
  select date_trunc('month',m)::date first_day, (date_trunc('month',m)+interval '1 month')::date next_month
),
cash_scope as (
  select a.*, t.direction,
    (case when a.destination_id is not null then a.amount else 0 end)
    -(case when a.source_id is not null then a.amount else 0 end) cash_delta,
    case when a.kind='reversal' then -a.amount else a.amount end settled_delta
  from financas.cash a left join financas.titles t on t.company_id=a.company_id and t.id=a.title_id
  cross join bounds b where a.company_id=c and a.day<b.next_month
),
balances as (
  select t.*, coalesce(x.settled,0) settled,
    t.amount-coalesce(x.settled,0) outstanding
  from financas.titles t cross join bounds b left join lateral (
    select sum(a.settled_delta) settled from cash_scope a where a.title_id=t.id
  ) x on true
  where t.company_id=c and t.competence>=b.first_day and t.competence<b.next_month and t.status<>'cancelled'
)
select jsonb_build_object(
  'initial',coalesce((select sum(cash_delta) from cash_scope,bounds where day<first_day),0),
  'final',coalesce((select sum(cash_delta) from cash_scope),0),
  'received',coalesce((select sum(settled_delta) from cash_scope,bounds where day>=first_day and direction='in'),0),
  'paid',coalesce((select sum(settled_delta) from cash_scope,bounds where day>=first_day and direction='out'),0),
  'expected_income',coalesce((select sum(amount) from balances where direction='in'),0),
  'expected_expenses',coalesce((select sum(amount) from balances where direction='out'),0),
  'deposits',coalesce((select sum(amount) from financas.reserve_moves,bounds
    where company_id=c and day>=first_day and day<next_month and kind='deposit'),0),
  'annual_provision',coalesce((select round(sum(amount)/12,2) from financas.recurring
    where company_id=c and active and direction='out' and every_months=12),0),
  'pending',coalesce((select jsonb_agg(to_jsonb(t) order by t.due) from balances t where outstanding>0),'[]'::jsonb),
  'payroll',coalesce((
    select jsonb_agg(to_jsonb(p)||jsonb_build_object('name',pro.name,
      'paid',coalesce((select sum(t.settled) from balances t where t.payroll_professional_id=p.professional_id
        and t.payroll_month=p.month and t.direction='out'),0),
      'lines',coalesce((select jsonb_agg(to_jsonb(d) order by d.name) from financas.payroll_deductions d
        where d.company_id=c and d.professional_id=p.professional_id and d.month=first_day),'[]'::jsonb)
    ) order by pro.name)
    from financas.payroll p join financas.professionals pro on pro.company_id=p.company_id and pro.id=p.professional_id, bounds
    where p.company_id=c and p.month=first_day
  ),'[]'::jsonb)
) where c in(select financas.my_companies())
$$;
notify pgrst, 'reload schema';
