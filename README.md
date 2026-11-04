# Coleta FCTE — fotos e mapeamento

Protótipo de pesquisa com interface responsiva, GPS, mapa, análise Gemini/mock e registros em SQLite. Não usa planta oficial nem inventa dados reais da UnB.

## Executar localmente

Requer Python 3.11+. No PowerShell, na raiz do projeto:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.lock.txt
Copy-Item .env.example .env
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000 --no-access-log
```

Não sobrescreva seu `.env` existente. As dependências já estão instaladas nesta máquina. Abra http://127.0.0.1:8000. Documentação da API em `/docs`.

## Coletar

1. Tire uma foto pela câmera ou selecione JPEG/PNG/WebP da galeria.
2. Toque em **Usar minha localização**. Confira coordenadas, precisão e horário. Se quiser, ative GPS automático para cada nova foto tirada agora, somente nesta sessão.
3. Confirme o ponto ou corrija tocando no mapa, arrastando o marcador ou digitando coordenadas. Pode continuar sem coordenadas. GPS original e ponto corrigido ficam separados.
4. Opcionalmente autorize e execute a análise de IA. Confira categoria e descrição finais; objetos e textos da IA continuam como sugestões, sem confirmação automática.
5. Preencha nome, prédio, andar e observações. Marque a revisão humana se concluída e clique em **Salvar registro**. É possível salvar sem executar IA.
6. Consulte fotos e pontos na lista/mapa. Exporte registros revisados em GeoJSON ou exclua uma coleta com sua foto. **Nova coleta** limpa foto, localização e sugestões, mantendo prédio e andar para agilizar.

Sugestão original e campos humanos ficam separados. Sem revisão, o registro fica pendente. Revise antes de salvar: edição posterior e histórico de alterações ainda não estão implementados.

## Gemini e custo

No `.env`, somente no backend:

```dotenv
VISION_PROVIDER=mock
VISION_MODEL=gemini-3.5-flash-lite
GEMINI_API_KEY=
VISION_TIMEOUT_SECONDS=90
MAX_IMAGE_BYTES=10485760
```

Para Gemini, crie uma chave em https://aistudio.google.com/api-keys, preencha localmente e altere `VISION_PROVIDER=gemini`. Reinicie o servidor após editar `.env`. Não envie a chave pelo chat, frontend ou Git. `/health` informa presença de credenciais, sem revelar o segredo; não prova validade.

O mock não precisa de internet para gerar a resposta fictícia. A análise real depende de acesso ao modelo e cota da sua conta. Não há troca automática de modelo nem repetição automática de chamadas. Assinatura estudantil não garante API gratuita ou ilimitada: confira nível de cobrança e cotas em https://aistudio.google.com/projects e https://aistudio.google.com/rate-limit.

No nível pago, estime `(tokens de entrada / 1 milhão × preço de entrada) + (tokens de saída cobrados / 1 milhão × preço de saída)`, considerando raciocínio conforme o modelo. Resolução/processamento afetam os tokens. `usage` informa contagens quando disponíveis; confirme no painel. Um timeout pode consumir cota sem resposta. Não há orçamento ou limite financeiro no código. Na faixa gratuita, conteúdo pode ser usado para melhorar produtos Google, conforme os termos.

Fontes oficiais: [assinaturas](https://ai.google.dev/gemini-api/docs/google-ai-plans), [preços](https://ai.google.dev/gemini-api/docs/pricing), [cobrança](https://ai.google.dev/gemini-api/docs/billing) e [JSON Schema](https://ai.google.dev/gemini-api/docs/generate-content/structured-output).

## Celular e deploy

O tutorial completo está em [DEPLOY.md](DEPLOY.md): **Render Free + Supabase Free**, sem servidor próprio, domínio comprado ou disco Render. O `render.yaml` usa Python, HTTPS gerenciado e senha da equipe; `supabase/setup.sql` prepara tabela com RLS e bucket privado. As fotos ficam no Storage, os metadados no PostgreSQL. Os planos têm cotas e a publicação ainda depende da configuração das suas contas. Docker Compose + Caddy continua como alternativa para VPS.

No celular, `http://IP-DO-PC:8000` normalmente não permite GPS. Use HTTPS com certificado válido. No próprio computador, localhost permite testar geolocalização, cuja precisão pode ser baixa. Há mensagens para permissão negada, indisponibilidade e timeout.

GPS representa a posição aproximada do dispositivo; não garante o ponto do objeto nem identifica sala ou andar. Acima de 30 m há aviso, sem garantia abaixo desse valor. Fotos de galeria não disparam GPS automaticamente e exigem confirmação do local. Esta versão não extrai localização EXIF. Se o mapa falhar, GPS/coordenadas manuais e salvamento sem ponto continuam disponíveis.

Mapa genérico com Leaflet 1.9.4 e OpenStreetMap. Configure `MAP_TILE_URL` e `MAP_ATTRIBUTION`. Atribuição visível; sem download em massa ou mapas offline. Mosaicos públicos têm limites e disponibilidade de melhor esforço: [política OSM](https://operations.osmfoundation.org/policies/tiles/). CDN e provedor de mapas recebem acessos do navegador; a região consultada pode revelar a área da coleta. Esses acessos não vão ao Gemini.

## Dados e segurança

`STORAGE_PROVIDER=sqlite` é o padrão local: `DATA_DIR` define o diretório, por padrão `./data`, com registros e fotos no arquivo `collections.sqlite3`. No Docker, o volume local persistente é montado em `/app/data`. Não há pasta de fotos exposta publicamente.

Para nuvem, configure `STORAGE_PROVIDER=supabase`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY` e `SUPABASE_BUCKET=campus-photos`. A chave secreta fica somente no backend. O adaptador usa REST com `httpx`, já instalado; não adiciona SDK. Não há fallback para SQLite em caso de falha Supabase. A integração salva JPEG em bucket privado e JSON/metadados em PostgreSQL; fotos não consomem a cota do banco como BLOB/Base64. SQL e instalação estão no [tutorial](DEPLOY.md).

O backend valida o conteúdo real da imagem: até 10 MiB e 25 megapixels por padrão. Reencoda os pixels em JPEG até 1600 × 1600 sem EXIF. Só pixels e instrução são enviados ao Gemini, sem GPS, nome do arquivo ou campos do cadastro. Isso não anonimiza o que aparece na foto: evite pessoas, documentos, telas e áreas restritas. O protótipo não declara adequação automática à LGPD.

GeoJSON inclui somente revisados e coordenadas `[longitude, latitude]`; sem ponto, a geometria é `null`. Não exporta fotos, segredos ou sugestões brutas. Para exportar os registros completos com fotos, use `scripts/export_dataset.py`, conforme [DEPLOY.md](DEPLOY.md). Fotos processadas têm até 1600 × 1600; originais em resolução integral não são preservados. Excluir remove a foto e o registro ativos; backups podem conservar cópias. PostgreSQL e Storage não compartilham transação; o adaptador tenta compensar falhas e o tutorial explica como identificar resíduos de operações interrompidas.

Sem senha, use somente em `127.0.0.1`. Definir `APP_PASSWORD` protege página, fotos, exportação, documentação e API. No deploy, Compose força autenticação e a aplicação recusa senha com menos de 16 caracteres. A porta 8000 não é publicada. CORS permanece fechado e escritas vindas de outra origem são bloqueadas. Todos com a senha compartilham acesso aos registros e consumo da API; não há contas individuais ou rate limit por pessoa.

## Estrutura e testes

- `backend/main.py`: rotas, autenticação e proteção de origem.
- `backend/config.py`: ambiente e validação do deploy.
- `backend/images.py`: validação e processamento da foto.
- `backend/providers.py`, `schemas.py`: Gemini/mock e validação da resposta.
- `backend/records.py`: GPS, revisão, SQLite e GeoJSON.
- `backend/cloud_store.py`: adaptador Supabase (metadados e fotos privadas).
- `supabase/setup.sql`: estrutura inicial e permissões.
- `scripts/export_dataset.py`: exportação ZIP com registros, fotos e hashes.
- `backend/static/`: interface, câmera, mapa e coleção.
- `tests/`: verificações sem chamadas reais ao Gemini.
- `Dockerfile`, `compose.yaml`, `deploy/Caddyfile`: deploy preparado.
- `render.yaml`, `.python-version`: deploy gerenciado no Render, sem servidor próprio.

```powershell
.\.venv\Scripts\python.exe -m pytest -q
Get-Content -Raw -Encoding utf8 backend/static/app.js | node --check
Get-Content -Raw -Encoding utf8 tests/frontend.test.cjs | node
```

`requirements.lock.txt` fixa as versões instaladas. Foram aprovados 43 testes Python e 4 testes JavaScript, sem chamadas reais de IA ou Supabase. Cobrem o adaptador REST, separação arquivo/metadados, falhas e compensação, exportação ZIP, autenticação, GPS, imagens, persistência local e GeoJSON. Os testes de nuvem simulam as respostas HTTP; SQL, bucket e deploy precisam ser verificados na conta real seguindo o tutorial. O navegador de teste estava indisponível, portanto não houve validação visual automatizada. Câmera/GPS físicos também precisam de teste no celular.

## Limitações e evolução

Não há fila offline nem sincronização. O formulário é preservado na aba em caso de falha, mas fechar/recarregar pode perder dados não salvos. Se um salvamento ficar sem resposta, confira a lista antes de repetir: não há deduplicação automática entre tentativas. Listagem sem paginação, adequada a pequenos levantamentos.

Edição posterior, histórico de revisão, filtros, exportação JSON dedicada e usuários individuais ficam pendentes. `/api/records` permite consultar o conjunto em JSON. Para crescer: PostgreSQL/PostGIS, armazenamento de objetos, autenticação individual e histórico. `VisionProvider` permite adicionar OpenAI; esse adaptador ainda não foi implementado. RAG, transporte, matrícula e sistema multiagentes ficam para fases futuras.
