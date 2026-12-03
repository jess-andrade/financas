create function financas.save_ai_turn(
  c uuid, conversation uuid, question text, answer text, answer_payload jsonb
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  saved_conversation uuid;
  answered_at timestamptz;
begin
  if conversation is null then
    answered_at := clock_timestamp();
    insert into financas.ai_conversations(company_id, user_id, title, updated_at)
    values (c, auth.uid(), left(trim(regexp_replace(question, '\s+', ' ', 'g')), 80), answered_at)
    returning id into saved_conversation;
  else
    -- Updating the row serializes concurrent saves for the same conversation.
    update financas.ai_conversations
    set updated_at = greatest(clock_timestamp(), updated_at + interval '2 microseconds')
    where id = conversation and company_id = c and user_id = auth.uid()
    returning id, updated_at into saved_conversation, answered_at;

    if not found then
      raise exception 'Conversa indisponível neste espaço.' using errcode = '42501';
    end if;
  end if;

  insert into financas.ai_messages(conversation_id, role, content, payload, created_at)
  values (saved_conversation, 'user', question, '{}', answered_at - interval '1 microsecond'),
         (saved_conversation, 'assistant', answer, answer_payload, answered_at);
  return saved_conversation;
end $$;

revoke all on function financas.save_ai_turn(uuid, uuid, text, text, jsonb) from public, anon;
grant execute on function financas.save_ai_turn(uuid, uuid, text, text, jsonb) to authenticated;
notify pgrst, 'reload schema';
