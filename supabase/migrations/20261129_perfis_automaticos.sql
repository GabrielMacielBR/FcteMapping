-- Perfil do aluno criado sozinho no primeiro login (Supabase Auth -> public.perfis).
-- O e-mail continua só em auth.users; perfis guarda o que é do app (apelido, curso, semestre).
-- Pode rodar mais de uma vez. Rodar depois de 20261128_conta_opcional.sql.

create or replace function public.criar_perfil() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.perfis (id, apelido)
  values (new.id, nullif(left(split_part(coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', ''), ' ', 1), 40), ''))
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function public.criar_perfil() from public, anon, authenticated;

drop trigger if exists criar_perfil on auth.users;
create trigger criar_perfil after insert on auth.users
  for each row execute function public.criar_perfil();

-- Quem já entrou antes desta migration também ganha o perfil.
insert into public.perfis (id, apelido)
select u.id, nullif(left(split_part(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', ''), ' ', 1), 40), '')
from auth.users u
on conflict (id) do nothing;

-- Curso e semestre que já estavam nas preferências (jsonb) passam para as colunas do perfil.
update public.perfis p
set curso    = left(pr.dados->'fcte-curso'->>'nome', 80),
    semestre = case when (pr.dados->'fcte-curso'->>'semestre') ~ '^[0-9]{1,2}$'
                     and (pr.dados->'fcte-curso'->>'semestre')::int between 1 and 20
                    then (pr.dados->'fcte-curso'->>'semestre')::smallint end
from public.preferencias pr
where pr.user_id = p.id and p.curso is null and pr.dados ? 'fcte-curso';
