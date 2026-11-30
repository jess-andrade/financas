select set_config('request.jwt.claim.sub',(select id::text from auth.users where lower(email)='luiz.sntn@outlook.com'),true);
set local role authenticated;
select
  (select count(*) from financas.routine_people) as routine_people,
  (select count(*) from financas.routine_expenses e where e.month=date_trunc('month',now() at time zone 'America/Bahia')::date and e.payment_id is null) as current_month_pending,
  (select count(*) from financas.routine_payroll p where p.month=date_trunc('month',now() at time zone 'America/Bahia')::date and num_nonnulls(p.hours,p.gross_input)=0) as current_month_revenue_blank,
  (select count(*) from financas.history_entries h join financas.companies c on c.id=h.company_id where c.kind='shared' and h.kind='expense' and h.details->>'confirmed_paid'='true') as historical_expenses_paid,
  (select count(*) from financas.history_entries h join financas.companies c on c.id=h.company_id where c.kind='shared' and h.kind='hours') as shared_detailed_hours,
  (select count(*) from financas.history_entries h join financas.companies c on c.id=h.company_id where c.kind='personal' and h.kind='hours') as private_detailed_hours,
  (select sum((h.details->>'hours')::numeric) from financas.history_entries h where h.kind='hours') as imported_hours,
  (select count(*) from financas.cash) as cash_movements;
