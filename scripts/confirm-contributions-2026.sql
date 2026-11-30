do $$
declare c uuid; owner_id uuid; candidate record;
begin
  select w.id,m.user_id into strict c,owner_id from financas.companies w
    join financas.routine r on r.company_id=w.id join financas.members m on m.company_id=w.id and m.role='owner'
    join auth.users a on a.id=m.user_id where w.kind='shared' and w.name='Luiz & Giovanni' and lower(a.email)='luiz.sntn@outlook.com';
  perform financas.lock_company(c);
  for candidate in
    select g::date as month,p.professional_id,k.kind,case k.kind when 'bonus' then p.bonus_reserve else r.expense_reserve end as box,
      case k.kind when 'bonus' then 500 else 250 end as amount
    from financas.routine_people p join financas.routine r on r.company_id=p.company_id
    cross join generate_series('2026-03-01'::date,'2026-11-01'::date,interval '1 month') g
    cross join (values('bonus'),('expense')) k(kind)
    where p.company_id=c
  loop
    if not exists(select 1 from financas.routine_deposits d where d.company_id=c and d.month=candidate.month and d.reserve_id=candidate.box)
      and not exists(select 1 from financas.reserve_moves m where m.company_id=c and m.destination_id=candidate.box
        and m.day>=candidate.month and m.day<candidate.month+interval '1 month'
        and not exists(select 1 from financas.routine_contributions cc where cc.company_id=c and cc.movement_id=m.id))
    then
      insert into financas.routine_contributions(company_id,month,professional_id,kind,reserve_id,amount,confirmed_by,historical,notes)
      values(c,candidate.month,candidate.professional_id,candidate.kind,candidate.box,candidate.amount,owner_id,true,
        'Confirmado pelo responsável em novembro de 2026 por competência. Data efetiva não informada; saldo histórico mantido para conciliação.')
      on conflict(company_id,month,professional_id,kind) do nothing;
    end if;
  end loop;
end $$;
