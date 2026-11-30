create table financas.income_sources (
  company_id uuid not null references financas.companies,
  id uuid not null default gen_random_uuid(),
  name text not null check(length(trim(name)) between 1 and 120),
  starts_on date not null,
  ends_on date check(ends_on>=starts_on),
  active boolean not null default true,
  import_key text,
  primary key(company_id,id),
  unique(company_id,import_key)
);

create table financas.income_terms (
  company_id uuid not null,
  source_id uuid not null,
  effective date not null,
  mode text not null check(mode in ('fixed','hourly','variable','recurring')),
  gross numeric(14,2) check(gross>0),
  net numeric(14,2) check(net>0),
  hourly numeric(12,2) check(hourly>0),
  overtime numeric(12,2) check(overtime>=0),
  fixed_deduction numeric(14,2) not null default 0 check(fixed_deduction>=0),
  percent_deduction numeric(7,4) not null default 0 check(percent_deduction between 0 and 100),
  payday integer check(payday between 1 and 31),
  interval_months integer not null default 1 check(interval_months between 1 and 12),
  start_time time,
  end_time time,
  break_minutes integer check(break_minutes between 0 and 1439),
  weekdays integer check(weekdays between 1 and 127),
  primary key(company_id,source_id,effective),
  foreign key(company_id,source_id) references financas.income_sources,
  check(mode not in ('fixed','recurring') or gross is not null or net is not null),
  check(mode<>'hourly' or (num_nonnulls(hourly,start_time,end_time,break_minutes,weekdays)=5 and
    mod(extract(epoch from(end_time-start_time))/60+1440,1440)>break_minutes))
);

create table financas.income_history (
  company_id uuid not null,
  source_id uuid not null,
  competence date not null check(extract(day from competence)=1),
  gross numeric(14,2) check(gross>=0),
  net numeric(14,2) check(net>=0),
  hourly numeric(12,2) check(hourly>0),
  deductions jsonb not null default '{}' check(jsonb_typeof(deductions)='object'),
  origin text not null default 'manual',
  note text not null default '',
  revision integer not null default 1,
  primary key(company_id,source_id,competence),
  foreign key(company_id,source_id) references financas.income_sources,
  check(num_nonnulls(gross,net,hourly)>0)
);

do $$ declare relation text; begin
  foreach relation in array array['income_sources','income_terms','income_history'] loop
    execute format('alter table financas.%I enable row level security',relation);
    execute format('create policy income_personal_read on financas.%I for select to authenticated using (
      company_id in(select id from financas.companies where personal_owner=(select auth.uid())))',relation);
    execute format('create policy income_personal_insert on financas.%I for insert to authenticated with check (
      company_id in(select id from financas.companies where personal_owner=(select auth.uid())) and
      company_id in(select financas.writable_companies()))',relation);
    execute format('create policy income_personal_update on financas.%I for update to authenticated using (
      company_id in(select id from financas.companies where personal_owner=(select auth.uid())) and company_id in(select financas.writable_companies()))
      with check(company_id in(select id from financas.companies where personal_owner=(select auth.uid())) and company_id in(select financas.writable_companies()))',relation);
  end loop;
end $$;
grant select on financas.income_sources,financas.income_terms,financas.income_history to authenticated;
grant insert(company_id,id,name,starts_on,ends_on,active),update(name,starts_on,ends_on,active) on financas.income_sources to authenticated;
grant insert on financas.income_terms to authenticated;
grant insert(company_id,source_id,competence,gross,net,hourly,deductions,note),
  update(gross,net,hourly,deductions,note) on financas.income_history to authenticated;

create function financas.bump_income_history_revision() returns trigger language plpgsql set search_path='' as $$
begin
  new.revision:=old.revision+1;
  return new;
end $$;
revoke execute on function financas.bump_income_history_revision() from public,anon;
create trigger income_history_revision before update on financas.income_history for each row execute function financas.bump_income_history_revision();

alter table financas.titles add column income_source_id uuid,
  add foreign key(company_id,income_source_id) references financas.income_sources;
create unique index income_month_receipt on financas.titles(company_id,income_source_id,competence)
  where origin='income_recurring' and status<>'cancelled';
alter table financas.work_entries add column income_source_id uuid,
  add foreign key(company_id,income_source_id) references financas.income_sources;
alter table financas.user_preferences add column job_title text not null default '' check(length(job_title)<=120);

create function financas.ensure_income_clock(c uuid) returns void language plpgsql security definer set search_path='' as $$
declare p uuid; u uuid:=auth.uid();
begin
  if u is null or not exists(select 1 from financas.companies where id=c and personal_owner=u)
    or c not in(select financas.writable_companies()) then raise exception 'Espaço pessoal indisponível.' using errcode='42501'; end if;
  perform financas.lock_company(c);
  if exists(select 1 from financas.personal_clock where company_id=c) then return; end if;
  select id into p from financas.professionals where company_id=c and user_id=u order by id limit 1;
  if p is null then
    insert into financas.professionals(company_id,name,user_id)
      select c,name,u from financas.members where company_id=c and user_id=u returning id into p;
  end if;
  insert into financas.personal_clock(company_id,professional_id) values(c,p);
end $$;
revoke execute on function financas.ensure_income_clock(uuid) from public,anon;
grant execute on function financas.ensure_income_clock(uuid) to authenticated;

create function financas.save_income_source(c uuid, source uuid, details jsonb, term jsonb default null)
returns void language plpgsql set search_path='' as $$
declare s financas.income_sources:=jsonb_populate_record(null::financas.income_sources,details);
  v financas.income_terms:=jsonb_populate_record(null::financas.income_terms,term);
begin
  if exists(select 1 from financas.income_sources where company_id=c and id=source) then
    update financas.income_sources set name=s.name,starts_on=s.starts_on,ends_on=s.ends_on,active=s.active where company_id=c and id=source;
    if not found then raise exception 'Fonte indisponível.'; end if;
  else
    if term is null then raise exception 'Informe a primeira vigência.'; end if;
    insert into financas.income_sources(company_id,id,name,starts_on,ends_on,active) values(c,source,s.name,s.starts_on,s.ends_on,s.active);
  end if;
  if term is not null then
    if v.effective<s.starts_on or v.effective>s.ends_on then raise exception 'Vigência fora do período da fonte.'; end if;
    if v.mode='hourly' then perform financas.ensure_income_clock(c); end if;
    insert into financas.income_terms values(c,source,v.effective,v.mode,v.gross,v.net,v.hourly,v.overtime,v.fixed_deduction,
      v.percent_deduction,v.payday,v.interval_months,v.start_time,v.end_time,v.break_minutes,v.weekdays);
  end if;
end $$;
revoke execute on function financas.save_income_source(uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function financas.save_income_source(uuid,uuid,jsonb,jsonb) to authenticated;

create function financas.save_income_days(c uuid, source uuid, changes jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare count_saved integer;
begin
  if not exists(select 1 from financas.companies where id=c and personal_owner=(select auth.uid()))
    or c not in(select financas.writable_companies()) then raise exception 'Controle de horas privado.' using errcode='42501'; end if;
  if source is not null and exists(
    select 1 from jsonb_to_recordset(changes) input(day date) where not exists(
      select 1 from financas.income_sources s join lateral (
        select mode from financas.income_terms where company_id=c and source_id=source and effective<=input.day order by effective desc limit 1
      ) t on t.mode='hourly' where s.company_id=c and s.id=source and s.starts_on<=input.day and (s.ends_on is null or s.ends_on>=input.day)
    )
  ) then raise exception 'Fonte por hora indisponível para os dias selecionados.'; end if;
  count_saved:=financas.save_private_days(c,changes);
  update financas.work_entries w set income_source_id=source
  from jsonb_to_recordset(changes) i(day date,status text),financas.personal_clock k
  where w.company_id=c and k.company_id=c and w.professional_id=k.professional_id and w.day=i.day
    and w.mode='daily' and not w.cancelled and i.status='worked';
  return count_saved;
end $$;
revoke execute on function financas.save_income_days(uuid,uuid,jsonb) from public,anon;
grant execute on function financas.save_income_days(uuid,uuid,jsonb) to authenticated;

create function financas.provision_personal_workspace(target uuid, display_name text, initialize_preferences boolean default true) returns uuid
language plpgsql security invoker set search_path='' as $$
declare workspace uuid;
begin
  if target is null or not exists(select 1 from auth.users where id=target) or length(trim(display_name)) not between 1 and 80
    then raise exception 'Identifique a conta no Authentication e informe o nome de exibição.'; end if;
  perform financas.lock_company(target);
  insert into financas.companies(name,kind,personal_owner,icon) values('Minhas finanças','personal',target,'home')
    on conflict(personal_owner) where personal_owner is not null do nothing;
  select id into strict workspace from financas.companies where personal_owner=target;
  insert into financas.members(company_id,user_id,name,role,password_pending) values(workspace,target,trim(display_name),'owner',false)
    on conflict(company_id,user_id) do nothing;
  if initialize_preferences then
    insert into financas.user_preferences(user_id,display_name) values(target,trim(display_name)) on conflict(user_id) do nothing;
  end if;
  return workspace;
end $$;
revoke execute on function financas.provision_personal_workspace(uuid,text,boolean) from public,anon,authenticated;

create or replace function financas.ensure_personal_workspace() returns uuid
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); c uuid; display text;
begin
  if u is null then raise exception 'Sessão necessária.'; end if;
  if not exists(select 1 from financas.my_companies()) then return null; end if;
  select id into c from financas.companies where personal_owner=u;
  if c is not null then return c; end if;
  select name into display from financas.members where user_id=u and not password_pending order by company_id limit 1;
  return financas.provision_personal_workspace(u,left(display,80),false);
end $$;

create or replace function financas.validate_personal_realized_title() returns trigger language plpgsql
security invoker set search_path='' as $$
begin
  if new.origin in ('personal_expense','personal_extra','personal_salary','income_recurring','income_variable') and (
    new.direction<>case when new.origin='personal_expense' then 'out' else 'in' end
    or new.recurring_id is not null or new.payroll_professional_id is not null
    or not exists(select 1 from financas.companies where id=new.company_id and kind='personal')
    or extract(day from new.competence)<>1
  ) then raise exception 'Registro realizado inválido para este espaço.'; end if;
  if (new.origin in ('income_recurring','income_variable'))<>(new.income_source_id is not null)
    then raise exception 'Vincule o recebimento à fonte de renda.'; end if;
  return new;
end $$;
create or replace view financas.title_balances with (security_invoker=true) as
select t.company_id,t.id,t.title,t.party,t.direction,t.amount,t.competence,t.due,t.status,t.category_id,t.notes,
  t.recurring_id,t.payroll_professional_id,t.payroll_month,t.responsible,t.created_at,
  case when t.origin in ('personal_expense','personal_extra','personal_salary','income_recurring','income_variable') and t.status<>'cancelled' then t.amount else coalesce(x.settled,0) end settled,
  case when t.status='cancelled' or t.origin in ('personal_expense','personal_extra','personal_salary','income_recurring','income_variable') then 0 else t.amount-coalesce(x.settled,0) end outstanding,
  case when t.status='cancelled' then 'cancelled' when t.origin in ('personal_expense','personal_extra','personal_salary','income_recurring','income_variable') or x.settled=t.amount then 'settled'
    when t.due < (now() at time zone 'America/Bahia')::date then 'late' when x.settled>0 then 'partial' else 'open' end payment_status,
  t.purchased_on,t.payment_method,t.purchase_id,t.installment_no,t.installment_count,t.purchase_total,t.origin,t.income_source_id
from financas.titles t left join lateral (
  select sum(case when c.kind='reversal' then -c.amount else c.amount end) settled
  from financas.cash c where c.company_id=t.company_id and c.title_id=t.id
) x on true;

create or replace view financas.work_values with (security_invoker=true) as
select w.company_id,w.id,w.professional_id,w.day,w.mode,w.days,w.hours,w.extra,w.notes,w.cancelled,
  v.total_hours,round((v.total_hours-w.extra)*r.hourly+w.extra*coalesce(r.overtime,r.hourly),2) gross,r.tax_rate,
  w.started_at,w.ended_at,w.break_minutes,w.extra_in_total,w.income_source_id
from financas.work_entries w join lateral (
  select coalesce(source.hourly,legacy.hourly) hourly,source.overtime,
    coalesce(legacy.daily_hours,8) daily_hours,coalesce(legacy.tax_rate,0)::numeric(7,4) tax_rate
  from (select 1) seed
  left join lateral (select hourly,overtime from financas.income_terms it where it.company_id=w.company_id
    and it.source_id=w.income_source_id and it.effective<=w.day order by it.effective desc limit 1) source on true
  left join lateral (select hourly,daily_hours,tax_rate from financas.rates r where r.company_id=w.company_id
    and r.professional_id=w.professional_id and r.valid_from<=w.day order by valid_from desc limit 1) legacy on true
  where coalesce(source.hourly,legacy.hourly) is not null
) r on true cross join lateral (select coalesce(w.hours,w.days*r.daily_hours)+case when w.extra_in_total then 0 else w.extra end total_hours) v
where not w.cancelled;

create or replace function financas.save_my_preferences(patch jsonb) returns financas.user_preferences
language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid(); saved financas.user_preferences;
begin
  if u is null then raise exception 'Sessão necessária.' using errcode='42501'; end if;
  if patch is null or jsonb_typeof(patch)<>'object' or exists(
    select 1 from jsonb_object_keys(patch) k where k not in(
      'full_name','display_name','phone','birthday','bio','theme','accent','avatar_path','last_workspace','sidebar_style','workweek','city','state_code','job_title')
  ) then raise exception 'Preferência inválida.'; end if;
  if patch ? 'last_workspace' and patch->>'last_workspace' is not null and
    (patch->>'last_workspace')::uuid not in(select financas.my_companies()) then raise exception 'Espaço indisponível.' using errcode='42501'; end if;
  insert into financas.user_preferences(user_id) values(u) on conflict(user_id) do nothing;
  select * into strict saved from financas.user_preferences where user_id=u for update;
  saved:=jsonb_populate_record(saved,patch);
  update financas.user_preferences set full_name=saved.full_name,display_name=saved.display_name,phone=saved.phone,birthday=saved.birthday,
    bio=saved.bio,theme=saved.theme,accent=saved.accent,avatar_path=saved.avatar_path,last_workspace=saved.last_workspace,
    sidebar_style=saved.sidebar_style,workweek=saved.workweek,city=saved.city,state_code=saved.state_code,job_title=saved.job_title
    where user_id=u returning * into strict saved;
  return saved;
end $$;
notify pgrst,'reload schema';
