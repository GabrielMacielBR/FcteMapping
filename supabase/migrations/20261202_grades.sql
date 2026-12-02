-- Grade da pessoa logada (02 · Grade): as aulas digitadas ou lidas do comprovante do SIGAA pelo
-- RAG do Grupo 09. Uma linha por pessoa, RLS só do dono. Não guarda o arquivo, nome nem matrícula:
-- só disciplina, código, turma, dias, horário e sala (o mesmo formato de AulaGrade no app).
create table if not exists public.grades (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  semestre      text check (semestre is null or semestre ~ '^\d{4}\.[1-3]$'),
  origem        text not null default 'digitada' check (origem in ('digitada','comprovante')),
  aulas         jsonb not null default '[]'::jsonb
                check (jsonb_typeof(aulas) = 'array' and jsonb_array_length(aulas) <= 60 and pg_column_size(aulas) < 32768),
  atualizado_em timestamptz not null default now()
);
alter table public.grades enable row level security;
drop policy if exists "grade: dono lê"    on public.grades;
drop policy if exists "grade: dono cria"  on public.grades;
drop policy if exists "grade: dono edita" on public.grades;
drop policy if exists "grade: dono apaga" on public.grades;
create policy "grade: dono lê"    on public.grades for select to authenticated using ((select auth.uid()) = user_id);
create policy "grade: dono cria"  on public.grades for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "grade: dono edita" on public.grades for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "grade: dono apaga" on public.grades for delete to authenticated using ((select auth.uid()) = user_id);
revoke all on public.grades from anon;
grant select, insert, update, delete on public.grades to authenticated;
