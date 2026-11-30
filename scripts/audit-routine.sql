select
  (select count(*) from financas.user_preferences) as saved_profiles,
  (select count(*) from financas.user_preferences where length(full_name)>0 or length(display_name)>0) as personalized_profiles,
  (select count(*) from storage.objects where bucket_id='financas-avatars') as avatar_objects,
  (select count(*) from financas.history_entries where kind='expense' and amount is not null and amount<>0) as valued_monthly_expenses,
  (select count(*) from financas.history_entries where kind='expense' and (amount is null or amount=0)) as unvalued_monthly_expenses,
  (select count(*) from financas.history_entries where kind='payroll' and competence is not null) as monthly_salary_snapshots,
  (select count(distinct competence) from financas.history_entries where kind='payroll') as payroll_months,
  (select count(*) from financas.history_entries h join financas.companies c on c.id=h.company_id where h.kind='hours' and c.kind='shared') as private_hours_to_move,
  (select count(*) from financas.work_entries) as operational_hours;
