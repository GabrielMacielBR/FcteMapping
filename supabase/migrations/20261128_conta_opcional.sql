-- Conta opcional (login Google): perfis, preferências, avaliações, fotos de sala, eventos e
-- denúncias, com RLS por auth.uid(). Já aplicada no projeto em 2026-11-28 (SQL Editor).
-- Não altera public.collections nem o bucket campus-photos (mapeamento/coleta).

-- ---------- perfis: 1 linha por pessoa logada ----------
create table if not exists public.perfis (
  id          uuid primary key references auth.users(id) on delete cascade,
  apelido     text check (char_length(apelido) <= 40),
  curso       text check (char_length(curso) <= 80),
  semestre    smallint check (semestre between 1 and 20),
  criado_em   timestamptz not null default now()
);
alter table public.perfis enable row level security;
create policy "perfil: dono lê"      on public.perfis for select to authenticated using ((select auth.uid()) = id);
create policy "perfil: dono cria"    on public.perfis for insert to authenticated with check ((select auth.uid()) = id);
create policy "perfil: dono edita"   on public.perfis for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy "perfil: dono apaga"   on public.perfis for delete to authenticated using ((select auth.uid()) = id);

-- ---------- preferências: o que fica no aparelho, sincronizado ao logar ----------
create table if not exists public.preferencias (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  dados         jsonb not null default '{}'::jsonb check (pg_column_size(dados) < 16384),
  atualizado_em timestamptz not null default now()
);
alter table public.preferencias enable row level security;
create policy "prefs: dono lê"     on public.preferencias for select to authenticated using ((select auth.uid()) = user_id);
create policy "prefs: dono cria"   on public.preferencias for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "prefs: dono edita"  on public.preferencias for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "prefs: dono apaga"  on public.preferencias for delete to authenticated using ((select auth.uid()) = user_id);

-- ---------- avaliações ----------
create table if not exists public.avaliacoes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  alvo_tipo   text not null check (alvo_tipo in ('local','sala','ru','evento','disciplina')),
  alvo_id     text not null check (char_length(alvo_id) between 1 and 120),
  nota        smallint not null check (nota between 1 and 5),
  marcas      text[] not null default '{}' check (cardinality(marcas) <= 8),
  comentario  text check (char_length(comentario) <= 280),
  moderacao   text not null default 'publicada' check (moderacao in ('publicada','pendente','removida')),
  dia         date not null default (now() at time zone 'America/Sao_Paulo')::date,
  criado_em   timestamptz not null default now()
);
create unique index if not exists avaliacoes_uma_por_dia on public.avaliacoes (user_id, alvo_tipo, alvo_id, dia);
create index if not exists avaliacoes_alvo on public.avaliacoes (alvo_tipo, alvo_id, criado_em desc);

create or replace function public.avaliacao_moderacao() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.alvo_tipo = 'disciplina' then new.moderacao := 'pendente'; else new.moderacao := 'publicada'; end if;
  return new;
end $$;
drop trigger if exists avaliacao_moderacao on public.avaliacoes;
create trigger avaliacao_moderacao before insert on public.avaliacoes
  for each row execute function public.avaliacao_moderacao();

alter table public.avaliacoes enable row level security;
create policy "aval: dono lê"     on public.avaliacoes for select to authenticated using ((select auth.uid()) = user_id);
create policy "aval: dono cria"   on public.avaliacoes for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "aval: dono apaga"  on public.avaliacoes for delete to authenticated using ((select auth.uid()) = user_id);

-- Resumo público (roda como o dono da view, de propósito): contagem, nota e data, sem autor.
create or replace view public.avaliacoes_resumo as
  select alvo_tipo, alvo_id,
         count(*)::int                    as total,
         round(avg(nota)::numeric, 1)     as nota,
         max(criado_em)                   as ultima
  from public.avaliacoes
  where moderacao = 'publicada'
  group by alvo_tipo, alvo_id;
revoke all on public.avaliacoes_resumo from anon, authenticated;
grant select on public.avaliacoes_resumo to anon, authenticated;

-- ---------- fotos de sala ----------
create table if not exists public.fotos_sala (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  sala_id          text not null check (char_length(sala_id) between 1 and 120),
  caminho          text not null unique,
  rostos_borrados  boolean not null check (rostos_borrados),
  moderacao        text not null default 'pendente' check (moderacao in ('publicada','pendente','removida')),
  criado_em        timestamptz not null default now()
);
alter table public.fotos_sala enable row level security;
create policy "foto: dono lê"    on public.fotos_sala for select to authenticated using ((select auth.uid()) = user_id);
create policy "foto: dono cria"  on public.fotos_sala for insert to authenticated with check ((select auth.uid()) = user_id and moderacao = 'pendente');
create policy "foto: dono apaga" on public.fotos_sala for delete to authenticated using ((select auth.uid()) = user_id);

-- ---------- eventos ----------
create table if not exists public.eventos (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  titulo         text not null check (char_length(titulo) between 3 and 120),
  inicio         timestamptz not null,
  fim            timestamptz,
  local          text not null check (char_length(local) <= 120),
  inscricao_url  text check (inscricao_url is null or inscricao_url ~* '^https://'),
  temas          text[] not null default '{}' check (cardinality(temas) <= 6),
  cartaz         text,
  moderacao      text not null default 'pendente' check (moderacao in ('publicada','pendente','removida')),
  criado_em      timestamptz not null default now(),
  check (fim is null or fim > inicio)
);
create index if not exists eventos_inicio on public.eventos (inicio) where moderacao = 'publicada';
alter table public.eventos enable row level security;
create policy "evento: dono lê"    on public.eventos for select to authenticated using ((select auth.uid()) = user_id);
create policy "evento: dono cria"  on public.eventos for insert to authenticated with check ((select auth.uid()) = user_id and moderacao = 'pendente');
create policy "evento: dono apaga" on public.eventos for delete to authenticated using ((select auth.uid()) = user_id);

create or replace view public.eventos_publicos as
  select id, titulo, inicio, fim, local, inscricao_url, temas, cartaz
  from public.eventos
  where moderacao = 'publicada' and coalesce(fim, inicio) > now() - interval '1 day';
revoke all on public.eventos_publicos from anon, authenticated;
grant select on public.eventos_publicos to anon, authenticated;

-- ---------- denúncias ----------
create table if not exists public.denuncias (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  alvo_tipo  text not null check (alvo_tipo in ('evento','foto','avaliacao')),
  alvo_id    uuid not null,
  motivo     text check (char_length(motivo) <= 280),
  criado_em  timestamptz not null default now(),
  unique (user_id, alvo_tipo, alvo_id)
);
alter table public.denuncias enable row level security;
create policy "denuncia: dono cria" on public.denuncias for insert to authenticated with check ((select auth.uid()) = user_id);

-- ---------- bucket privado para fotos de sala e cartazes ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos-salas', 'fotos-salas', false, 5242880, array['image/jpeg','image/webp'])
on conflict (id) do nothing;
create policy "fotos-salas: dono sobe" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos-salas' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "fotos-salas: dono lê" on storage.objects for select to authenticated
  using (bucket_id = 'fotos-salas' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "fotos-salas: dono apaga" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos-salas' and (storage.foldername(name))[1] = (select auth.uid())::text);
