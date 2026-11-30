alter table financas.companies add column kind text not null default 'shared' check(kind in ('shared','personal')),
  add column personal_owner uuid references auth.users,
  add column icon text not null default 'wallet' check(icon in ('wallet','briefcase','home','star')),
  add constraint personal_has_owner check((kind='personal')=(personal_owner is not null));
create unique index one_personal_workspace on financas.companies(personal_owner) where personal_owner is not null;
alter table financas.members drop constraint members_role_check;
alter table financas.members add constraint members_role_check check(role in ('owner','admin','operator','viewer'));
create unique index one_workspace_owner on financas.members(company_id) where role='owner';
grant update(icon) on financas.companies to authenticated;

create or replace function financas.my_companies(admin_only boolean default false) returns setof uuid
language sql stable security definer set search_path='' as $$
  select m.company_id from financas.members m join financas.companies c on c.id=m.company_id
  where m.user_id=(select auth.uid()) and not m.password_pending
    and (c.kind='shared' or c.personal_owner=m.user_id)
    and (not admin_only or m.role in ('owner','admin'))
$$;
create function financas.writable_companies() returns setof uuid
language sql stable security definer set search_path='' as $$
  select m.company_id from financas.members m where m.user_id=(select auth.uid()) and m.role<>'viewer'
    and m.company_id in(select financas.my_companies())
$$;
revoke execute on function financas.writable_companies() from public,anon;
grant execute on function financas.writable_companies() to authenticated;
drop policy own_membership on financas.members;
create policy workspace_members on financas.members for select to authenticated using (
  user_id=(select auth.uid()) or company_id in(select financas.my_companies())
);

do $$ declare t text; begin
  foreach t in array array['titles','work_entries','recurring'] loop
    execute format('drop policy company_add on financas.%I',t);
    execute format('drop policy company_edit on financas.%I',t);
    execute format('create policy workspace_write on financas.%I for insert to authenticated with check(company_id in(select financas.writable_companies()))',t);
    execute format('create policy workspace_edit on financas.%I for update to authenticated using(company_id in(select financas.writable_companies()))',t);
  end loop;
end $$;
create function financas.guard_ledger_writer() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is not null and new.company_id not in(select financas.writable_companies()) then
    raise exception 'Este espaço está em modo somente leitura.' using errcode='42501';
  end if;
  return new;
end $$;
revoke execute on function financas.guard_ledger_writer() from public,anon;
create trigger guard_ledger_writer before insert on financas.cash for each row execute function financas.guard_ledger_writer();
create trigger guard_ledger_writer before insert on financas.reserve_moves for each row execute function financas.guard_ledger_writer();

create or replace function financas.set_member_role(c uuid,member_id uuid,new_role text) returns void
language plpgsql security definer set search_path='' as $$
declare caller_role text; target_role text;
begin
  perform financas.lock_company(c);
  if c not in(select financas.my_companies(true)) then raise exception 'Apenas administradores podem alterar permissões.'; end if;
  select m.role into caller_role from financas.members m where m.company_id=c and m.user_id=auth.uid();
  select m.role into target_role from financas.members m where m.company_id=c and m.user_id=member_id;
  if target_role is null or new_role not in ('admin','operator','viewer') then raise exception 'Perfil inválido.'; end if;
  if target_role='owner' or (caller_role<>'owner' and (target_role='admin' or new_role='admin') and member_id<>auth.uid()) then
    raise exception 'Apenas o proprietário pode gerenciar administradores.';
  end if;
  if target_role='admin' and new_role<>'admin' and not exists(
    select 1 from financas.members where company_id=c and user_id<>member_id and role in('owner','admin') and not password_pending
  ) then raise exception 'Mantenha pelo menos um administrador com acesso ativo.'; end if;
  update financas.members set role=new_role where company_id=c and user_id=member_id;
end $$;

create function financas.ensure_personal_workspace() returns uuid
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); c uuid; display text;
begin
  if u is null then raise exception 'Sessão necessária.'; end if;
  if not exists(select 1 from financas.my_companies()) then return null; end if;
  perform financas.lock_company(u);
  select id into c from financas.companies where personal_owner=u;
  if c is not null then return c; end if;
  select m.name into display from financas.members m where m.user_id=u and not m.password_pending order by m.company_id limit 1;
  insert into financas.companies(name,kind,personal_owner,icon) values('Minhas finanças','personal',u,'home') returning id into c;
  insert into financas.members(company_id,user_id,name,role,password_pending) values(c,u,display,'owner',false);
  return c;
end $$;
create function financas.create_shared_workspace(workspace_name text) returns uuid
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); c uuid; display text;
begin
  if not exists(select 1 from financas.my_companies()) then raise exception 'Sessão sem acesso ao Finanças.'; end if;
  if length(trim(workspace_name)) not between 1 and 100 then raise exception 'Informe um nome de até 100 caracteres.'; end if;
  select m.name into display from financas.members m where m.user_id=u and not m.password_pending order by m.company_id limit 1;
  insert into financas.companies(name,icon) values(trim(workspace_name),'briefcase') returning id into c;
  insert into financas.members(company_id,user_id,name,role,password_pending) values(c,u,display,'owner',false);
  return c;
end $$;
revoke execute on function financas.ensure_personal_workspace(),financas.create_shared_workspace(text) from public,anon;
grant execute on function financas.ensure_personal_workspace(),financas.create_shared_workspace(text) to authenticated;

create table financas.history_sources (
  company_id uuid not null references financas.companies, fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'),
  filename text not null, competence date, raw_rows jsonb not null, imported_at timestamptz not null default now(),
  primary key(company_id,fingerprint), check(competence is null or extract(day from competence)=1)
);
create table financas.history_entries (
  company_id uuid not null references financas.companies, id uuid not null default gen_random_uuid(),
  fingerprint text not null, source_line integer not null check(source_line>0), source_key text not null,
  competence date, confirmed_day date, kind text not null check(kind in ('expense','annual','payroll','planned_deduction','statement','reserve_plan','balance','calculation','hours','control')),
  label text not null check(length(trim(label))>0), person text, amount numeric(16,2), details jsonb not null default '{}',
  reviewed boolean not null default false, review_note text not null default '', issue text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
  primary key(company_id,id), unique(company_id,fingerprint,source_key),
  foreign key(company_id,fingerprint) references financas.history_sources,
  check(competence is null or extract(day from competence)=1),
  check(confirmed_day is null or (competence is not null and date_trunc('month',confirmed_day)::date=competence))
);
create index history_entries_month on financas.history_entries(company_id,competence,kind);
alter table financas.history_sources enable row level security;
alter table financas.history_entries enable row level security;
create policy historical_sources_read on financas.history_sources for select to authenticated using(company_id in(select financas.my_companies()));
create policy historical_entries_read on financas.history_entries for select to authenticated using(company_id in(select financas.my_companies()));
create policy historical_entries_edit on financas.history_entries for update to authenticated using(company_id in(select financas.writable_companies()));
grant select on financas.history_sources,financas.history_entries to authenticated;
grant update(label,amount,reviewed,review_note) on financas.history_entries to authenticated;
create function financas.track_history_update() returns trigger language plpgsql set search_path='' as $$
begin
  new.updated_at:=clock_timestamp();
  new.updated_by:=auth.uid();
  return new;
end $$;
revoke execute on function financas.track_history_update() from public,anon;
create trigger history_updated before update on financas.history_entries for each row execute function financas.track_history_update();
create trigger history_audit after update on financas.history_entries for each row execute function financas.audit_change();
notify pgrst,'reload schema';
