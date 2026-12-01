-- Finance AI: consentimento individual, limites técnicos e telemetria sem conteúdo financeiro.
alter table financas.ai_messages drop constraint ai_messages_content_check,
  add constraint ai_messages_content_check check(length(content) between 1 and 20000);
alter table financas.ai_usage drop constraint ai_usage_provider_check,
  add constraint ai_usage_provider_check check(provider in('native','groq','openai','gemini','local')),
  add column model text,
  add column status text not null default 'success' check(status in('success','error','rate_limited')),
  add column error_code text,
  add column prompt_tokens integer check(prompt_tokens is null or prompt_tokens>=0),
  add column completion_tokens integer check(completion_tokens is null or completion_tokens>=0),
  add column latency_ms integer check(latency_ms is null or latency_ms>=0);
alter policy ai_usage_owner_insert on financas.ai_usage with check(
  user_id=(select auth.uid()) and provider in('native','groq','openai','gemini','local') and exists(
    select 1 from financas.companies c where c.id=company_id and c.kind='personal' and c.personal_owner=(select auth.uid())
  )
);

create table financas.ai_preferences (
  company_id uuid not null references financas.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  external_processing_enabled boolean not null default false,
  consented_provider text check(consented_provider in('groq','openai','local')),
  consented_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key(company_id,user_id),
  check(external_processing_enabled=(consented_at is not null and consented_provider is not null))
);
alter table financas.ai_preferences enable row level security;
create policy ai_preferences_owner on financas.ai_preferences for all to authenticated
using(user_id=(select auth.uid()) and exists(select 1 from financas.companies c where c.id=company_id and c.kind='personal' and c.personal_owner=(select auth.uid())))
with check(user_id=(select auth.uid()) and exists(select 1 from financas.companies c where c.id=company_id and c.kind='personal' and c.personal_owner=(select auth.uid())));
grant select,insert,update(external_processing_enabled,consented_provider,consented_at,updated_at) on financas.ai_preferences to authenticated;

-- Contas fixas reutilizam a série financas.recurring e suas ocorrências em titles.
alter table financas.recurring add column fixed_bill boolean not null default false,
  add column ends_on date,
  add constraint recurring_ends_after_start check(ends_on is null or first_due is null or ends_on>=first_due);
grant update(ends_on,fixed_bill) on financas.recurring to authenticated;

create or replace function financas.generate_recurring(c uuid, through_date date) returns integer
language plpgsql security invoker set search_path='' as $$
declare affected integer;
begin
  if c not in(select financas.writable_companies()) then raise exception 'Espaço indisponível.' using errcode='42501'; end if;
  if through_date > (now() at time zone 'America/Bahia')::date + interval '2 years' then raise exception 'Selecione um horizonte de até dois anos.'; end if;
  insert into financas.titles(company_id,title,party,direction,amount,competence,due,category_id,recurring_id)
  select r.company_id,r.title,r.party,r.direction,r.amount,date_trunc('month',d.due)::date,d.due,r.category_id,r.id
  from financas.recurring r cross join generate_series(0,240) n
  cross join lateral (
    select (date_trunc('month',r.first_due)+make_interval(months=>n*r.every_months)
      +(least(extract(day from r.first_due)::integer,extract(day from date_trunc('month',r.first_due)+make_interval(months=>n*r.every_months+1)-interval '1 day')::integer)-1)*interval '1 day')::date due
  ) d
  where r.company_id=c and r.active and r.first_due is not null and d.due<=through_date and (r.ends_on is null or d.due<=r.ends_on)
    and not exists(select 1 from financas.titles t where t.company_id=c and t.recurring_id=r.id and t.due=d.due)
  on conflict(company_id,recurring_id,due) do nothing;
  get diagnostics affected=row_count;
  return affected;
end $$;

create function financas.save_fixed_bill(c uuid,bill uuid,details jsonb) returns uuid
language plpgsql security invoker set search_path='' as $$
declare r financas.recurring:=jsonb_populate_record(null::financas.recurring,details); category uuid;
begin
  if c not in(select financas.writable_companies()) or not exists(select 1 from financas.companies where id=c and kind='personal' and personal_owner=(select auth.uid()))
    then raise exception 'Espaço pessoal indisponível.' using errcode='42501'; end if;
  insert into financas.categories(company_id,name,direction) values(c,'Contas','out') on conflict(company_id,name,direction) do nothing;
  select id into strict category from financas.categories where company_id=c and name='Contas' and direction='out';
  insert into financas.recurring(company_id,id,title,party,direction,amount,category_id,every_months,first_due,active,fixed_bill,ends_on)
  values(c,bill,trim(r.title),'','out',r.amount,coalesce(r.category_id,category),1,r.first_due,coalesce(r.active,true),true,r.ends_on)
  on conflict(company_id,id) do update set title=excluded.title,amount=excluded.amount,category_id=excluded.category_id,
    first_due=excluded.first_due,active=excluded.active,ends_on=excluded.ends_on,fixed_bill=true;
  perform financas.generate_recurring(c,(date_trunc('month',(now() at time zone 'America/Bahia')::date)+interval '12 months - 1 day')::date);
  return bill;
end $$;
revoke execute on function financas.save_fixed_bill(uuid,uuid,jsonb) from public,anon;
grant execute on function financas.save_fixed_bill(uuid,uuid,jsonb) to authenticated;

-- Camada agnóstica para transações bancárias e importações manuais.
create table financas.bank_connections (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references financas.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade, provider text not null check(provider in('pluggy')),
  external_item_id text not null, client_id_secret uuid not null, client_secret_secret uuid not null,
  institution_name text, status text not null default 'configured' check(status in('configured','updated','login_error','consent_expired','disconnected','error')),
  consent_expires_at timestamptz, last_synced_at timestamptz, last_error_code text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(user_id,provider,external_item_id), unique(company_id,id)
);
create index bank_connections_company_status_idx on financas.bank_connections(company_id,status);
create table financas.bank_accounts (
  company_id uuid not null, connection_id uuid not null, id uuid not null default gen_random_uuid(), provider text not null,
  external_id text not null, name text not null, institution_name text, type text, subtype text, currency text not null default 'BRL',
  balance numeric(16,2), credit_limit numeric(16,2), last_synced_at timestamptz, primary key(company_id,id),
  foreign key(company_id,connection_id) references financas.bank_connections(company_id,id) on delete cascade,
  unique(provider,connection_id,external_id)
);
create table financas.bank_transactions (
  company_id uuid not null, id uuid not null default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid, account_id uuid, provider text not null check(provider in('pluggy','manual_csv','manual_ofx','manual_xlsx')),
  external_id text not null, transaction_date date not null, original_description text not null, custom_description text,
  amount numeric(16,2) not null check(amount>0), direction text not null check(direction in('in','out')),
  classification text not null default 'unclassified' check(classification in('unclassified','purchase','income','own_transfer','card_payment','refund','reimbursement','investment','withdrawal')),
  category_id uuid, reconciled_title_id uuid, imported_at timestamptz not null default now(), source_payload jsonb not null default '{}'::jsonb,
  primary key(company_id,id), foreign key(company_id,connection_id) references financas.bank_connections(company_id,id) on delete set null,
  foreign key(company_id,account_id) references financas.bank_accounts(company_id,id) on delete set null,
  foreign key(company_id,category_id,direction) references financas.categories(company_id,id,direction),
  foreign key(company_id,reconciled_title_id) references financas.titles(company_id,id),
  unique(provider,account_id,external_id), check(jsonb_typeof(source_payload)='object')
);
create index bank_transactions_company_date_idx on financas.bank_transactions(company_id,transaction_date desc,id);
create index bank_transactions_unclassified_idx on financas.bank_transactions(company_id,transaction_date desc) where classification='unclassified';
create unique index bank_transactions_manual_unique on financas.bank_transactions(company_id,provider,external_id) where account_id is null;

alter table financas.bank_connections enable row level security;
alter table financas.bank_accounts enable row level security;
alter table financas.bank_transactions enable row level security;
create policy bank_connections_owner on financas.bank_connections for select to authenticated using(user_id=(select auth.uid()) and company_id in(select id from financas.companies where personal_owner=(select auth.uid())));
create policy bank_accounts_owner on financas.bank_accounts for select to authenticated using(company_id in(select id from financas.companies where personal_owner=(select auth.uid())));
create policy bank_transactions_owner_select on financas.bank_transactions for select to authenticated using(user_id=(select auth.uid()) and company_id in(select id from financas.companies where personal_owner=(select auth.uid())));
create policy bank_transactions_owner_insert on financas.bank_transactions for insert to authenticated with check(user_id=(select auth.uid()) and connection_id is null and provider like 'manual_%' and company_id in(select id from financas.companies where personal_owner=(select auth.uid())));
create policy bank_transactions_owner_update on financas.bank_transactions for update to authenticated using(user_id=(select auth.uid()) and company_id in(select id from financas.companies where personal_owner=(select auth.uid())))
with check(user_id=(select auth.uid()) and company_id in(select id from financas.companies where personal_owner=(select auth.uid())));
grant select on financas.bank_connections,financas.bank_accounts to authenticated;
grant select,insert(company_id,id,user_id,provider,external_id,transaction_date,original_description,amount,direction,source_payload),
  update(custom_description,classification,category_id,reconciled_title_id) on financas.bank_transactions to authenticated;
grant select,insert,update on financas.bank_connections,financas.bank_accounts,financas.bank_transactions to service_role;

do $migration$
begin
  if to_regclass('vault.decrypted_secrets') is not null then
    execute $function$
      create function financas.get_bank_connection_credentials(connection uuid, expected_user uuid)
      returns table(client_id text,client_secret text,item_id text,company_id uuid)
      language sql security definer set search_path='' as $body$
        select ci.decrypted_secret,cs.decrypted_secret,c.external_item_id,c.company_id
        from financas.bank_connections c
        join vault.decrypted_secrets ci on ci.id=c.client_id_secret
        join vault.decrypted_secrets cs on cs.id=c.client_secret_secret
        where c.id=connection and c.user_id=expected_user and c.status<>'disconnected'
      $body$
    $function$;
  else
    execute $function$
      create function financas.get_bank_connection_credentials(connection uuid, expected_user uuid)
      returns table(client_id text,client_secret text,item_id text,company_id uuid)
      language sql security definer set search_path='' as $body$
        select null::text,null::text,null::text,null::uuid where false
      $body$
    $function$;
  end if;
end
$migration$;
revoke execute on function financas.get_bank_connection_credentials(uuid,uuid) from public,anon,authenticated;
grant execute on function financas.get_bank_connection_credentials(uuid,uuid) to service_role;

notify pgrst,'reload schema';
