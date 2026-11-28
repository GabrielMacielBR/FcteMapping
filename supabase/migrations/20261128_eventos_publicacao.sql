-- Eventos publicados na hora pelo aluno (com conta). Sem moderação prévia: o evento sai do
-- ar sozinho com 3 denúncias de pessoas diferentes (ou pela moderação, com a secret key).
-- Rodar depois de 20261128_conta_opcional.sql.

-- 1) Quem publica pode criar já como 'publicada' (antes: só 'pendente', que nunca aparecia).
drop policy if exists "evento: dono cria" on public.eventos;
create policy "evento: dono cria" on public.eventos for insert to authenticated
  with check ((select auth.uid()) = user_id and moderacao in ('pendente', 'publicada'));

-- Limite simples contra spam: no máximo 5 eventos por pessoa por dia.
create or replace function public.evento_limite_diario() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.eventos
      where user_id = new.user_id and criado_em > now() - interval '1 day') >= 5 then
    raise exception 'limite de eventos por dia' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists evento_limite_diario on public.eventos;
create trigger evento_limite_diario before insert on public.eventos
  for each row execute function public.evento_limite_diario();

-- 2) 3 denúncias de pessoas diferentes tiram o evento do ar ('removida').
create or replace function public.denuncia_remove_evento() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.alvo_tipo = 'evento' and (select count(distinct user_id) from public.denuncias
      where alvo_tipo = 'evento' and alvo_id = new.alvo_id) >= 3 then
    update public.eventos set moderacao = 'removida' where id = new.alvo_id and moderacao = 'publicada';
  end if;
  return new;
end $$;
drop trigger if exists denuncia_remove_evento on public.denuncias;
create trigger denuncia_remove_evento after insert on public.denuncias
  for each row execute function public.denuncia_remove_evento();

revoke execute on function public.evento_limite_diario() from public, anon, authenticated;
revoke execute on function public.denuncia_remove_evento() from public, anon, authenticated;
