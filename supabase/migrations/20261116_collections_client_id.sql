-- Execute no SQL Editor do mesmo projeto Supabase usado pelo coleta-fcte.
-- Corrige 42703: column collections.client_id does not exist.
-- Não apaga registros ou fotos; coletas antigas mantêm client_id nulo.
begin;

alter table public.collections add column if not exists client_id uuid;

create unique index if not exists collections_client_id_idx
    on public.collections (client_id)
    where client_id is not null;

notify pgrst, 'reload schema';

commit;
