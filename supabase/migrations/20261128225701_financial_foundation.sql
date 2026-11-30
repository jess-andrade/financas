create schema if not exists financas;
revoke all on schema financas from public, anon;
grant usage on schema financas to authenticated, service_role;
alter default privileges in schema financas revoke execute on functions from public;

create table financas.companies (
  id uuid primary key default gen_random_uuid(), name text not null check (length(trim(name)) > 0)
);
create table financas.members (
  company_id uuid not null references financas.companies, user_id uuid not null references auth.users,
  name text not null, role text not null check (role in ('admin','operator')),
  password_pending boolean not null default true, primary key(company_id,user_id)
);
create index on financas.members(user_id);

create function financas.my_companies(admin_only boolean default false) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select company_id from financas.members where user_id = (select auth.uid())
    and not password_pending and (not admin_only or role = 'admin')
$$;
create function financas.complete_password_change() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from auth.users u join financas.members m on m.user_id=u.id
    where u.id=(select auth.uid()) and m.password_pending
    and u.encrypted_password is distinct from m.initial_password_hash) then
    raise exception 'Atualize a senha antes de liberar o acesso.';
  end if;
  update financas.members set password_pending=false, initial_password_hash=null where user_id=(select auth.uid());
end;
$$;
alter table financas.members add column initial_password_hash text;
create function financas.capture_password() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.password_pending then
    select encrypted_password into new.initial_password_hash from auth.users where id=new.user_id;
  end if;
  return new;
end;
$$;
create trigger capture_password before insert on financas.members for each row execute function financas.capture_password();

create table financas.accounts (
  company_id uuid not null references financas.companies, id uuid not null default gen_random_uuid(),
  name text not null, kind text not null check(kind in ('bank','cash','other')),
  active boolean not null default true, primary key(company_id,id), unique(company_id,name)
);
create table financas.categories (
  company_id uuid not null references financas.companies, id uuid not null default gen_random_uuid(),
  name text not null, direction text not null check(direction in ('in','out')),
  primary key(company_id,id), unique(company_id,name,direction), unique(company_id,id,direction)
);
create table financas.reserves (
  company_id uuid not null references financas.companies, id uuid not null default gen_random_uuid(),
  name text not null, purpose text not null default '', color text not null default '#31816b'
    check (color ~ '^#[0-9a-fA-F]{6}$'), icon text not null default 'vault' check(icon in ('vault','tax','gift','briefcase')),
  target numeric(14,2) not null default 0 check(target>=0),
  monthly numeric(14,2) not null default 0 check(monthly>=0),
  active boolean not null default true, primary key(company_id,id), unique(company_id,name)
);
create table financas.professionals (
  company_id uuid not null references financas.companies, id uuid not null default gen_random_uuid(),
  name text not null, user_id uuid, active boolean not null default true,
  primary key(company_id,id), unique(company_id,name), foreign key(company_id,user_id) references financas.members
);
create table financas.rates (
  company_id uuid not null, professional_id uuid not null, valid_from date not null,
  hourly numeric(12,2) not null check(hourly>0),
  daily_hours numeric(5,2) not null check(daily_hours>0 and daily_hours<=24),
  tax_rate numeric(7,4) not null check(tax_rate between 0 and 100),
  primary key(company_id,professional_id,valid_from), foreign key(company_id,professional_id) references financas.professionals
);
create table financas.deduction_rules (
  company_id uuid not null, id uuid not null default gen_random_uuid(), professional_id uuid not null,
  name text not null, kind text not null check(kind in ('fixed','percent','tax','custom')),
  amount numeric(14,4) not null check(amount>=0 and (kind<>'percent' or amount<=100)),
  treatment text not null default 'deduction' check(treatment in ('deduction','addition')),
  valid_from date not null, valid_until date check(valid_until>=valid_from), reserve_id uuid,
  primary key(company_id,id), foreign key(company_id,professional_id) references financas.professionals,
  foreign key(company_id,reserve_id) references financas.reserves,
  unique(company_id,professional_id,name,valid_from)
);
create table financas.work_entries (
  company_id uuid not null, id uuid not null default gen_random_uuid(), professional_id uuid not null,
  day date not null, mode text not null check(mode in ('daily','monthly','adjustment')),
  days numeric(5,2), hours numeric(7,2), extra numeric(7,2) not null default 0,
  notes text not null default '', cancelled boolean not null default false,
  primary key(company_id,id), foreign key(company_id,professional_id) references financas.professionals,
  check((days is null) <> (hours is null)), check(days is null or days between 0 and 31),
  check(hours is null or hours between -744 and 744), check(extra between 0 and 744),
  check(mode='adjustment' or (coalesce(hours,0)>=0 and (mode<>'daily' or coalesce(hours,0)+extra<=24) and (mode<>'daily' or coalesce(days,0)<=1))),
  check(mode<>'monthly' or extract(day from day)=1)
);
create index on financas.work_entries(company_id,professional_id,day) where not cancelled;
create unique index on financas.work_entries(company_id,professional_id,day,mode) where not cancelled and mode<>'adjustment';

create table financas.recurring (
  company_id uuid not null references financas.companies, id uuid not null default gen_random_uuid(),
  title text not null, party text not null default '', direction text not null check(direction in ('in','out')),
  amount numeric(14,2) not null check(amount>0), category_id uuid,
  every_months integer not null check(every_months between 1 and 120), first_due date, active boolean not null default true,
  primary key(company_id,id), foreign key(company_id,category_id,direction) references financas.categories(company_id,id,direction)
);
create table financas.titles (
  company_id uuid not null references financas.companies, id uuid not null default gen_random_uuid(),
  title text not null, party text not null default '', direction text not null check(direction in ('in','out')),
  amount numeric(14,2) not null check(amount>0), competence date not null, due date not null,
  status text not null default 'open' check(status in ('open','cancelled')), category_id uuid,
  notes text not null default '', recurring_id uuid, payroll_professional_id uuid, payroll_month date,
  responsible uuid not null default auth.uid(), created_at timestamptz not null default now(),
  primary key(company_id,id),
  foreign key(company_id,category_id,direction) references financas.categories(company_id,id,direction),
  foreign key(company_id,responsible) references financas.members,
  foreign key(company_id,recurring_id) references financas.recurring,
  foreign key(company_id,payroll_professional_id) references financas.professionals,
  unique(company_id,recurring_id,due),
  check ((payroll_professional_id is null)=(payroll_month is null)),
  check (payroll_month is null or (payroll_month=competence and extract(day from payroll_month)=1))
);
create index on financas.titles(company_id,competence);
create index on financas.titles(company_id,due) where status='open';
create unique index on financas.titles(company_id,payroll_professional_id,payroll_month,direction)
where payroll_professional_id is not null and status='open';
create table financas.cash (
  company_id uuid not null references financas.companies, id uuid not null,
  day date not null, kind text not null check(kind in ('receipt','payment','opening','transfer','reversal')),
  amount numeric(14,2) not null check(amount>0), source_id uuid, destination_id uuid,
  title_id uuid, reverses uuid, notes text not null default '',
  created_at timestamptz not null default now(), created_by uuid not null default auth.uid(),
  primary key(company_id,id), unique(company_id,reverses),
  foreign key(company_id,source_id) references financas.accounts,
  foreign key(company_id,destination_id) references financas.accounts,
  foreign key(company_id,title_id) references financas.titles, foreign key(company_id,reverses) references financas.cash,
  check(source_id is distinct from destination_id)
);
create index on financas.cash(company_id,day);
create index on financas.cash(company_id,title_id) where title_id is not null;
create unique index on financas.cash(company_id,destination_id) where kind='opening';
create table financas.reserve_moves (
  company_id uuid not null references financas.companies, id uuid not null,
  day date not null, amount numeric(14,2) not null check(amount>0),
  source_id uuid, destination_id uuid, notes text not null default '',
  kind text not null check(kind in ('deposit','withdrawal','transfer','adjustment')),
  created_at timestamptz not null default now(), created_by uuid not null default auth.uid(),
  primary key(company_id,id),
  foreign key(company_id,source_id) references financas.reserves,
  foreign key(company_id,destination_id) references financas.reserves,
  check(source_id is distinct from destination_id)
);
create index on financas.reserve_moves(company_id,day);
create table financas.closings (
  company_id uuid not null references financas.companies, month date not null check(extract(day from month)=1),
  status text not null check(status in ('draft','closed')), snapshot jsonb not null, reason text not null default '',
  updated_at timestamptz not null default now(), updated_by uuid not null default auth.uid(),
  primary key(company_id,month)
);
create table financas.audit (
  id bigint generated always as identity primary key, company_id uuid not null references financas.companies,
  actor uuid, entity text not null, action text not null, before_data jsonb, after_data jsonb,
  happened_at timestamptz not null default now()
);
create index on financas.audit(company_id,happened_at desc);
create table financas.settings (
  company_id uuid not null references financas.companies, key text not null, value jsonb not null,
  primary key(company_id,key)
);

do $$
declare t text;
begin
  foreach t in array array['companies','members','accounts','categories','reserves','professionals','rates','deduction_rules',
    'work_entries','recurring','titles','cash','reserve_moves','closings','audit','settings']
  loop
    execute format('alter table financas.%I enable row level security',t);
    if t='members' then
      execute 'create policy own_membership on financas.members for select to authenticated using (user_id=(select auth.uid()) or company_id in (select financas.my_companies(true)))';
      grant select(company_id,user_id,name,role,password_pending) on financas.members to authenticated;
    elsif t='companies' then
      execute 'create policy company_read on financas.companies for select to authenticated using (id in (select financas.my_companies()))';
      execute 'create policy company_update on financas.companies for update to authenticated using (id in (select financas.my_companies(true)))';
      grant select, update(name) on financas.companies to authenticated;
    else
      execute format('create policy company_read on financas.%I for select to authenticated using (company_id in (select financas.my_companies(%L)))',t,t='audit');
      execute format('grant select on financas.%I to authenticated',t);
      if t in ('accounts','categories','reserves','professionals','rates','deduction_rules','work_entries','recurring','titles','settings') then
        execute format('create policy company_add on financas.%I for insert to authenticated with check (company_id in (select financas.my_companies(%L)))',t,t not in ('work_entries','recurring','titles'));
        execute format('grant insert on financas.%I to authenticated',t);
      end if;
    end if;
  end loop;
  foreach t in array array['accounts','reserves','professionals','work_entries','recurring','titles','settings'] loop
    execute format('create policy company_edit on financas.%I for update to authenticated using (company_id in (select financas.my_companies(%L)))',t,t not in ('work_entries','recurring','titles'));
  end loop;
end $$;
grant update(name,active) on financas.accounts,financas.professionals to authenticated;
grant update(name,purpose,color,icon,target,monthly,active) on financas.reserves to authenticated;
grant update(day,mode,days,hours,extra,notes,cancelled) on financas.work_entries to authenticated;
grant update(title,party,amount,category_id,every_months,first_due,active) on financas.recurring to authenticated;
grant update(title,party,amount,competence,due,status,category_id,notes) on financas.titles to authenticated;
grant update(value) on financas.settings to authenticated;
grant select,insert,update on all tables in schema financas to service_role;
grant execute on function financas.my_companies(boolean),financas.complete_password_change() to authenticated;

create function financas.audit_change() returns trigger language plpgsql security definer set search_path='' as $$
declare b jsonb; a jsonb;
begin
  if tg_op <> 'INSERT' then b:=to_jsonb(old)-'initial_password_hash'; end if;
  if tg_op <> 'DELETE' then a:=to_jsonb(new)-'initial_password_hash'; end if;
  insert into financas.audit(company_id,actor,entity,action,before_data,after_data)
  values ((coalesce(a,b)->>case when tg_table_name='companies' then 'id' else 'company_id' end)::uuid,
    auth.uid(),tg_table_name,tg_op,b,a);
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['companies','members','accounts','categories','reserves','professionals','rates','deduction_rules',
    'work_entries','recurring','titles','cash','reserve_moves','closings','settings'] loop
    execute format('create trigger audit_change after insert or update or delete on financas.%I for each row execute function financas.audit_change()',t);
  end loop;
end $$;

create function financas.lock_company(c uuid) returns void language sql set search_path='' as $$
  select pg_advisory_xact_lock(hashtextextended(c::text,93841))
$$;
create function financas.check_open(c uuid,d date) returns void language plpgsql set search_path='' as $$
begin
  if exists(select 1 from financas.closings where company_id=c and month>=date_trunc('month',d)::date and status='closed') then
    raise exception 'Esta data afeta um fechamento confirmado. Reabra o período para continuar.';
  end if;
end $$;
create function financas.guard_write() returns trigger language plpgsql security definer set search_path='' as $$
declare c uuid := new.company_id; professional uuid; start_day date;
begin
  perform financas.lock_company(c);
  case tg_table_name
    when 'titles' then
      perform financas.check_open(c,new.competence);
      if tg_op='INSERT' and auth.uid() is not null then new.responsible:=auth.uid(); end if;
      if tg_op='UPDATE' then
        perform financas.check_open(c,old.competence);
        if coalesce((select sum(case when kind='reversal' then -amount else amount end) from financas.cash where company_id=c and title_id=old.id),0)
          > (case when new.status='cancelled' then 0 else new.amount end) then
          raise exception 'Estorne as baixas antes de cancelar ou reduzir abaixo do valor liquidado.';
        end if;
      end if;
    when 'work_entries' then
      perform financas.check_open(c,new.day);
      if tg_op='UPDATE' then perform financas.check_open(c,old.day); end if;
      if not new.cancelled then
        if not exists(select 1 from financas.rates where company_id=c and professional_id=new.professional_id and valid_from<=new.day) then
          raise exception 'Cadastre os parâmetros vigentes para a data.';
        end if;
        professional:=new.professional_id; start_day:=date_trunc('month',new.day)::date;
        if exists(select 1 from financas.work_entries w where w.company_id=c and w.professional_id=professional
          and w.day>=start_day and w.day<start_day+interval '1 month' and not w.cancelled and w.id<>new.id
          and ((new.mode='daily' and w.mode='monthly') or (new.mode='monthly' and w.mode='daily'))) then
          raise exception 'Use lançamento diário ou consolidado para o mesmo profissional e mês.';
        end if;
      end if;
    when 'rates','deduction_rules' then perform financas.check_open(c,new.valid_from);
    when 'cash','reserve_moves' then perform financas.check_open(c,new.day);
    else null;
  end case;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['titles','work_entries','rates','deduction_rules','cash','reserve_moves','reserves','accounts'] loop
    execute format('create trigger guard_write before insert or update on financas.%I for each row execute function financas.guard_write()',t);
  end loop;
end $$;

create view financas.title_balances with (security_invoker=true) as
select t.*, coalesce(x.settled,0) settled, case when t.status='cancelled' then 0 else t.amount-coalesce(x.settled,0) end outstanding,
  case when t.status='cancelled' then 'cancelled' when x.settled=t.amount then 'settled'
    when t.due < (now() at time zone 'America/Bahia')::date then 'late'
    when x.settled>0 then 'partial' else 'open' end payment_status
from financas.titles t left join lateral (
  select sum(case when c.kind='reversal' then -c.amount else c.amount end) settled
  from financas.cash c where c.company_id=t.company_id and c.title_id=t.id
) x on true;
create view financas.account_balances with (security_invoker=true) as
select a.*, coalesce((select sum(case when c.destination_id=a.id then c.amount else -c.amount end)
  from financas.cash c where c.company_id=a.company_id and a.id in (c.source_id,c.destination_id)),0) balance
from financas.accounts a;
create view financas.reserve_balances with (security_invoker=true) as
select r.*, coalesce((select sum(case when m.destination_id=r.id then m.amount else -m.amount end)
  from financas.reserve_moves m where m.company_id=r.company_id and r.id in(m.source_id,m.destination_id)),0) balance
from financas.reserves r;
grant select on financas.title_balances,financas.account_balances,financas.reserve_balances to authenticated;

create function financas.post_cash(c uuid, request uuid, d date, operation text, value numeric,
  source uuid default null, destination uuid default null, title uuid default null,
  reversal uuid default null, memo text default '') returns uuid
language plpgsql security definer set search_path='' as $$
declare item financas.title_balances%rowtype; prior financas.cash%rowtype;
begin
  if c not in(select financas.my_companies()) then raise exception 'Acesso negado'; end if;
  perform financas.lock_company(c);
  if exists(select 1 from financas.cash where company_id=c and id=request) then return request; end if;
  if d > (now() at time zone 'America/Bahia')::date then raise exception 'Informe uma data realizada.'; end if;
  if operation in ('receipt','payment') then
    select * into strict item from financas.title_balances t where t.company_id=c and t.id=post_cash.title;
    if item.outstanding<value or (operation='receipt')<>(item.direction='in') then raise exception 'Baixa incompatível com o título.'; end if;
    if (operation='receipt' and (destination is null or source is not null))
      or (operation='payment' and (source is null or destination is not null)) then raise exception 'Conta financeira inválida.'; end if;
  elsif operation='reversal' then
    select * into strict prior from financas.cash where company_id=c and id=reversal;
    if prior.kind='reversal' or d<prior.day or length(trim(memo))<3 then raise exception 'Informe data e motivo válidos para o estorno.'; end if;
    source:=prior.destination_id; destination:=prior.source_id; value:=prior.amount; title:=prior.title_id;
  elsif operation='opening' then
    if c not in(select financas.my_companies(true)) or destination is null or source is not null or title is not null
      then raise exception 'Saldo inicial requer conta e permissão de administrador.'; end if;
  elsif operation='transfer' then
    if source is null or destination is null or title is not null then raise exception 'Informe as duas contas da transferência.'; end if;
  else raise exception 'Operação inválida.';
  end if;
  if operation<>'reversal' and (select count(*) from financas.accounts where company_id=c and active and id in(source,destination))
    <> (case when source is null then 0 else 1 end)+(case when destination is null then 0 else 1 end)
    then raise exception 'Conta indisponível.'; end if;
  if operation<>'reversal' and reversal is not null then raise exception 'Estorno inválido.'; end if;
  insert into financas.cash(company_id,id,day,kind,amount,source_id,destination_id,title_id,reverses,notes)
    values(c,request,d,operation,value,source,destination,title,reversal,memo);
  return request;
end $$;
create function financas.move_reserve(c uuid, request uuid, d date, operation text, value numeric,
  source uuid default null, destination uuid default null, memo text default '') returns uuid
language plpgsql security definer set search_path='' as $$
begin
  if c not in(select financas.my_companies()) then raise exception 'Acesso negado'; end if;
  perform financas.lock_company(c);
  if exists(select 1 from financas.reserve_moves where company_id=c and id=request) then return request; end if;
  if d>(now() at time zone 'America/Bahia')::date or value is null or value<=0 then raise exception 'Data ou valor inválido.'; end if;
  if (operation='deposit' and (source is not null or destination is null))
    or (operation='withdrawal' and (source is null or destination is not null))
    or (operation='transfer' and (source is null or destination is null))
    or (operation='adjustment' and (c not in(select financas.my_companies(true)) or length(trim(memo))<3
      or (source is null)=(destination is null))) then raise exception 'Informe as caixinhas e os dados da operação.'; end if;
  if (select count(*) from financas.reserves where company_id=c and active and id in(source,destination))
    <> (case when source is null then 0 else 1 end)+(case when destination is null then 0 else 1 end)
    then raise exception 'Caixinha indisponível.'; end if;
  insert into financas.reserve_moves(company_id,id,day,kind,amount,source_id,destination_id,notes)
    values(c,request,d,operation,value,source,destination,memo);
  if source is not null and exists(
    select 1 from (select sum(sum(case when destination_id=source then amount else -amount end))
      over(order by day) balance, day from financas.reserve_moves
      where company_id=c and source in(source_id,destination_id) group by day) balances where balance<0
  ) then raise exception 'Saldo insuficiente na caixinha para essa data.'; end if;
  if source is null and (select coalesce(sum(balance),0) from financas.reserve_balances where company_id=c)
    > (select coalesce(sum(balance),0) from financas.account_balances where company_id=c)
    then raise exception 'Saldo financeiro insuficiente para reservar.'; end if;
  return request;
end $$;
grant execute on function financas.post_cash(uuid,uuid,date,text,numeric,uuid,uuid,uuid,uuid,text),
  financas.move_reserve(uuid,uuid,date,text,numeric,uuid,uuid,text) to authenticated;
revoke execute on all functions in schema financas from public, anon;

notify pgrst, 'reload schema';
