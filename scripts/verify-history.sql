select c.name,c.kind,
  (select count(*) from financas.history_sources s where s.company_id=c.id) sources,
  (select count(*) from financas.history_entries h where h.company_id=c.id) records,
  (select count(*) from financas.history_entries h where h.company_id=c.id and h.issue is not null) flagged,
  (select count(*) from financas.cash m where m.company_id=c.id) cash_movements,
  (select count(*) from financas.reserve_moves m where m.company_id=c.id) reserve_movements
from financas.companies c where c.name in('Luiz & Giovanni','Minhas finanças') order by c.kind;
