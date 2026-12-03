-- Histórico dos eventos de extensão do campus Gama com inscrição aberta no SIGAA (página pública).
-- O backend do Coleta (backend/eventos_sigaa.py) lê o SIGAA a cada ~3 h e faz upsert pelo id do
-- SIGAA: evento novo entra; o que já existe atualiza vagas e ultima_vez; primeira_vez nunca muda.
-- Evento que sai da lista (inscrição encerrada) continua aqui: é o registro do semestre.
-- Só dados públicos do evento: sem coordenador, responsável, e-mail ou telefone.
create table if not exists public.eventos_sigaa (
  id_sigaa          integer primary key,                       -- idAtividadeExtensao no SIGAA
  campus            text not null default 'Gama',
  semestre          text check (semestre is null or semestre ~ '^\d{4}\.[12]$'),
  titulo            text not null check (char_length(titulo) <= 200),
  tipo              text check (char_length(tipo) <= 60),      -- Palestra, Olimpíada, Feira...
  area              text check (char_length(area) <= 80),      -- área temática
  local             text check (char_length(local) <= 160),
  predio            text check (char_length(predio) <= 20),    -- prédio no mapa (UAC, UED...)
  inicio            date,
  fim               date,
  hora_inicio       time,
  hora_fim          time,
  turno             text check (char_length(turno) <= 60),
  carga_horaria     smallint,
  resumo            text check (char_length(resumo) <= 800),
  inscricao_inicio  date,
  inscricao_fim     date,
  vagas             integer,
  aprovadas         integer,                                   -- inscrições aprovadas na última leitura
  vagas_restantes   integer,
  url               text check (url like 'https://sigaa.unb.br/%'),
  primeira_vez      timestamptz not null default now(),        -- quando o app viu o evento pela 1ª vez
  ultima_vez        timestamptz not null default now()         -- última leitura em que ele estava aberto
);
create index if not exists eventos_sigaa_semestre on public.eventos_sigaa (semestre, inicio);

-- Leitura pública (são dados públicos do SIGAA); escrita só pelo backend com a chave secreta
-- (service role ignora o RLS), por isso não há política de insert/update/delete.
alter table public.eventos_sigaa enable row level security;
drop policy if exists "eventos_sigaa: leitura pública" on public.eventos_sigaa;
create policy "eventos_sigaa: leitura pública" on public.eventos_sigaa for select to anon, authenticated using (true);
grant select on public.eventos_sigaa to anon, authenticated;

-- Relatório pronto: eventos de extensão da FCTE por semestre.
create or replace view public.eventos_sigaa_por_semestre with (security_invoker = true) as
select semestre, count(*) as eventos, sum(vagas) as vagas, sum(aprovadas) as inscricoes_aprovadas,
       min(inicio) as primeiro, max(fim) as ultimo
from public.eventos_sigaa group by semestre order by semestre;
grant select on public.eventos_sigaa_por_semestre to anon, authenticated;
