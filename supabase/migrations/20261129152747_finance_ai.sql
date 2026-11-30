create table financas.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references financas.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Nova conversa' check(length(title) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table financas.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references financas.ai_conversations(id) on delete cascade,
  role text not null check(role in('user','assistant')),
  content text not null check(length(content) between 1 and 4000),
  payload jsonb not null default '{}'::jsonb check(jsonb_typeof(payload)='object'),
  created_at timestamptz not null default now()
);

create table financas.ai_usage (
  id bigint generated always as identity primary key,
  company_id uuid not null references financas.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  requested_at timestamptz not null default now(),
  provider text not null default 'native' check(provider in('native','gemini')),
  operation text not null check(length(operation) between 1 and 50)
);

create index ai_conversations_owner_updated_idx on financas.ai_conversations(user_id,company_id,updated_at desc);
create index ai_messages_conversation_created_idx on financas.ai_messages(conversation_id,created_at);
create index ai_usage_rate_idx on financas.ai_usage(user_id,requested_at desc);

alter table financas.ai_conversations enable row level security;
alter table financas.ai_messages enable row level security;
alter table financas.ai_usage enable row level security;

create policy ai_conversations_owner_select on financas.ai_conversations for select to authenticated
using(user_id=(select auth.uid()) and exists(
  select 1 from financas.companies c where c.id=company_id and c.kind='personal' and c.personal_owner=(select auth.uid())
));
create policy ai_conversations_owner_insert on financas.ai_conversations for insert to authenticated
with check(user_id=(select auth.uid()) and exists(
  select 1 from financas.companies c where c.id=company_id and c.kind='personal' and c.personal_owner=(select auth.uid())
));
create policy ai_conversations_owner_update on financas.ai_conversations for update to authenticated
using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
create policy ai_conversations_owner_delete on financas.ai_conversations for delete to authenticated
using(user_id=(select auth.uid()));

create policy ai_messages_owner_select on financas.ai_messages for select to authenticated
using(exists(select 1 from financas.ai_conversations c where c.id=conversation_id and c.user_id=(select auth.uid())));
create policy ai_messages_owner_insert on financas.ai_messages for insert to authenticated
with check(exists(select 1 from financas.ai_conversations c where c.id=conversation_id and c.user_id=(select auth.uid())));

create policy ai_usage_owner_select on financas.ai_usage for select to authenticated using(user_id=(select auth.uid()));
create policy ai_usage_owner_insert on financas.ai_usage for insert to authenticated
with check(user_id=(select auth.uid()) and provider='native' and exists(
  select 1 from financas.companies c where c.id=company_id and c.kind='personal' and c.personal_owner=(select auth.uid())
));

grant select,insert,update(title,updated_at),delete on financas.ai_conversations to authenticated;
grant select,insert on financas.ai_messages to authenticated;
grant select,insert on financas.ai_usage to authenticated;
grant usage,select on sequence financas.ai_usage_id_seq to authenticated;
notify pgrst,'reload schema';
