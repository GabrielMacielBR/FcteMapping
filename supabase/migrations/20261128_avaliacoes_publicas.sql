-- Figma 07 · Avaliações (41:1609): o resumo público do lugar mostra as marcas mais citadas
-- ("+ limpo", "− falta sabonete") e os comentários recentes, sempre sem autor.
-- Rodar depois de 20261128_conta_opcional.sql. As views rodam como o dono (de propósito):
-- leem avaliacoes sem expor user_id.

create or replace view public.avaliacoes_marcas as
  select a.alvo_tipo, a.alvo_id, m.marca, count(*)::int as vezes
  from public.avaliacoes a, unnest(a.marcas) as m(marca)
  where a.moderacao = 'publicada' and a.criado_em > now() - interval '30 days'
  group by a.alvo_tipo, a.alvo_id, m.marca;
revoke all on public.avaliacoes_marcas from anon, authenticated;
grant select on public.avaliacoes_marcas to anon, authenticated;

create or replace view public.avaliacoes_recentes as
  select a.id, a.alvo_tipo, a.alvo_id, a.nota, a.comentario, a.criado_em
  from public.avaliacoes a
  where a.moderacao = 'publicada' and a.comentario is not null and char_length(trim(a.comentario)) > 0
    and a.criado_em > now() - interval '60 days';
revoke all on public.avaliacoes_recentes from anon, authenticated;
grant select on public.avaliacoes_recentes to anon, authenticated;

-- Comentário denunciado por 3 pessoas sai do resumo público.
create or replace function public.denuncia_remove_avaliacao() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.alvo_tipo = 'avaliacao' and (select count(distinct user_id) from public.denuncias
      where alvo_tipo = 'avaliacao' and alvo_id = new.alvo_id) >= 3 then
    update public.avaliacoes set moderacao = 'removida' where id = new.alvo_id and moderacao = 'publicada';
  end if;
  return new;
end $$;
drop trigger if exists denuncia_remove_avaliacao on public.denuncias;
create trigger denuncia_remove_avaliacao after insert on public.denuncias
  for each row execute function public.denuncia_remove_avaliacao();
revoke execute on function public.denuncia_remove_avaliacao() from public, anon, authenticated;
