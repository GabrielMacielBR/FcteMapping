# Tutorial: Render Free + Supabase Free

O projeto já foi adaptado para este caminho. Não exige servidor próprio, domínio comprado, Docker ou disco pago no Render. A publicação ainda não foi executada; é necessário criar/configurar suas contas e informar segredos diretamente nos painéis.

## Como os dados ficam organizados

```text
Celular → FastAPI no Render (HTTPS, usuário/senha)
                  ├─ Gemini: somente ao autorizar a análise
                  ├─ Supabase PostgreSQL: dados e referência da foto
                  └─ Supabase Storage privado: arquivo JPEG
```

**As imagens não ficam como BLOB ou Base64 no PostgreSQL.** A tabela `public.collections` guarda identificador, JSON da coleta, coordenadas consultáveis, caminho e tamanho do arquivo. O arquivo fica no bucket privado `campus-photos`. O navegador acessa fotos pelo backend autenticado, sem receber a chave secreta Supabase ou URL pública de foto.

O SQLite continua disponível para testes locais com `STORAGE_PROVIDER=sqlite`. No Render, `STORAGE_PROVIDER=supabase` é obrigatório para este fluxo: não há fallback silencioso para disco temporário.

## 1. Criar o projeto Supabase gratuito

1. Entre em https://supabase.com/dashboard e crie sua conta.
2. Crie uma organização no plano **Free** e um projeto, por exemplo `coleta-fcte`. Não selecione Pro ou adicionais pagos.
3. Escolha uma região próxima da equipe, se disponível, e crie uma senha forte para o banco. Guarde-a; essa senha não é a chave da API nem a senha da equipe.
4. Aguarde a criação do projeto.
5. Use de preferência um projeto dedicado a esta coleta, sem dados de outros sistemas.

## 2. Criar a tabela e o bucket privado

1. No projeto Supabase, abra **SQL Editor → New query**.
2. Abra o arquivo `supabase/setup.sql` deste repositório, copie todo o conteúdo e execute no SQL Editor.
3. Em **Table Editor**, confira a tabela `collections`.
4. Em **Storage**, confira o bucket `campus-photos` e confirme que **Public está desativado**.
5. A tabela tem RLS habilitado, sem políticas públicas, e acesso `anon`/`authenticated` revogado. Não adicione políticas de acesso público. O backend usará uma chave secreta privilegiada, protegida pela autenticação do app.

O script usa `create table if not exists` e pode ser repetido nesta instalação inicial. Ele não é um sistema de migração para alterações futuras de estrutura. Em projeto compartilhado, políticas de Storage preexistentes podem permitir acesso: prefira projeto dedicado e revise qualquer política que já exista.

As coordenadas também aparecem em colunas `latitude` e `longitude`, geradas a partir dos campos confirmados. Sugestão da IA e campos humanos ficam separados dentro de `payload`. Cada linha representa uma coleta, sem assumir que fotos diferentes são locais diferentes na aplicação final.

## 3. Obter URL e chave do Supabase

No painel do projeto, procure a seção **Connect/Project URL** e **Settings → API Keys** (os nomes podem variar conforme a interface):

- **Project URL:** formato `https://SEU-PROJETO.supabase.co`. Não use URL do dashboard, URL do bucket ou string de conexão PostgreSQL.
- **Secret key:** prefira uma chave `sb_secret_...`, criada na seção de chaves secretas se necessário. Esta aplicação também aceita a chave legada **service_role**. Não use a chave pública/publishable ou `anon`.

Não envie esses valores no chat, no GitHub nem no frontend. A chave secreta permite acesso privilegiado aos dados do projeto; somente o backend deve conhecê-la.

Fonte: https://supabase.com/docs/guides/getting-started/api-keys.

## 4. Colocar o código no GitHub

Crie um repositório **privado e vazio** em https://github.com/new, por exemplo `coleta-fcte`, sem adicionar README pelo site. No PowerShell, na pasta do projeto:

```powershell
git init
git add .
git status
```

Antes de continuar, confira os arquivos listados: **não podem incluir `.env`, `.venv`, `data/`, banco SQLite, fotos de coleta, backups ZIP ou chaves**. O `.gitignore` já cobre os caminhos padrão, mas não remove arquivos que tenham sido versionados anteriormente. Se aparecer um segredo, interrompa e retire-o da seleção; não publique. Se ele já foi publicado, faça a rotação da credencial.

Depois de conferir:

```powershell
git commit -m "Prepara coleta com Render Free e Supabase"
git branch -M main
git remote add origin https://github.com/SEU_USUARIO/coleta-fcte.git
git push -u origin main
```

Substitua a URL pela do repositório criado. Se já houver repositório/remoto, utilize o existente em vez de repetir `git init`/`remote add`. Se o Git solicitar login, conclua o fluxo oficial no navegador. GitHub Desktop também pode publicar este repositório respeitando o `.gitignore`.

Arquivos essenciais: `backend/`, `requirements.lock.txt`, `.python-version` e `render.yaml`. Inclua também `supabase/`, `scripts/` e documentação para manter instalação/exportação reproduzíveis.

## 5. Criar a aplicação gratuita no Render

1. Entre em https://dashboard.render.com e escolha **New → Blueprint**.
2. Conecte sua conta GitHub, autorizando acesso somente ao repositório necessário, e selecione `coleta-fcte`.
3. O Render lerá `render.yaml`. Confira que aparece **Free**, sem disco e sem banco Render. Não é necessário subir Docker Compose nem Caddy.
4. Informe os três valores solicitados:

| Variável | O que preencher |
|---|---|
| `SUPABASE_URL` | Project URL do passo 3 |
| `SUPABASE_SECRET_KEY` | Chave `sb_secret_...` ou service_role, somente no painel |
| `GEMINI_API_KEY` | Sua chave Gemini, somente no painel |

5. Confirme a criação do Blueprint e aguarde o build/deploy.
6. Em **Environment** do serviço, confira as demais variáveis abaixo. `APP_PASSWORD` é gerada pelo Blueprint: consulte o valor para entrar no aplicativo e compartilhe com a equipe por canal seguro.

```dotenv
STORAGE_PROVIDER=supabase
SUPABASE_BUCKET=campus-photos
APP_REQUIRE_AUTH=true
APP_USERNAME=equipe
APP_PASSWORD=valor_gerado_pelo_Render
VISION_PROVIDER=gemini
VISION_MODEL=gemini-3.5-flash-lite
VISION_TIMEOUT_SECONDS=90
MAX_IMAGE_BYTES=10485760
```

Não coloque esses placeholders literalmente no painel. A senha da equipe deve ter pelo menos 16 caracteres e é diferente da chave Gemini, da chave Supabase e da senha PostgreSQL.

O runtime é **Python**, não Docker; `.python-version` define Python 3.13. O build usa `pip install -r requirements.lock.txt` e o início usa Uvicorn na porta `$PORT`. O health check `/ping` é público e não revela configuração nem dados. `/health` e os dados exigem a senha da equipe.

O deploy gera uma URL como `https://coleta-fcte-XXXX.onrender.com`, com HTTPS gerenciado. Abra o endereço exibido pelo Render, não este exemplo. Domínio próprio é opcional.

**Se criar manualmente em New → Web Service:** selecione Python 3, plano Free, build/start do `render.yaml`, health check `/ping` e todas as variáveis acima, além de URL/chaves reais. Nesse caminho a senha não é gerada automaticamente: crie uma senha aleatória forte e configure-a no painel. Não crie disco. Configure `STORAGE_PROVIDER=supabase` antes do primeiro deploy, para evitar coletas em SQLite temporário.

## 6. Conferir a integração antes de sair

1. Abra a URL no computador e entre com `equipe` + `APP_PASSWORD`.
2. Abra `/health` no mesmo domínio, após autenticar: deve mostrar `storage_provider: "supabase"`. Isso confirma a seleção, não testa as credenciais por si só.
3. Na interface, envie uma foto de teste sem pessoas ou dados pessoais. Dê um nome claramente fictício e salve **sem executar IA**.
4. No Supabase, confira a linha em `collections`: `state` deve ser `ready`. Em Storage, confira um arquivo `<id>.jpg` em `campus-photos`. A foto não deve aparecer dentro de uma coluna do banco.
5. Reabra o app em outro dispositivo. O registro e a foto devem aparecer.
6. No Render, reinicie ou faça um novo deploy do mesmo serviço. Depois confirme que a coleta continua existindo. A persistência está no Supabase.
7. Faça uma análise Gemini explícita e salve outra coleta revisada. Teste o download GeoJSON.
8. Exclua a coleta fictícia pela interface. Confira a remoção da linha e do arquivo no Supabase.

Nenhuma chamada Supabase/Gemini real foi feita nos testes automatizados desta integração. Ainda é necessário este teste na sua conta para validar credenciais, SQL, bucket e hospedagem.

## 7. Usar no celular pelo campus

Abra a URL **HTTPS** no navegador normal, entre com a senha e toque em **Tirar foto com a câmera**. Autorize GPS por **Usar minha localização** ou habilite a opção de GPS automático a cada nova foto tirada agora.

Confira a precisão, corrija o ponto se necessário e confirme o local. GPS não identifica sala/andar; dentro dos prédios pode errar bastante. Fotos antigas da galeria não disparam GPS automaticamente. Esta versão não lê localização EXIF. Não fotografe pessoas, documentos, telas pessoais ou áreas restritas.

Preencha nome/prédio/andar, analise com IA se quiser e salve. Espere a confirmação **Salvo no servidor** antes de iniciar a próxima coleta. **Nova coleta** mantém prédio/andar para reduzir digitação, mas limpa foto e GPS. Confira os campos mantidos a cada local.

É necessário ter internet: não há fila offline. Se um envio falhar, preserve a aba e confira a lista antes de repetir para evitar duplicatas. A geolocalização exige HTTPS e permissão: https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition.

## As fotos vão pesar no banco gratuito?

Não ocupam os 500 MB do PostgreSQL como conteúdo binário. O PostgreSQL guarda só metadados; os JPEGs consomem a cota separada de **Storage**. O plano Free consultado inclui **500 MB de banco, 1 GB de arquivos e limites de transferência** (5 GB de egress e uma cota separada de cached egress). Confira sempre o painel e https://supabase.com/pricing, pois cotas e regras podem mudar.

O backend reencoda em JPEG, remove EXIF e reduz para até **1600 × 1600**, qualidade 85. Não há tamanho final fixo. Estimativas apenas de capacidade, considerando aproximadamente 1 GB e sem margem:

| Tamanho médio por foto | Quantidade aproximada |
|---|---:|
| 200 KB | 5.000 |
| 500 KB | 2.000 |
| 1 MB | 1.000 |

Deixe margem e acompanhe **Usage** no Supabase e Render. Abrir fotos, atualizar a lista e exportar o conjunto consome transferência, mesmo sem novas coletas. O banco também usa espaço para metadados, índices e infraestrutura; 500 MB não significam 500 MB de dados líquidos disponíveis.

Depois de algumas fotos, você pode consultar uma estimativa dos arquivos prontos no SQL Editor:

```sql
select count(*) as fotos,
       round(avg(photo_bytes)) as media_bytes,
       sum(photo_bytes) as total_bytes
from public.collections
where state = 'ready';
```

Esse cálculo não substitui o Usage: arquivos órfãos ou outras pastas/buckets também podem ocupar espaço. O tamanho original enviado pelo celular pode ser muito maior que a cópia armazenada. **Os originais em resolução integral não são preservados por este protótipo.** Para estudos de treinamento que dependam de detalhes finos, guardem originais separadamente e relacionem ao identificador da coleta, ou decidam uma política de resolução antes de coletar em escala.

## 8. Exportar o conjunto completo para uso futuro

GeoJSON exporta apenas os registros revisados e coordenadas, sem fotos. Para um conjunto completo, com todas as coletas visíveis no app, fotos e sugestões originais, execute no seu computador:

```powershell
.\.venv\Scripts\python.exe scripts/export_dataset.py --url https://SEU-APP.onrender.com
```

O script pede a **senha da equipe** sem exibi-la. Não pede nem usa a chave Supabase. Por padrão, o usuário é `equipe`; use `--username` se você o alterou. Para testar localmente, aceita `--url http://127.0.0.1:8000`.

Ele cria um ZIP `coletas-DATA-HORA.zip` com:

- `records.json`: metadados, coordenadas, precisão, origem, revisão e análise original.
- `photos/<id>.jpg`: foto processada, ligada ao registro pelo identificador.
- `manifest.json`: versão do formato, data e SHA-256 de cada foto.

Faça a exportação quando ninguém estiver criando/excluindo coletas: banco e fotos não formam um snapshot global transacional. Não sobrescreve backups existentes. Em caso de falha, `.partial` não é backup válido; use um nome novo via `--output` ao repetir. Proteja o ZIP: contém imagens e localização. Não o coloque no GitHub. Os nomes padrão estão no `.gitignore`.

Essa exportação facilita migrar para outra infraestrutura ou preparar datasets. É backup lógico de coletas, sem usuários/estrutura SQL/configuração do provedor; não substitui um backup PostgreSQL completo. Rotina recomendada para o piloto: exportar ao fim de cada dia e conferir se algumas fotos abrem corretamente.

## 9. Atualizações, limites e solução de erros

- Atualize o código no mesmo repositório e faça deploy do mesmo serviço Render. O Supabase conserva os dados. Coletas locais em SQLite não são migradas automaticamente.
- Render Free suspende após 15 minutos sem acessos; a primeira abertura pode demorar. Supabase Free pode pausar por baixa atividade durante uma semana. Antes de sair, abra o app e confira no painel se ambos estão ativos. Não use ping automático para contornar regras do provedor.
- Se o projeto Supabase estiver pausado, retome-o pelo painel. Se atingir uma cota, não ative plano pago automaticamente: avalie exportação, volume e limpeza deliberada após backup.
- `503` ao listar/salvar: confira URL, chave secreta, projeto ativo, execução do SQL, grants da tabela e nome do bucket. A resposta da interface é segura e não inclui a mensagem bruta com possíveis dados internos.
- `401` do app: usuário/senha da equipe. `401/403` do Supabase: confira a chave secreta; publishable/anon não serve neste fluxo. Nunca abra bucket/tabela ao público para resolver o erro.
- Banco e Storage não compartilham transação. Um salvamento reserva a linha como `uploading`, envia a foto e só então muda para `ready`. Em falha, há tentativa de limpeza; interrupção de rede pode deixar resíduos. A lista mostra apenas `ready`. No SQL Editor, consulte linhas antigas com `state = 'uploading'`; compare o ID com o Storage antes de retomar ou limpar manualmente. Faça backup antes de excluir.
- Uma exclusão remove a foto antes da linha; se falhar entre etapas, repetir pode concluir a operação. Backups anteriores continuam contendo os arquivos até vocês os removerem conforme a política da equipe.
- Toda pessoa com a senha compartilhada pode ler/exportar/excluir coletas e consumir Gemini. Não há contas individuais ou limite financeiro. A chave secreta Supabase fica só no backend e bypassa RLS; não a exponha.
- Render e Supabase Free têm limites operacionais; este é um piloto acadêmico, não uma garantia de operação gratuita para qualquer volume. O Gemini continua sujeito às cotas e cobrança do projeto Google.

Referências: [Render Free](https://render.com/docs/free), [FastAPI no Render](https://render.com/docs/deploy-fastapi), [Storage privado](https://supabase.com/docs/guides/storage/buckets/creating-buckets), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) e [preços/cotas Supabase](https://supabase.com/pricing).

## Alternativa Docker

`Dockerfile`, `compose.yaml` e `deploy/Caddyfile` continuam disponíveis para VPS futura. Nesse caso configure domínio real, senha da equipe e use `STORAGE_PROVIDER=sqlite` com volume persistente ou `supabase` com credenciais no ambiente. A configuração Compose força autenticação. Este tutorial Render não usa esses arquivos, não exige domínio próprio e não cria disco no Render.
