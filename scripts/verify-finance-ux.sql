select p.name, d.kind, d.amount, count(*) as confirmations,
  count(*) filter(where d.movement_id is not null or d.posted_day is not null) as with_movement_or_payment_day,
  min(d.month) as first_month,max(d.month) as last_month
from financas.routine_contributions d
join financas.companies c on c.id=d.company_id
join financas.professionals p on p.company_id=d.company_id and p.id=d.professional_id
where c.name='Luiz & Giovanni' and d.historical and d.cancelled_at is null
group by p.name,d.kind,d.amount order by p.name,d.kind;
