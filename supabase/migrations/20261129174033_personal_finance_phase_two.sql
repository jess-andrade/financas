alter table financas.titles
  add column purchased_on date,
  add column payment_method text check(payment_method in ('pix','debit','credit','cash','boleto','transfer','other')),
  add column purchase_id uuid,
  add column installment_no smallint,
  add column installment_count smallint,
  add column purchase_total numeric(14,2),
  add column origin text not null default 'manual',
  add column external_id text,
  add column institution text,
  add column source_reference text,
  add column imported_at timestamptz,
  add constraint title_installment_metadata check (
    num_nonnulls(purchase_id,installment_no,installment_count,purchase_total)=0 or
    (num_nonnulls(purchase_id,installment_no,installment_count,purchase_total)=4 and
      installment_no between 1 and installment_count and installment_count between 2 and 120 and purchase_total>=amount)
  );
create unique index titles_external_origin_unique on financas.titles(company_id,origin,external_id) where external_id is not null;
create unique index titles_installment_unique on financas.titles(company_id,purchase_id,installment_no) where purchase_id is not null;
grant update(purchased_on,payment_method) on financas.titles to authenticated;
create or replace view financas.title_balances with (security_invoker=true) as
select t.company_id,t.id,t.title,t.party,t.direction,t.amount,t.competence,t.due,t.status,t.category_id,t.notes,
  t.recurring_id,t.payroll_professional_id,t.payroll_month,t.responsible,t.created_at,
  coalesce(x.settled,0) settled,case when t.status='cancelled' then 0 else t.amount-coalesce(x.settled,0) end outstanding,
  case when t.status='cancelled' then 'cancelled' when x.settled=t.amount then 'settled'
    when t.due < (now() at time zone 'America/Bahia')::date then 'late' when x.settled>0 then 'partial' else 'open' end payment_status,
  t.purchased_on,t.payment_method,t.purchase_id,t.installment_no,t.installment_count,t.purchase_total
from financas.titles t left join lateral (
  select sum(case when c.kind='reversal' then -c.amount else c.amount end) settled
  from financas.cash c where c.company_id=t.company_id and c.title_id=t.id
) x on true;

alter table financas.categories
  add column color text not null default '#5599dd' check(color ~ '^#[0-9a-fA-F]{6}$'),
  add column icon text not null default 'tag' check(icon in ('tag','food','home','travel','health','education','cart','pet'));
create policy personal_category_update on financas.categories for update to authenticated
using (direction='out' and company_id in(select id from financas.companies where personal_owner=(select auth.uid()))
  and company_id in(select financas.writable_companies()))
with check (direction='out' and company_id in(select id from financas.companies where personal_owner=(select auth.uid()))
  and company_id in(select financas.writable_companies()));
grant update(name,color,icon) on financas.categories to authenticated;

create table financas.personal_pay_terms (
  company_id uuid not null references financas.companies,
  valid_from date not null check(extract(day from valid_from)=1),
  mode text not null check(mode in ('hourly','fixed')),
  monthly_amount numeric(14,2),
  payday smallint check(payday between 1 and 31),
  overtime_rate numeric(14,2) check(overtime_rate>=0),
  primary key(company_id,valid_from),
  check((mode='fixed' and monthly_amount is not null and monthly_amount>0) or (mode='hourly' and monthly_amount is null))
);
alter table financas.personal_pay_terms enable row level security;
create policy personal_pay_terms_read on financas.personal_pay_terms for select to authenticated
using (company_id in(select id from financas.companies where personal_owner=(select auth.uid()))
  and company_id in(select financas.my_companies()));
create policy personal_pay_terms_add on financas.personal_pay_terms for insert to authenticated
with check (company_id in(select id from financas.companies where personal_owner=(select auth.uid()))
  and company_id in(select financas.writable_companies()));
grant select,insert on financas.personal_pay_terms to authenticated;

create table financas.personal_holidays (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  day date not null,
  name text check(name is null or length(trim(name)) between 1 and 100),
  works boolean not null default false,
  primary key(user_id,day)
);
alter table financas.personal_holidays enable row level security;
create policy personal_holidays_own on financas.personal_holidays for all to authenticated
using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
grant select,insert,update(name,works),delete on financas.personal_holidays to authenticated;

alter table financas.reminders drop constraint reminders_repeat_rule_check,
  add constraint reminders_repeat_rule_check check(repeat_rule in ('none','daily','weekly','monthly','yearly','interval')),
  add column repeat_until date check(repeat_until>=day),
  add column repeat_interval smallint not null default 1 check(repeat_interval between 1 and 366),
  add column excluded_days date[] not null default '{}' check(cardinality(excluded_days)<=2000);
grant update(repeat_until,repeat_interval,excluded_days) on financas.reminders to authenticated;

create function financas.edit_reminder_occurrence(c uuid, reminder uuid, expected integer, occurrence date,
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
    insert into financas.reminders(company_id,day,label,done,start_time,all_day,description,color,repeat_rule,repeat_until,repeat_interval)
    values(c,replacement.day,replacement.label,replacement.done,replacement.start_time,replacement.all_day,replacement.description,replacement.color,
      case when scope='once' then 'none' else replacement.repeat_rule end,
      case when scope='once' then null else replacement.repeat_until end,replacement.repeat_interval);
  end if;
end $$;
revoke execute on function financas.edit_reminder_occurrence(uuid,uuid,integer,date,text,jsonb) from public,anon;
grant execute on function financas.edit_reminder_occurrence(uuid,uuid,integer,date,text,jsonb) to authenticated;

alter table financas.reserves
  add column target_day date,
  add column completed_on date,
  add column cover text check(cover is null or (
    length(cover)<=240000 and cover ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'
  ));
grant update(target_day,completed_on,cover) on financas.reserves to authenticated;
create or replace view financas.reserve_balances with (security_invoker=true) as
select r.company_id,r.id,r.name,r.purpose,r.color,r.icon,r.target,r.monthly,r.active,
  coalesce((select sum(case when m.destination_id=r.id then m.amount else -m.amount end)
    from financas.reserve_moves m where m.company_id=r.company_id and r.id in(m.source_id,m.destination_id)),0) balance,
  r.target_day,r.completed_on,r.cover
from financas.reserves r;

alter table financas.reserve_moves
  add column reference_month date check(extract(day from reference_month)=1),
  add column personal_entry boolean not null default false;

create function financas.save_personal_saving(c uuid, movement uuid, box uuid, posted date, competence date,
  operation text, value numeric, memo text, edit boolean default false) returns void
language plpgsql security definer set search_path='' as $$
declare existing financas.reserve_moves%rowtype;
begin
  if not exists(select 1 from financas.companies where id=c and personal_owner=auth.uid())
    or not exists(select 1 from financas.writable_companies() w(id) where w.id=c)
  then raise exception 'Acesso negado.' using errcode='42501'; end if;
  perform financas.lock_company(c);
  if not exists(select 1 from financas.reserves where company_id=c and id=box and active) then
    raise exception 'Caixinha indisponível.';
  end if;
  select * into existing from financas.reserve_moves where company_id=c and id=movement;
  if edit and (existing.id is null or not existing.personal_entry or box is distinct from coalesce(existing.source_id,existing.destination_id)) then
    raise exception 'Movimentação indisponível.';
  end if;
  if operation='delete' and edit then
    perform financas.check_open(c,existing.day);
    delete from financas.reserve_moves where company_id=c and id=movement;
  else
    if operation is null or operation not in('deposit','withdrawal','adjustment') or posted is null or competence is null
      or posted>(now() at time zone 'America/Bahia')::date or value is null or value<=0 then
      raise exception 'Data, valor ou tipo de movimento inválido.';
    end if;
    if edit then
      perform financas.check_open(c,existing.day);
      update financas.reserve_moves set day=posted,reference_month=competence,amount=value,notes=coalesce(memo,''),
        kind=operation,source_id=case when operation='withdrawal' then box end,
        destination_id=case when operation<>'withdrawal' then box end
        where company_id=c and id=movement;
    else
      insert into financas.reserve_moves(company_id,id,day,reference_month,kind,amount,source_id,destination_id,notes,personal_entry)
      values(c,movement,posted,competence,operation,value,case when operation='withdrawal' then box end,
        case when operation<>'withdrawal' then box end,coalesce(memo,''),true);
    end if;
  end if;
  if exists(select 1 from (
    select sum(sum(case when destination_id=box then amount else -amount end)) over(order by day) balance
    from financas.reserve_moves where company_id=c and box in(source_id,destination_id) group by day
  ) running where balance<0) then raise exception 'Saldo insuficiente na caixinha nessa data.'; end if;
end $$;
revoke execute on function financas.save_personal_saving(uuid,uuid,uuid,date,date,text,numeric,text,boolean) from public,anon;
grant execute on function financas.save_personal_saving(uuid,uuid,uuid,date,date,text,numeric,text,boolean) to authenticated;
notify pgrst,'reload schema';
