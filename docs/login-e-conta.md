# Login e conta opcional (Supabase + Google)

Estado em 2026-11-28. Para quem vai continuar o trabalho no frontend do coleta-fcte.

## Em uma frase

O app funciona inteiro sem conta. A conta (login com Google via Supabase Auth) é opcional e só
é pedida na hora de **avaliar ou publicar**. Com conta, as preferências do aparelho sincronizam
com a tabela `preferencias`, e as avaliações vão para `avaliacoes`. Cada pessoa só lê e escreve
as próprias linhas (RLS). O público só vê resumos: contagem, nota e data, sem autor e sem e-mail.

A regra vem do Figma "Milton · Design System", página **Fluxos** (36:2): "Login Google só para
avaliar e publicar. Autoria e moderação, sem expor e-mail."

## O que já está configurado (fora do código)

| Onde | O quê |
|---|---|
| Supabase (mesmo projeto do coleta) | Tabelas, views, trigger, bucket e políticas de `supabase/migrations/20261128_conta_opcional.sql`, **já aplicados** pelo SQL Editor. |
| Supabase → Authentication → Sign In / Providers → Google | Ativado com o Client ID e o Client Secret do Google. O secret do Google fica **só** aqui. |
| Supabase → Authentication → URL Configuration | Site URL = endereço do coleta no Render. Redirect URLs = `<render>/**` e `http://localhost:5173/**`. |
| Google Cloud Console | Projeto próprio, tela de consentimento "Externo" com escopos padrão (openid, email, profile) e cliente OAuth "Aplicativo da Web". A URI de redirecionamento é `https://<projeto>.supabase.co/auth/v1/callback`. Se o app estiver em modo **Teste**, só os e-mails em "Usuários de teste" conseguem entrar. |
| `frontend/.env.local` (fora do git, `*.local` no .gitignore) | `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (chave `sb_publishable_…`). |
| Render → Environment | Precisa das mesmas duas `VITE_SUPABASE_*` **antes do build**: o Vite embute as variáveis `VITE_` no build, que roda no `buildCommand` do `render.yaml`. Sem elas, o site sai sem login e tudo segue funcionando localmente. |

O que **não muda**: `SUPABASE_URL`, `SUPABASE_SECRET_KEY` e `SUPABASE_BUCKET` do backend, a
tabela `collections` e o bucket `campus-photos` (coleta/mapeamento).

Nunca coloque a secret key (`sb_secret_…` / `service_role`) em variável `VITE_`: tudo que
começa com `VITE_` vai para o navegador. A string `sb_secret_` que aparece no bundle é código da
própria biblioteca supabase-js (uma checagem de prefixo), não uma chave.

## Banco (resumo do SQL)

| Objeto | Acesso pelo navegador | Observação |
|---|---|---|
| `perfis` | dono: select/insert/update/delete | criada sozinha no 1º login (gatilho `criar_perfil` em `auth.users`, `20261129_perfis_automaticos.sql`) com o primeiro nome como `apelido`; `conta.ts` grava `curso` e `semestre` ao entrar e quando o curso muda. O e-mail fica só em `auth.users` (Authentication → Users). |
| `preferencias` (`dados` jsonb) | dono: tudo | sincronizada por `conta.ts` |
| `avaliacoes` | dono: select/insert/delete | 1 por pessoa + alvo + dia (`avaliacoes_uma_por_dia`; o insert repetido dá erro `23505`). Disciplina entra `pendente` (trigger); o resto, `publicada`. |
| `avaliacoes_resumo` (view) | anon e logado: select | só `alvo_tipo, alvo_id, total, nota, ultima`. Roda como o dono, de propósito; o aviso "security definer view" do painel é esperado. |
| `eventos`, `denuncias` | dono | usados pela aba Eventos. Com `20261128_eventos_publicacao.sql`: evento entra já `publicada`, limite de 5 por pessoa por dia, e 3 denúncias de pessoas diferentes passam para `removida` (triggers). |
| `fotos_sala` | dono | criada, **ainda não usada**; entra `pendente`. |
| `eventos_publicos` (view) | anon e logado: select | sem `user_id` |
| bucket `fotos-salas` (privado) | dono, na pasta `<user_id>/…` | ainda não usado |

A moderação (passar `pendente` para `publicada`) é para ser feita pelo backend com a secret
key, que passa por cima do RLS. Esse endpoint ainda não existe.

Verificado com a chave pública e sem login: as tabelas pessoais voltam `[]`, o insert em
`avaliacoes` dá 401 (RLS) e `collections` continua com 401.

`alvo_id` usado hoje:

| Tipo | Formato do `alvo_id` |
|---|---|
| sala | `<predio>/<codigo da sala>`, por exemplo `ued/T-004` (mesmo id da planta) |
| ru | `almoco-YYYY-MM-DD` |
| local | `ued/banheiro-terreo` (exemplo do protótipo) |
| evento | `hackathon` (exemplo do protótipo) |

## Código

| Arquivo | Papel |
|---|---|
| `frontend/src/app/conta.ts` | Cliente Supabase **carregado sob demanda** (`import()`): só ao entrar, ao voltar do Google (`?code=`) ou se já há sessão salva (`localStorage['fcte-conta']`). Login Google com PKCE (`signInWithOAuth`, volta para a mesma tela). `useConta()` devolve `{usuario: {id, nome, inicial}, carregando}`. Sincroniza preferências: ao entrar, o remoto preenche o que falta no aparelho e o local sobe; depois, cada `gravar()` do `armazem.ts` dispara `fcte-preferencia` e sobe com debounce de 1,2 s. Também exporta `enviarAvaliacao`, `resumoDe`, `minhasAvaliacoes` e `apagarPreferenciasDaConta`. Normaliza a URL (a do `.env.local` veio com `/rest/v1/`). `contaDisponivel` é falso se faltar alguma `VITE_`. |
| `frontend/src/app/avaliar.tsx` | `useEnviarAvaliacao()`: sem conta, abre a folha "Só falta entrar" (`EntrarGoogle`) e guarda a avaliação em `sessionStorage['fcte-pendente']`. Na volta do Google, `conta.ts` envia sozinho e dispara `fcte-ir` → abre `local/obrigado`. Sem `VITE_` (protótipo), só navega. O resultado fica em `fcte-ultima-avaliacao` (`ok`, `repetida`, `erro` ou `prototipo`). |
| `frontend/src/app/telas/Avaliacoes.tsx` | Banheiro (`local`), Depois do almoço, Depois da aula (`avaliar/aula/<predio>/<sala>`) e "Valeu!" (busca a contagem real em `avaliacoes_resumo`; mostra "Já anotei" se for repetida). |
| `frontend/src/app/telas/Eventos.tsx` | Com `contaDisponivel`, encaminha para as telas reais de `EventosReais.tsx`; sem Supabase, protótipo (exemplos) ou aviso "sem eventos". Avaliar evento usa o mesmo hook. |
| `frontend/src/app/telas/EventosReais.tsx` | Eventos reais: lista pública (`eventos_publicos`, sem login), filtros Para você/Hoje/Semana/Editais pelos interesses do aparelho, detalhe com "Quero ir" (local) e "Denunciar" (tabela `denuncias`, pede login), publicar cartaz (foto opcional que **não sobe**, só ajuda a conferir; formulário título/data/hora/local/link/temas, rascunho em `fcte-rascunho-evento`), login na hora de publicar com volta automática (`Pendente` tipo `evento`). Interesses perguntados na 1ª vez em Eventos. |
| `frontend/src/app/telas/Perfil.tsx` | Linha "Entrar com Google" / "Conta Google · Nome — Sair" em Configurações; avatar com a inicial; "Suas contribuições" real quando logado (`minhasAvaliacoes`); "Apagar tudo" apaga também a linha de `preferencias`. |
| `frontend/src/app/telas/AvaliarLugar.tsx` | Figma 07 real para qualquer lugar do mapa: `local/<predio>/<sala>[/avaliar]`. Resumo com estrelas, marcas +/− (`avaliacoes_marcas`), recentes (`avaliacoes_recentes`), folha "Como estava agora?" com estrelas, marcas e comentário. O tipo (banheiro, sala, cantina, outro) define as marcas e o `alvo_tipo` (`sala` ou `local`). |
| `frontend/src/app/telas/Sala.tsx` | `sala/<predio>/<sala>` mostra a sala clicada só com o resumo real. `sala` sozinho = I-9 de exemplo do Figma, **só** no modo protótipo. |
| `frontend/src/shared/sala-aberta.ts` | Os dois motores do mapa (`mapa3d/interiores.ts`, `campus/campus.ts`) marcam a sala aberta em `#v-detalhe[data-sala]`; `MapaExtras.tsx` leva essa sala para as telas Sala e Avaliar. |
| `frontend/src/app/main.tsx` | Chama `iniciarConta()` e escuta `fcte-ir`. Não manda para as boas-vindas quando a URL tem `?code=`. |
| `backend/main.py` | O CSP `connect-src` passou a incluir `https://<projeto>.supabase.co`, derivado da `SUPABASE_URL` já existente. **Sem isso o login quebra em produção.** No `npm run dev` o CSP não é aplicado, por isso só aparece no Render. |
| `frontend/package.json` / lock | `@supabase/supabase-js@2`. O lock foi refeito à mão: no Windows, o `npm install` apaga os campos `libc` do `package-lock.json`. Reconstrua com o lock antigo mais só as entradas novas. |

## Como testar localmente

1. `cd frontend && npx vite --host`. **Reinicie** o Vite depois de mudar o `.env.local`.
2. Login: abra `http://localhost:5173/?tela=perfil` e clique em "Entrar com Google". Na volta, o título vira "Oi, <nome>".
3. Avaliação de sala real: no mapa, busque uma sala, toque em **Avaliar** e depois em **Enviar**. A linha aparece em `avaliacoes` no Supabase; repetir no mesmo dia mostra "Já anotei".
4. Avaliação de exemplo (protótipo): `/?prototipo=1&tela=local` → Avaliar → Enviar.
5. Checagem de tipos: `npx tsc -p tsconfig.app.json --noEmit`. O `tsconfig.json` raiz só tem references; `tsc -p .` não checa nada.

## O que falta

- Deploy: commit e push só com autorização do dono do projeto. As duas `VITE_SUPABASE_*` precisam estar no Render antes do build, e a mudança do CSP no `backend/main.py` precisa ir junto.
- Rodar no SQL Editor `supabase/migrations/20261128_eventos_publicacao.sql` (sem ele, publicar evento dá erro de RLS) e `20261128_avaliacoes_publicas.sql` (views de marcas e recentes; sem elas o resumo mostra só nota e contagem).
- Eventos ainda não aparecem como pino no mapa, e o cartaz (imagem) não sobe; a lista usa o cartaz desenhado do Figma.
- Fotos de sala (`fotos_sala`, com rostos borrados antes de subir): a tela existe, mas não grava nada.
- Endpoint de moderação no backend (secret key) para fotos, eventos e avaliações de disciplina.
- Rodar `20261129_perfis_automaticos.sql` (gatilho do perfil + perfis de quem já entrou). O `apelido` ainda não aparece para outras pessoas.
- Termos de uso e privacidade: o checkbox da folha "Só falta entrar" ainda não tem link para um texto.
- O modo protótipo (`?prototipo=1` ou `npm run dev`) mantém telas com dados de exemplo; o site público mostra só dado real.
