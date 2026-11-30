create table financas.personal_clock (
  company_id uuid primary key references financas.companies, professional_id uuid not null,
  entry_at time not null default '07:30', exit_at time not null default '16:30',
  interval_minutes integer not null default 60 check(interval_minutes between 0 and 1440),
  foreign key(company_id,professional_id) references financas.professionals,
  check(mod(extract(epoch from (exit_at-entry_at))/60+1440,1440)>interval_minutes)
);
create table financas.personal_day_status (
  company_id uuid not null references financas.personal_clock, day date not null, status text not null check(status in('off','absent')),
  notes text not null default '', primary key(company_id,day)
);
alter table financas.personal_clock enable row level security;
alter table financas.personal_day_status enable row level security;
create policy owner_reads_clock on financas.personal_clock for select to authenticated using(company_id in(select financas.my_companies(true)));
create policy owner_updates_clock on financas.personal_clock for update to authenticated using(company_id in(select financas.my_companies(true)));
create policy owner_reads_day_status on financas.personal_day_status for select to authenticated using(company_id in(select financas.my_companies(true)));
grant select,update(entry_at,exit_at,interval_minutes) on financas.personal_clock to authenticated;
grant select on financas.personal_day_status to authenticated;

create function financas.save_private_days(c uuid, changes jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare p uuid; item record; changed integer:=0;
begin
  select k.professional_id into p from financas.personal_clock k join financas.companies w on w.id=k.company_id
    where k.company_id=c and w.personal_owner=auth.uid() and c in(select financas.writable_companies());
  if p is null then raise exception 'Controle de horas privado.' using errcode='42501'; end if;
  if jsonb_typeof(changes)<>'array' or jsonb_array_length(changes) not between 1 and 31 then raise exception 'Selecione entre 1 e 31 dias.'; end if;
  perform financas.lock_company(c);
  for item in select * from jsonb_to_recordset(changes) i(day date,status text,entry_at time,exit_at time,interval_minutes int,extra numeric,notes text) loop
    if item.day is null or item.day>(now() at time zone 'America/Bahia')::date then raise exception 'Selecione dias até hoje.'; end if;
    if exists(select 1 from financas.history_entries where company_id=c and kind='hours' and confirmed_day=item.day) then
      raise exception 'O dia já existe no histórico importado.'; end if;
    if item.status='worked' then
      if num_nonnulls(item.entry_at,item.exit_at,item.interval_minutes)<>3 then raise exception 'Informe início, saída e intervalo.'; end if;
      insert into financas.work_entries(company_id,professional_id,day,mode,hours,started_at,ended_at,break_minutes,extra,notes)
        values(c,p,item.day,'daily',0,item.entry_at,item.exit_at,item.interval_minutes,coalesce(item.extra,0),coalesce(item.notes,''))
        on conflict(company_id,professional_id,day,mode) where not cancelled and mode<>'adjustment'
        do update set started_at=excluded.started_at,ended_at=excluded.ended_at,break_minutes=excluded.break_minutes,extra=excluded.extra,notes=excluded.notes;
      delete from financas.personal_day_status where company_id=c and day=item.day;
    elsif item.status in('off','absent') then
      update financas.work_entries set cancelled=true where company_id=c and professional_id=p and day=item.day and mode='daily' and not cancelled;
      insert into financas.personal_day_status(company_id,day,status,notes) values(c,item.day,item.status,coalesce(item.notes,''))
        on conflict(company_id,day) do update set status=excluded.status,notes=excluded.notes;
    else raise exception 'Situação do dia inválida.'; end if;
    changed:=changed+1;
  end loop;
  return changed;
end $$;
create function financas.share_private_month(c uuid,target uuid,m date,basis text) returns void
language plpgsql security definer set search_path='' as $$
declare p uuid; personal_professional uuid; total numeric; affected integer;
begin
  select k.professional_id into personal_professional from financas.personal_clock k join financas.companies w on w.id=k.company_id
    where k.company_id=c and w.personal_owner=auth.uid() and c in(select financas.writable_companies());
  select r.professional_id into p from financas.routine_people r join financas.professionals f on f.company_id=r.company_id and f.id=r.professional_id
    where r.company_id=target and f.user_id=auth.uid() and target in(select financas.writable_companies());
  if personal_professional is null or p is null then raise exception 'Espaço de contabilidade indisponível.' using errcode='42501'; end if;
  if basis not in('hours','gross') then raise exception 'Escolha horas ou remuneração.'; end if;
  if exists(select 1 from financas.history_entries h join financas.professionals f on f.company_id=h.company_id and f.name=h.person
    where h.company_id=target and f.id=p and h.competence=m and h.kind='payroll')
    or exists(select 1 from financas.payroll where company_id=target and professional_id=p and month=m)
    then raise exception 'A remuneração já existe na contabilidade deste mês.'; end if;
  select case when basis='hours' then sum(total_hours) else sum(gross) end into total
    from financas.work_values where company_id=c and professional_id=personal_professional and day>=m and day<m+interval '1 month';
  if coalesce(total,0)<=0 then raise exception 'Não há horas operacionais neste mês para compartilhar.'; end if;
  perform financas.prepare_accounting_month(target,m);
  update financas.routine_payroll set hours=case when basis='hours' then total end,gross_input=case when basis='gross' then total end
    where company_id=target and month=m and professional_id=p and hours is null and gross_input is null;
  get diagnostics affected=row_count;
  if affected<>1 then raise exception 'A remuneração já foi preenchida para este mês.'; end if;
end $$;
revoke execute on function financas.save_private_days(uuid,jsonb),financas.share_private_month(uuid,uuid,date,text) from public,anon;
grant execute on function financas.save_private_days(uuid,jsonb),financas.share_private_month(uuid,uuid,date,text) to authenticated;
notify pgrst,'reload schema';
