alter table financas.user_preferences
  drop constraint user_preferences_theme_check,
  add constraint user_preferences_theme_check check (theme in ('dark','light','system')),
  alter column accent set default '#ebc65d',
  add column sidebar_style text not null default 'neutral' check (sidebar_style in ('neutral','tinted')),
  add column workweek integer not null default 62 check (workweek between 0 and 127);

create or replace function financas.save_my_preferences(patch jsonb) returns financas.user_preferences
language plpgsql security invoker set search_path='' as $$
declare u uuid:=auth.uid(); saved financas.user_preferences;
begin
  if u is null then raise exception 'Sessão necessária.' using errcode='42501'; end if;
  if patch is null or jsonb_typeof(patch)<>'object' or exists(
    select 1 from jsonb_object_keys(patch) k where k not in(
      'full_name','display_name','phone','birthday','bio','theme','accent','avatar_path','last_workspace','sidebar_style','workweek')
  ) then raise exception 'Preferência inválida.'; end if;
  if patch ? 'last_workspace' and patch->>'last_workspace' is not null and
    (patch->>'last_workspace')::uuid not in(select financas.my_companies()) then raise exception 'Espaço indisponível.' using errcode='42501'; end if;
  insert into financas.user_preferences(user_id) values(u) on conflict(user_id) do nothing;
  select * into strict saved from financas.user_preferences where user_id=u for update;
  saved:=jsonb_populate_record(saved,patch);
  update financas.user_preferences set full_name=saved.full_name,display_name=saved.display_name,phone=saved.phone,birthday=saved.birthday,
    bio=saved.bio,theme=saved.theme,accent=saved.accent,avatar_path=saved.avatar_path,last_workspace=saved.last_workspace,
    sidebar_style=saved.sidebar_style,workweek=saved.workweek
    where user_id=u returning * into strict saved;
  return saved;
end $$;
notify pgrst,'reload schema';
