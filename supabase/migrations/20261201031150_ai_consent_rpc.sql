alter table financas.ai_preferences drop constraint ai_preferences_consented_provider_check,
  add check(consented_provider in ('groq','openai','gemini','local'));
create or replace function financas.set_ai_preference(c uuid,provider text) returns void
language plpgsql security invoker set search_path='' as $$
begin
  if provider is not null and provider not in ('groq','openai','gemini') then raise exception 'Provedor inválido.'; end if;
  insert into financas.ai_preferences(company_id,user_id,external_processing_enabled,consented_provider,consented_at)
  values(c,auth.uid(),provider is not null,provider,case when provider is not null then now() end)
  on conflict(company_id,user_id) do update set external_processing_enabled=excluded.external_processing_enabled,
    consented_provider=excluded.consented_provider,consented_at=excluded.consented_at,updated_at=now();
end $$;
revoke all on function financas.set_ai_preference(uuid,text) from public,anon;
grant execute on function financas.set_ai_preference(uuid,text) to authenticated;

