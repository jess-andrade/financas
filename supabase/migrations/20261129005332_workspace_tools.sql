create table financas.user_preferences (
  user_id uuid primary key references auth.users default auth.uid(),
  full_name text not null default '', display_name text not null default '', phone text not null default '',
  birthday date, bio text not null default '', theme text not null default 'dark' check(theme in('dark','light')),
  accent text not null default '#b5a7fc' check(accent~'^#[0-9a-fA-F]{6}$'), avatar_path text,
  last_workspace uuid references financas.companies,
  check(length(full_name)<=160 and length(display_name)<=80 and length(phone)<=40 and length(bio)<=500),
  check(avatar_path is null or avatar_path=(user_id::text||'/profile'))
);
alter table financas.user_preferences enable row level security;
create policy preferences_own on financas.user_preferences for all to authenticated using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
grant select,insert,update on financas.user_preferences to authenticated;

create table financas.workspace_invites (
  company_id uuid not null references financas.companies, id uuid not null default gen_random_uuid(), email text not null,
  role text not null check(role in('operator','viewer','admin')), token_hash bytea not null unique,
  created_by uuid not null references auth.users, expires_at timestamptz not null, accepted_at timestamptz, revoked_at timestamptz,
  primary key(company_id,id)
);
alter table financas.workspace_invites enable row level security;
create policy invites_admin_read on financas.workspace_invites for select to authenticated using(company_id in(select financas.my_companies(true)));
grant select(company_id,id,email,role,expires_at,accepted_at,revoked_at) on financas.workspace_invites to authenticated;
create function financas.create_workspace_invite(c uuid,recipient text,member_role text) returns uuid
language plpgsql security definer set search_path='' as $$
declare token uuid:=gen_random_uuid(); u uuid:=auth.uid();
begin
  if c not in(select financas.my_companies(true)) or not exists(select 1 from financas.companies where id=c and kind='shared')
    then raise exception 'Convites são restritos aos administradores de espaços compartilhados.'; end if;
  if member_role not in('operator','viewer','admin') or
    (member_role='admin' and not exists(select 1 from financas.members where company_id=c and user_id=u and role='owner'))
    then raise exception 'Sem permissão para atribuir este perfil.'; end if;
  recipient:=lower(trim(recipient));
  if length(recipient)>254 or recipient!~'^[^ @]+@[^ @]+\.[^ @]+$' then raise exception 'E-mail inválido.'; end if;
  insert into financas.workspace_invites(company_id,email,role,token_hash,created_by,expires_at)
  values(c,recipient,member_role,sha256(convert_to(token::text,'UTF8')),u,now()+interval '7 days');
  return token;
end $$;
create function financas.accept_workspace_invite(token uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); invitation financas.workspace_invites%rowtype; identity_email text;
begin
  select lower(email) into identity_email from auth.users where id=u and email_confirmed_at is not null;
  select * into invitation from financas.workspace_invites where token_hash=sha256(convert_to(token::text,'UTF8')) for update;
  if identity_email is null or identity_email is distinct from invitation.email or invitation.expires_at<=now()
    or invitation.accepted_at is not null or invitation.revoked_at is not null then raise exception 'Convite inválido ou expirado.'; end if;
  insert into financas.members(company_id,user_id,name,role,password_pending)
    values(invitation.company_id,u,split_part(identity_email,'@',1),invitation.role,false)
    on conflict(company_id,user_id) do nothing;
  update financas.workspace_invites set accepted_at=now() where company_id=invitation.company_id and id=invitation.id;
  return invitation.company_id;
end $$;
create function financas.revoke_workspace_invite(c uuid,invitation uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if c not in(select financas.my_companies(true)) then raise exception 'Acesso negado.'; end if;
  update financas.workspace_invites set revoked_at=now() where company_id=c and id=invitation and accepted_at is null;
end $$;
revoke execute on function financas.create_workspace_invite(uuid,text,text),
  financas.accept_workspace_invite(uuid),financas.revoke_workspace_invite(uuid,uuid) from public,anon;
grant execute on function financas.create_workspace_invite(uuid,text,text),
  financas.accept_workspace_invite(uuid),financas.revoke_workspace_invite(uuid,uuid) to authenticated;

create table financas.custom_sheets (
  company_id uuid not null references financas.companies, id uuid not null default gen_random_uuid(),
  name text not null check(length(trim(name)) between 1 and 100), description text not null default '' check(length(description)<=500),
  icon text not null default 'table' check(icon in('table','wallet','target','calendar')),
  color text not null default '#b5a7fc' check(color~'^#[0-9a-fA-F]{6}$'), columns jsonb not null default '[]',
  archived boolean not null default false, deleted_at timestamptz, updated_at timestamptz not null default now(),
  created_by uuid not null default auth.uid() references auth.users, updated_by uuid not null default auth.uid() references auth.users,
  revision integer not null default 1, primary key(company_id,id),
  check(jsonb_typeof(columns)='array')
);
create table financas.custom_rows (
  company_id uuid not null, sheet_id uuid not null, id uuid not null default gen_random_uuid(),
  cells jsonb not null default '{}', archived boolean not null default false, revision integer not null default 1,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  created_by uuid not null default auth.uid() references auth.users, updated_by uuid not null default auth.uid() references auth.users,
  primary key(company_id,sheet_id,id), foreign key(company_id,sheet_id) references financas.custom_sheets,
  check(jsonb_typeof(cells)='object')
);
create index custom_rows_sequence on financas.custom_rows(company_id,sheet_id,created_at,id) where not archived;
create table financas.sheet_favorites (
  user_id uuid not null default auth.uid() references auth.users, company_id uuid not null, sheet_id uuid not null,
  primary key(user_id,company_id,sheet_id), foreign key(company_id,sheet_id) references financas.custom_sheets
);
create table financas.reminders (
  company_id uuid not null references financas.companies, id uuid not null default gen_random_uuid(), day date not null,
  label text not null check(length(trim(label)) between 1 and 180), done boolean not null default false,
  created_by uuid not null default auth.uid() references auth.users, primary key(company_id,id)
);
create index reminders_by_day on financas.reminders(company_id,day);
do $$ declare t text; begin
  foreach t in array array['custom_sheets','custom_rows','reminders'] loop
    execute format('alter table financas.%I enable row level security',t);
    execute format('create policy rows_read on financas.%I for select to authenticated using (company_id in(select financas.my_companies()))',t);
    execute format('create policy rows_add on financas.%I for insert to authenticated with check (company_id in(select financas.writable_companies()) and created_by=(select auth.uid()))',t);
    execute format('create policy rows_edit on financas.%I for update to authenticated using (company_id in(select financas.writable_companies()))',t);
    execute format('grant select,insert on financas.%I to authenticated',t);
  end loop;
end $$;
grant update(name,description,icon,color,columns,archived,deleted_at) on financas.custom_sheets to authenticated;
grant update(cells,archived) on financas.custom_rows to authenticated;
grant update(day,label,done) on financas.reminders to authenticated;
alter table financas.sheet_favorites enable row level security;
create policy own_favorites on financas.sheet_favorites for all to authenticated
 using(user_id=(select auth.uid()) and company_id in(select financas.my_companies()))
 with check(user_id=(select auth.uid()) and company_id in(select financas.my_companies()));
grant select,insert,delete on financas.sheet_favorites to authenticated;

create function financas.validate_custom_data() returns trigger language plpgsql security definer set search_path='' as $$
declare col jsonb; settings jsonb; cell record; k text;
begin
  if tg_table_name='custom_sheets' then
    if jsonb_array_length(new.columns)>50 then raise exception 'Até 50 colunas por planilha.'; end if;
    for col in select value from jsonb_array_elements(new.columns) loop
      if coalesce(col->>'id','')!~'^[a-zA-Z0-9_-]{1,50}$' or length(trim(coalesce(col->>'name',''))) not between 1 and 80
        or coalesce(col->>'type','') not in('text','number','currency','percent','date','time','boolean','select','status','note')
        or (select count(*) from jsonb_array_elements(new.columns) x where x->>'id'=col->>'id')<>1 then
          raise exception 'Coluna inválida ou duplicada.';
      end if;
      if col ? 'options' and (jsonb_typeof(col->'options')<>'array' or jsonb_array_length(col->'options')>40) then
        raise exception 'Opções inválidas.';
      end if;
    end loop;
  else
    select columns into settings from financas.custom_sheets where company_id=new.company_id and id=new.sheet_id
      and deleted_at is null and not archived for share;
    if settings is null then raise exception 'A planilha está indisponível.'; end if;
    if octet_length(new.cells::text)>32000 then raise exception 'Conteúdo da linha muito longo.'; end if;
    for cell in select key,value from jsonb_each(new.cells) loop
      select x into col from jsonb_array_elements(settings) x where x->>'id'=cell.key;
      if col is null then
        if tg_op='UPDATE' then
          if old.cells->cell.key=cell.value then continue; end if;
        end if;
        raise exception 'Coluna indisponível.';
      end if;
      k:=col->>'type';
      if cell.value='null'::jsonb then continue; end if;
      if (k in('number','currency','percent') and jsonb_typeof(cell.value)<>'number')
        or (k='boolean' and jsonb_typeof(cell.value)<>'boolean')
        or (k not in('number','currency','percent','boolean') and jsonb_typeof(cell.value)<>'string')
        or (k='time' and (cell.value#>>'{}')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$')
        or (k='date' and (cell.value#>>'{}')!~'^\d{4}-\d{2}-\d{2}$')
        or (k in('select','status') and not exists(select 1 from jsonb_array_elements(coalesce(col->'options','[]')) o where o->>'label'=cell.value#>>'{}'))
        then raise exception 'Valor inválido para %.',col->>'name'; end if;
      if k='date' then perform (cell.value#>>'{}')::date; end if;
    end loop;
  end if;
  if tg_op='UPDATE' then
    new.revision:=old.revision+1;
  else
    new.revision:=1;
    new.created_by:=auth.uid();
  end if;
  new.updated_by:=auth.uid();
  new.updated_at:=clock_timestamp();
  return new;
end $$;
revoke execute on function financas.validate_custom_data() from public,anon;
create trigger validate_sheet before insert or update on financas.custom_sheets for each row execute function financas.validate_custom_data();
create trigger validate_row before insert or update on financas.custom_rows for each row execute function financas.validate_custom_data();

alter table financas.work_entries add column started_at time, add column ended_at time,
  add column break_minutes integer check(break_minutes between 0 and 1440), add column extra_in_total boolean not null default false,
  add constraint work_times_together check(num_nonnulls(started_at,ended_at,break_minutes) in(0,3));
grant update(started_at,ended_at,break_minutes,extra_in_total) on financas.work_entries to authenticated;
create function financas.derive_work_hours() returns trigger language plpgsql set search_path='' as $$
declare work_minutes numeric;
begin
  if new.started_at is not null and new.ended_at is not null and new.break_minutes is not null then
    work_minutes:=mod(extract(epoch from (new.ended_at-new.started_at))/60+1440,1440)-new.break_minutes;
    if work_minutes<=0 then raise exception 'Os horários não geram uma jornada positiva.'; end if;
    new.hours:=round(work_minutes/60,2);new.days:=null;
  end if;
  return new;
end $$;
revoke execute on function financas.derive_work_hours() from public,anon;
create trigger derive_work_hours before insert or update on financas.work_entries for each row execute function financas.derive_work_hours();
create or replace view financas.work_values with (security_invoker=true) as
select w.company_id,w.id,w.professional_id,w.day,w.mode,w.days,w.hours,w.extra,w.notes,w.cancelled,
  v.total_hours,round(v.total_hours*r.hourly,2) gross,r.tax_rate,
  w.started_at,w.ended_at,w.break_minutes,w.extra_in_total
from financas.work_entries w join lateral (
  select hourly,daily_hours,tax_rate from financas.rates r where r.company_id=w.company_id
    and r.professional_id=w.professional_id and r.valid_from<=w.day order by valid_from desc limit 1
) r on true cross join lateral (select coalesce(w.hours,w.days*r.daily_hours)+case when w.extra_in_total then 0 else w.extra end total_hours) v
where not w.cancelled;

do $$ begin
  if to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null then
    insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
      values('financas-avatars','financas-avatars',false,2097152,array['image/png','image/jpeg','image/webp']) on conflict(id) do nothing;
    create policy financas_own_avatar on storage.objects for all to authenticated
      using(bucket_id='financas-avatars' and name=(select auth.uid())::text||'/profile')
      with check(bucket_id='financas-avatars' and name=(select auth.uid())::text||'/profile');
  end if;
end $$;
notify pgrst,'reload schema';
