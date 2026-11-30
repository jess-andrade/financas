do $$
declare c uuid; owner_id uuid; private_id uuid; tax_box uuid; expense_box uuid; private_professional uuid; shared_professional uuid; moved integer; expected integer;
begin
  select w.id,m.user_id into strict c,owner_id
    from financas.companies w join financas.members m on m.company_id=w.id and m.role='owner'
    join auth.users a on a.id=m.user_id
    where w.name='Luiz & Giovanni' and w.kind='shared' and lower(a.email)='luiz.sntn@outlook.com';
  select id into strict private_id from financas.companies where kind='personal' and personal_owner=owner_id;
  select id into strict tax_box from financas.reserves where company_id=c and name='Impostos';
  select id into strict expense_box from financas.reserves where company_id=c and name='Despesas empresariais';
  insert into financas.routine values(c,tax_box,expense_box) on conflict do nothing;
  insert into financas.routine_people select c,p.id,b.id from financas.professionals p join financas.reserves b
    on b.company_id=p.company_id and b.name='Décimo terceiro '||p.name where p.company_id=c and p.active on conflict do nothing;
  if (select count(*) from financas.routine_people where company_id=c)<>2 then raise exception 'A rotina inicial requer as duas pessoas e suas reservas.'; end if;
  insert into financas.routine_obligations(company_id,label,value,annual_month,active,note) values
    (c,'Contabilidade',300,null,true,'Mensal · referência geral de R$ 3.600,00 anuais'),
    (c,'Alvará',175.56,2,true,''),(c,'PGR',400,8,true,''),(c,'PCSMO',400,8,true,''),
    (c,'ASO — Giovanni',60,8,true,''),(c,'ASO — Luiz',52,1,true,''),
    (c,'Taxa CREA (PGR)',null,null,false,'R$ 110,00 em maio de 2026; periodicidade e valor futuro a confirmar.')
    on conflict(company_id,label) do nothing;
  if not exists(select 1 from financas.recurring where company_id=c and title='Contabilidade' and every_months=1) then
    insert into financas.recurring(company_id,title,direction,amount,every_months,category_id)
      select c,'Contabilidade','out',300,1,id from financas.categories where company_id=c and name='Despesas empresariais' and direction='out';
  end if;
  update financas.history_entries set details=details||'{"confirmed_paid":true,"confirmation":"Confirmação das contas históricas pelo responsável. Data do pagamento não informada."}'::jsonb
    where company_id=c and kind='expense' and amount is not null and amount<>0 and not(details @> '{"confirmed_paid":true}'::jsonb);

  select id into strict shared_professional from financas.professionals where company_id=c and user_id=owner_id;
  insert into financas.professionals(company_id,name,user_id)
    select private_id,name,owner_id from financas.professionals where company_id=c and id=shared_professional
    on conflict(company_id,name) do nothing;
  select id into strict private_professional from financas.professionals where company_id=private_id and user_id=owner_id;
  insert into financas.rates(company_id,professional_id,valid_from,hourly,daily_hours,tax_rate)
    select private_id,private_professional,valid_from,hourly,8,tax_rate from financas.rates where company_id=c and professional_id=shared_professional
    on conflict do nothing;
  insert into financas.personal_clock(company_id,professional_id) values(private_id,private_professional) on conflict do nothing;

  insert into financas.history_sources(company_id,fingerprint,filename,competence,raw_rows,imported_at)
    select private_id,s.fingerprint,s.filename,s.competence,s.raw_rows,s.imported_at from financas.history_sources s
    where s.company_id=c and s.filename~*'^Horas - ' on conflict do nothing;
  insert into financas.history_entries(company_id,id,fingerprint,source_line,source_key,competence,confirmed_day,kind,label,person,amount,details,reviewed,review_note,issue,created_at,updated_at,updated_by)
    select private_id,h.id,h.fingerprint,h.source_line,h.source_key,h.competence,h.confirmed_day,h.kind,h.label,h.person,h.amount,h.details,h.reviewed,h.review_note,h.issue,h.created_at,h.updated_at,h.updated_by
    from financas.history_entries h join financas.history_sources s on s.company_id=h.company_id and s.fingerprint=h.fingerprint
    where h.company_id=c and s.filename~*'^Horas - ' on conflict do nothing;
  select count(*) into expected from financas.history_entries h join financas.history_sources s on s.company_id=h.company_id and s.fingerprint=h.fingerprint
    where h.company_id=c and s.filename~*'^Horas - ';
  select count(*) into moved from financas.history_entries h join financas.history_entries p
    on p.company_id=private_id and p.id=h.id and p.fingerprint=h.fingerprint and p.source_key=h.source_key
    join financas.history_sources s on s.company_id=h.company_id and s.fingerprint=h.fingerprint
    where h.company_id=c and s.filename~*'^Horas - ';
  if moved<>expected then raise exception 'A migração de horários não preservou todos os registros.'; end if;
  update financas.audit a set company_id=private_id where a.company_id=c and a.entity='history_entries'
    and exists(select 1 from financas.history_sources s where s.company_id=private_id and s.filename~*'^Horas - '
      and s.fingerprint=coalesce(a.after_data->>'fingerprint',a.before_data->>'fingerprint'));
  delete from financas.history_entries h using financas.history_sources s where s.company_id=c and h.company_id=c
    and h.fingerprint=s.fingerprint and s.filename~*'^Horas - ';
  delete from financas.history_sources where company_id=c and filename~*'^Horas - ';
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform financas.prepare_accounting_month(c,date_trunc('month',now() at time zone 'America/Bahia')::date);
end $$;
