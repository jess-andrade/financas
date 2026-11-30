revoke execute on function financas.create_shared_workspace(text) from public, anon, authenticated;

alter table financas.categories add column archived boolean not null default false;
grant update(archived) on financas.categories to authenticated;
alter table financas.categories drop constraint categories_icon_check,
  add check(icon in ('tag','food','home','transport','car','travel','health','education','cart','pet','fitness',
    'technology','wallet','investment','gift','leisure','briefcase','target','vault','tax','savings'));
alter table financas.reserves drop constraint reserves_icon_check,
  add check(icon in ('tag','food','home','transport','car','travel','health','education','cart','pet','fitness',
    'technology','wallet','investment','gift','leisure','briefcase','target','vault','tax','savings'));

create function financas.validate_personal_realized_title() returns trigger language plpgsql
security invoker set search_path='' as $$
begin
  if new.origin in ('personal_expense','personal_extra','personal_salary') and (
    new.direction<>case when new.origin='personal_expense' then 'out' else 'in' end
    or new.recurring_id is not null or new.payroll_professional_id is not null
    or not exists(select 1 from financas.companies where id=new.company_id and kind='personal')
    or extract(day from new.competence)<>1
  ) then raise exception 'Registro realizado inválido para este espaço.'; end if;
  return new;
end $$;
revoke execute on function financas.validate_personal_realized_title() from public, anon;
create trigger validate_personal_realized_title before insert or update on financas.titles
  for each row execute function financas.validate_personal_realized_title();
create unique index personal_salary_confirmed_once on financas.titles(company_id,competence)
  where origin='personal_salary' and status<>'cancelled';

create or replace view financas.title_balances with (security_invoker=true) as
select t.company_id,t.id,t.title,t.party,t.direction,t.amount,t.competence,t.due,t.status,t.category_id,t.notes,
  t.recurring_id,t.payroll_professional_id,t.payroll_month,t.responsible,t.created_at,
  case when t.origin in ('personal_expense','personal_extra','personal_salary') and t.status<>'cancelled' then t.amount else coalesce(x.settled,0) end settled,
  case when t.status='cancelled' or t.origin in ('personal_expense','personal_extra','personal_salary') then 0 else t.amount-coalesce(x.settled,0) end outstanding,
  case when t.status='cancelled' then 'cancelled' when t.origin in ('personal_expense','personal_extra','personal_salary') or x.settled=t.amount then 'settled'
    when t.due < (now() at time zone 'America/Bahia')::date then 'late' when x.settled>0 then 'partial' else 'open' end payment_status,
  t.purchased_on,t.payment_method,t.purchase_id,t.installment_no,t.installment_count,t.purchase_total,t.origin
from financas.titles t left join lateral (
  select sum(case when c.kind='reversal' then -c.amount else c.amount end) settled
  from financas.cash c where c.company_id=t.company_id and c.title_id=t.id
) x on true;

alter table financas.reminders
  add column event_kind text not null default 'reminder' check(event_kind in ('reminder','payment','receipt','personal')),
  add column event_amount numeric(14,2) check(event_amount>0);
grant update(event_kind,event_amount) on financas.reminders to authenticated;

create table financas.sheet_folders (
  company_id uuid not null references financas.companies,
  id uuid not null default gen_random_uuid(),
  parent_id uuid,
  name text not null check(length(trim(name)) between 1 and 100),
  primary key(company_id,id),
  foreign key(company_id,parent_id) references financas.sheet_folders(company_id,id),
  check(parent_id is distinct from id)
);
create index sheet_folders_parent on financas.sheet_folders(company_id,parent_id);
alter table financas.sheet_folders enable row level security;
create policy sheet_folders_read on financas.sheet_folders for select to authenticated
  using(company_id in(select financas.my_companies()));
create policy sheet_folders_write on financas.sheet_folders for all to authenticated
  using(company_id in(select financas.writable_companies()))
  with check(company_id in(select financas.writable_companies()));
grant select,insert,delete,update(name,parent_id) on financas.sheet_folders to authenticated;

create function financas.check_sheet_folder_tree() returns trigger language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.company_id::text,21));
  if new.parent_id is not null and exists(
    with recursive ancestry as (
      select id,parent_id from financas.sheet_folders where company_id=new.company_id and id=new.parent_id
      union
      select f.id,f.parent_id from financas.sheet_folders f join ancestry a on f.id=a.parent_id
        where f.company_id=new.company_id
    ) select 1 from ancestry where id=new.id
  ) then raise exception 'Uma pasta não pode conter a si mesma.'; end if;
  return new;
end $$;
revoke execute on function financas.check_sheet_folder_tree() from public, anon;
create trigger check_sheet_folder_tree before insert or update of parent_id on financas.sheet_folders
  for each row execute function financas.check_sheet_folder_tree();

alter table financas.custom_sheets
  add column folder_id uuid,
  add column original_ext text check(original_ext in ('csv','xlsx')),
  add column original_name text check(length(original_name) between 1 and 255),
  add foreign key(company_id,folder_id) references financas.sheet_folders(company_id,id);
create index custom_sheets_folder on financas.custom_sheets(company_id,folder_id);
create index custom_sheets_originals on financas.custom_sheets(company_id) where original_ext is not null;
grant update(folder_id) on financas.custom_sheets to authenticated;

create function financas.remove_sheet_folder(c uuid, folder uuid) returns void language plpgsql set search_path='' as $$
declare parent uuid;
begin
  select parent_id into parent from financas.sheet_folders where company_id=c and id=folder for update;
  if not found then raise exception 'Pasta indisponível.'; end if;
  update financas.custom_sheets set folder_id=parent where company_id=c and folder_id=folder;
  update financas.sheet_folders set parent_id=parent where company_id=c and parent_id=folder;
  delete from financas.sheet_folders where company_id=c and id=folder;
  if not found then raise exception 'Sem permissão para excluir a pasta.'; end if;
end $$;
revoke execute on function financas.remove_sheet_folder(uuid,uuid) from public, anon;
grant execute on function financas.remove_sheet_folder(uuid,uuid) to authenticated;

create function financas.check_original_sheet_quota() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.original_ext is not null then
    perform pg_advisory_xact_lock(hashtextextended(new.company_id::text,22));
    if (select count(*) from financas.custom_sheets s where company_id=new.company_id and original_ext is not null and
      (deleted_at is null or exists(select 1 from storage.objects o where o.bucket_id='finance-sheet-originals'
        and o.name=s.company_id::text||'/'||s.id::text||'.'||s.original_ext)))>=25
      then raise exception 'Limite de 25 arquivos originais por espaço.'; end if;
  end if;
  return new;
end $$;
revoke execute on function financas.check_original_sheet_quota() from public, anon;
create trigger check_original_sheet_quota before insert on financas.custom_sheets
  for each row execute function financas.check_original_sheet_quota();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('finance-sheet-originals','finance-sheet-originals',false,2000000,
  array['text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
create policy finance_original_read on storage.objects for select to authenticated using (
  bucket_id='finance-sheet-originals' and exists(select 1 from financas.custom_sheets s where
    s.original_ext is not null and storage.objects.name=s.company_id::text||'/'||s.id::text||'.'||s.original_ext
    and s.company_id in(select financas.my_companies()) and s.deleted_at is null)
);
create policy finance_original_add on storage.objects for insert to authenticated with check (
  bucket_id='finance-sheet-originals' and exists(select 1 from financas.custom_sheets s where
    s.original_ext is not null and storage.objects.name=s.company_id::text||'/'||s.id::text||'.'||s.original_ext
    and s.company_id in(select financas.writable_companies()) and s.deleted_at is null)
);
create policy finance_original_remove on storage.objects for delete to authenticated using (
  bucket_id='finance-sheet-originals' and exists(select 1 from financas.custom_sheets s where
    s.original_ext is not null and storage.objects.name=s.company_id::text||'/'||s.id::text||'.'||s.original_ext
    and s.company_id in(select financas.writable_companies()))
);

alter table financas.personal_pay_terms drop constraint personal_pay_terms_mode_check, drop constraint personal_pay_terms_check,
  add check(mode in ('fixed','hourly','variable')),
  add check(case mode when 'fixed' then coalesce(monthly_amount>0,false)
    when 'variable' then monthly_amount is null or monthly_amount>0 else monthly_amount is null end);

alter table financas.user_preferences
  add column city text not null default '' check(length(city)<=100),
  add column state_code text not null default '' check(state_code='' or state_code in
    ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'));

alter table financas.reserves add column hidden_at timestamptz check(hidden_at is null or not active);
grant update(hidden_at) on financas.reserves to authenticated;
create or replace view financas.reserve_balances with (security_invoker=true) as
select r.company_id,r.id,r.name,r.purpose,r.color,r.icon,r.target,r.monthly,r.active,
  coalesce((select sum(case when m.destination_id=r.id then m.amount else -m.amount end)
    from financas.reserve_moves m where m.company_id=r.company_id and r.id in(m.source_id,m.destination_id)),0) balance,
  r.target_day,r.completed_on,r.cover,r.hidden_at
from financas.reserves r;

create function financas.create_personal_goal(c uuid, box uuid, fields jsonb, initial numeric, posted date) returns void
language plpgsql set search_path='' as $$
declare r financas.reserves;
begin
  if not exists(select 1 from financas.companies where id=c and personal_owner=(select auth.uid()))
    or c not in(select financas.writable_companies()) then raise exception 'Espaço pessoal indisponível.' using errcode='42501'; end if;
  r:=jsonb_populate_record(null::financas.reserves,fields);
  if initial<0 or r.target_day<posted then raise exception 'Revise o saldo ou o prazo da meta.'; end if;
  insert into financas.reserves(company_id,id,name,purpose,icon,color,target,target_day,cover)
    values(c,box,r.name,r.purpose,r.icon,r.color,r.target,r.target_day,r.cover);
  if initial>0 then
    perform financas.save_personal_saving(c,gen_random_uuid(),box,posted,date_trunc('month',posted)::date,'adjustment',initial,'Saldo inicial',false);
  end if;
end $$;
revoke execute on function financas.create_personal_goal(uuid,uuid,jsonb,numeric,date) from public, anon;
grant execute on function financas.create_personal_goal(uuid,uuid,jsonb,numeric,date) to authenticated;

create function financas.save_personal_compensation(c uuid, effective date, pay_mode text, monthly numeric, pay_day integer,
  extra_rate numeric, hour_rate numeric, starts time, ends time, pause_minutes integer, weekdays integer)
returns void language plpgsql security definer set search_path='' as $$
declare
  u uuid:=auth.uid(); professional uuid; current_rate numeric; daily numeric;
begin
  if u is null or not exists(select 1 from financas.companies where id=c and personal_owner=u)
    or c not in(select financas.writable_companies()) then raise exception 'Espaço pessoal indisponível.' using errcode='42501'; end if;
  if effective<date_trunc('month',now() at time zone 'America/Bahia')::date
    then raise exception 'Escolha uma vigência atual ou futura.'; end if;
  perform financas.lock_company(c);
  if pay_mode='hourly' then
    daily:=(mod(extract(epoch from (ends-starts))/60+1440,1440)-pause_minutes)/60;
    if not coalesce(daily>0 and hour_rate>0 and weekdays between 1 and 127,false)
      then raise exception 'Informe um valor por hora, jornada válida e dias habituais.'; end if;
    select professional_id into professional from financas.personal_clock where company_id=c;
    if professional is null then
      insert into financas.professionals(company_id,name,user_id)
        select c,name,u from financas.members where company_id=c and user_id=u returning id into professional;
      insert into financas.personal_clock(company_id,professional_id,entry_at,exit_at,interval_minutes)
        values(c,professional,starts,ends,pause_minutes);
    else
      update financas.personal_clock set entry_at=starts,exit_at=ends,interval_minutes=pause_minutes where company_id=c;
    end if;
    select hourly into current_rate from financas.rates where company_id=c and professional_id=professional and valid_from=effective;
    if not found then
      insert into financas.rates(company_id,professional_id,valid_from,hourly,daily_hours,tax_rate)
        values(c,professional,effective,hour_rate,round(daily,2),0);
    elsif current_rate<>hour_rate then
      raise exception 'Já existe um valor por hora nessa data. Escolha outra vigência.';
    end if;
    insert into financas.user_preferences(user_id,workweek) values(u,weekdays) on conflict(user_id) do update set workweek=excluded.workweek;
  end if;
  insert into financas.personal_pay_terms(company_id,valid_from,mode,monthly_amount,payday,overtime_rate)
    values(c,effective,pay_mode,monthly,pay_day,extra_rate);
end $$;
revoke execute on function financas.save_personal_compensation(uuid,date,text,numeric,integer,numeric,numeric,time,time,integer,integer) from public, anon;
grant execute on function financas.save_personal_compensation(uuid,date,text,numeric,integer,numeric,numeric,time,time,integer,integer) to authenticated;

create or replace function financas.edit_reminder_occurrence(c uuid, reminder uuid, expected integer, occurrence date,
  scope text, changes jsonb default null) returns void
language plpgsql security invoker set search_path='' as $$
declare series financas.reminders; replacement financas.reminders;
begin
  if scope not in('once','future') or scope is null or occurrence is null then raise exception 'Escolha uma ocorrência válida.'; end if;
  select * into series from financas.reminders where company_id=c and id=reminder and revision=expected for update;
  if not found or series.repeat_rule='none' or occurrence<series.day or occurrence>series.repeat_until then raise exception 'Série indisponível.'; end if;
  if scope='once' then
    update financas.reminders set excluded_days=array_append(excluded_days,occurrence)
      where company_id=c and id=reminder and not occurrence=any(excluded_days);
    if not found then raise exception 'Ocorrência indisponível.'; end if;
  elsif occurrence=series.day then
    delete from financas.reminders where company_id=c and id=reminder;
    if not found then raise exception 'Série indisponível.'; end if;
  else
    update financas.reminders set repeat_until=occurrence-1 where company_id=c and id=reminder;
    if not found then raise exception 'Série indisponível.'; end if;
  end if;
  if changes is not null then
    replacement:=jsonb_populate_record(series,changes);
    insert into financas.reminders(company_id,day,label,done,start_time,all_day,description,color,repeat_rule,repeat_until,repeat_interval,event_kind,event_amount)
    values(c,replacement.day,replacement.label,replacement.done,replacement.start_time,replacement.all_day,replacement.description,replacement.color,
      case when scope='once' then 'none' else replacement.repeat_rule end,
      case when scope='once' then null else replacement.repeat_until end,replacement.repeat_interval,replacement.event_kind,replacement.event_amount);
  end if;
end $$;

create or replace function financas.save_my_preferences(patch jsonb) returns financas.user_preferences
language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid(); saved financas.user_preferences;
begin
  if u is null then raise exception 'Sessão necessária.' using errcode='42501'; end if;
  if patch is null or jsonb_typeof(patch)<>'object' or exists(
    select 1 from jsonb_object_keys(patch) k where k not in(
      'full_name','display_name','phone','birthday','bio','theme','accent','avatar_path','last_workspace','sidebar_style','workweek','city','state_code')
  ) then raise exception 'Preferência inválida.'; end if;
  if patch ? 'last_workspace' and patch->>'last_workspace' is not null and
    (patch->>'last_workspace')::uuid not in(select financas.my_companies()) then raise exception 'Espaço indisponível.' using errcode='42501'; end if;
  insert into financas.user_preferences(user_id) values(u) on conflict(user_id) do nothing;
  select * into strict saved from financas.user_preferences where user_id=u for update;
  saved:=jsonb_populate_record(saved,patch);
  update financas.user_preferences set full_name=saved.full_name,display_name=saved.display_name,phone=saved.phone,birthday=saved.birthday,
    bio=saved.bio,theme=saved.theme,accent=saved.accent,avatar_path=saved.avatar_path,last_workspace=saved.last_workspace,
    sidebar_style=saved.sidebar_style,workweek=saved.workweek,city=saved.city,state_code=saved.state_code
    where user_id=u returning * into strict saved;
  return saved;
end $$;
notify pgrst,'reload schema';
