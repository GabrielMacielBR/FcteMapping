-- Execute no SQL Editor de um projeto Supabase dedicado a este protótipo.
-- Não cria políticas públicas. Somente o backend com chave secreta acessa os dados.
create table if not exists public.collections (
    id uuid primary key,
    created_at timestamptz not null default now(),
    payload jsonb not null,
    photo_path text not null unique,
    photo_bytes integer not null check (photo_bytes > 0),
    state text not null default 'uploading' check (state in ('uploading', 'ready')),
    latitude double precision generated always as ((payload #>> '{location,latitude}')::double precision) stored,
    longitude double precision generated always as ((payload #>> '{location,longitude}')::double precision) stored,
    check (payload->>'id' = id::text),
    check (photo_path = id::text || '.jpg'),
    check (latitude between -90 and 90),
    check (longitude between -180 and 180)
);

-- Reenvio da fila offline: o mesmo client_id nunca vira duas coletas.
alter table public.collections add column if not exists client_id uuid;
create unique index if not exists collections_client_id_idx on public.collections (client_id)
    where client_id is not null;

create index if not exists collections_created_at_idx on public.collections (created_at desc, id desc);
alter table public.collections enable row level security;
revoke all on table public.collections from anon, authenticated;
grant select, insert, update, delete on table public.collections to service_role;

-- Bucket NÃO público. Não coloque as fotos como BLOB ou Base64 no PostgreSQL.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('campus-photos', 'campus-photos', false, 10485760, array['image/jpeg'])
on conflict (id) do update set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Não adicione políticas anon/authenticated para este bucket.
-- Em projeto compartilhado, revise políticas existentes para que não abram este bucket.

-- Mapas internos dos prédios (editor em /planta/editar). Um documento GeoJSON por prédio;
-- `versao` impede que uma edição antiga apague outra mais nova.
-- As imagens de fundo (plantas) ficam no mesmo bucket privado, em plantas/<id>/<andar>.jpg.
create table if not exists public.plantas (
    id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{0,59}$'),
    doc jsonb not null,
    versao integer not null check (versao > 0),
    updated_at timestamptz not null default now(),
    check (doc #>> '{properties,id}' = id),
    check ((doc #>> '{properties,versao}')::integer = versao)
);
alter table public.plantas enable row level security;
revoke all on table public.plantas from anon, authenticated;
grant select, insert, update, delete on table public.plantas to service_role;

-- Propostas por ambiente (melhoria, problema, ideia). `apoios` guarda quem apoiou
-- (conta ou código do aparelho) só para não contar duas vezes; o app recebe a contagem.
create table if not exists public.propostas (
    id uuid primary key,
    predio text not null,
    sala text not null,
    doc jsonb not null,
    created_at timestamptz not null default now(),
    check (doc->>'id' = id::text)
);
create index if not exists propostas_predio_sala_idx on public.propostas (predio, sala);
alter table public.propostas enable row level security;
revoke all on table public.propostas from anon, authenticated;
grant select, insert, update, delete on table public.propostas to service_role;
