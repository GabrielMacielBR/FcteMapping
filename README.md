# Campus FCTE — assistente, mapa interno e coleta

A tela inicial (`/`) é o **mapa 3D do campus**, com rotas a pé e, por cima dele, o **assistente**. O chat consulta o **RAG de serviços e infraestrutura do FCTE-Campus** (Grupo 09), o **RUmo** (Grupo 04, RU e disciplinas) e a ferramenta de **mapas internos** para ambientes e ações. Cada parte conserva suas fontes. Veja [Assistente](#assistente).

A coleta de fotos fica em `/coleta`: protótipo de pesquisa com interface mobile por etapas, GPS, mapa, análise Gemini/mock e registros em SQLite local ou Supabase. Não usa planta oficial nem inventa dados reais da UnB.

O app funciona **offline**: instalado no celular, ele abre sem rede, guarda cada coleta numa fila local e envia tudo quando houver internet. Ao chegar no servidor, a foto passa por **censura automática de rostos e placas** antes de ser salva ou analisada. Outra pessoa da equipe revisa, aprova ou devolve cada coleta.

## Executar localmente

Requer Python 3.11+ e Node 22.18+ (ou 24). No PowerShell, na raiz do projeto:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.lock.txt
Copy-Item .env.example .env
cd frontend; npm ci; npm run build; cd ..
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000 --no-access-log
```

Não sobrescreva seu `.env` existente. Abra http://127.0.0.1:8000 (mapa e assistente) ou http://127.0.0.1:8000/coleta (coleta). Documentação da API em `/docs`.

**Desenvolvendo o frontend.** Com o backend rodando na porta 8000, `cd frontend; npm run dev` abre http://localhost:5173 com recarga instantânea (`/api`, `/health` e `/tiles` vão para o backend). `npm run typecheck` confere os tipos. Depois de mudar o frontend, `npm run build` para o backend (porta 8000) servir a versão nova.

## Frontend

Vite + TypeScript (estrito) + React, em `frontend/`:

| Página | Entrada | Como é feita |
|---|---|---|
| `/` mapa do campus | `src/campus/main.ts` | Mapa 3D (MapLibre) em `campus.ts`, imperativo; o painel do Milton é React (`chat.tsx`) |
| `/entrar` | redirecionamento | Link antigo: segue para `/coleta` |
| `/coleta` | `src/coleta/main.ts` | Coleta, fila offline e registros (Leaflet do npm) |
| `/planta`, `/planta/editar` | `src/planta/main-planta.ts`, `main-editor.ts` | Mapa interno e editor; o pdf.js só baixa ao escolher um PDF |

MapLibre, React e Leaflet saem em arquivos separados com hash no nome (`/static/`, cache de um ano); a rota a pé roda num Web Worker (`src/campus/rotas_worker.ts`). O service worker (`src/sw.ts`) recebe do build a lista de arquivos. Dados, ícones, fonte e os scripts de tema e teclado (que rodam antes de pintar) ficam em `frontend/public/assets/`, servidos em `/assets/` sem hash, porque os scripts Python os geram. O build vai para `frontend/dist`, que o FastAPI entrega (`backend/web.py`); `node_modules` e `dist` ficam fora do Git.

Testes: `python -m pip install pytest` e `python -m pytest`. Cobrem gravação, idempotência, várias fotos, contas, revisão, edição com histórico, censura obrigatória e manual, limite de envios, filtros, exportação, expurgo, mosaicos, Supabase (simulado), mapas internos, integridade dos mapas gerados e, com Node instalado, a leitura de GPS da foto, a sugestão de prédio offline, as rotas, o sol e o tempo e o service worker (rede e cache simulados). `tests/test_fuzz_api.py` manda entradas estranhas para a API (JSON quebrado, NaN, ids com `..`, imagens em modos de cor raros, envio sem tamanho) e confere que nada vira erro 500 nem estraga o que está salvo.

## Assistente

O botão **Perguntar**, no topo do mapa (e o atalho na folha de busca), abre o chat: tela cheia no celular, coluna à direita no computador, com o mapa visível ao lado. `/?pergunta=...` já abre o assistente perguntando. Cada pergunta passa pelo orquestrador (`POST /api/chat`, em `backend/assistente.py`), que a divide entre os dois sistemas:

| Parte | Quem responde | Com o quê |
|---|---|---|
| **Mapa da FCTE** (Grupo 09) | este servidor | salas, laboratórios, banheiros e prédios dos mapas internos, com **Ver no mapa** (`/#ued/T-004`), que leva a câmera até a sala; de lá, **Como chegar** traça a rota a pé |
| **Serviços e infraestrutura** (Grupo 09) | API do FCTE-Campus (`G09_API_URL`) | biblioteca, serviços estudantis gerais, saúde, acessibilidade e infraestrutura, com trechos, versão e fontes documentais |
| **RUmo** (Grupo 04) | API do RUmo (`RUMO_API_URL`) | preços, cardápio e horários do RU; pré-requisitos e fluxo das disciplinas |
| **Ônibus até a FCTE** | ferramenta deste servidor (`backend/transporte.py`) | paradas, linhas diretas, sentido do percurso e saídas programadas do terminal, consultados no DFTrans; caminhada via OpenStreetMap/FOSSGIS |

As respostas voltam **separadas**, cada uma com o selo do grupo e as fontes citadas `[n]`. Foi o combinado com o mentor: nenhum sistema responde pelo outro. Pergunta composta ("onde fica o Lab. de Software e o que tem no almoço hoje?") vira duas subperguntas, consultadas em paralelo. Se o RUmo estiver fora do ar, a parte do mapa sai normalmente, com um aviso.

**IA gratuita (OpenRouter).** Com `CHAT_LLM_KEY` (chave de https://openrouter.ai/keys) e um modelo `:free` em `CHAT_LLM_MODEL`, um LLM divide a pergunta, entende o histórico ("e no andar de cima?") e redige a parte do mapa. A redação só é aceita se citar os ambientes encontrados; senão, fica a resposta montada pelos dados. Sem chave, tudo funciona por regras (palavras-chave e busca por nome, código, tipo, prédio e andar), com respostas mais secas. Modelos gratuitos têm limite diário e podem demorar: o chat avisa enquanto espera.

**Gemini no Milton.** A mesma integração aceita a API compatível do Google: `CHAT_LLM_URL=https://generativelanguage.googleapis.com/v1beta/openai`, `CHAT_LLM_KEY=<chave Gemini>` e `CHAT_LLM_MODEL=gemini-3.5-flash-lite` (confira acesso e cota do projeto). O roteador conhece Grupo 09, Grupo 04 e a ferramenta de ônibus. Perguntas compostas podem gerar consultas aos dois RAGs; ônibus vai à ferramenta de transporte. O seguimento **“peça minha localização”** retoma a pergunta espacial ou de ônibus anterior, inclusive quando a LLM falha, e reapresenta o formulário. Sem destino anterior, pede primeiro qual é o destino. Não pede permissão nem lê GPS sozinho: a pessoa toca no botão da interface. Para banheiros próximos, o frontend compara os percursos até os destinos do inventário e usa o motor de rotas existente; dentro de um prédio, pede andar/ambiente porque o GPS não identifica o piso. Se algum percurso não puder ser calculado, qualifica a escolha como a menor entre as rotas completas disponíveis.

**RUmo.** No repositório do Grupo 04: `pip install -r requirements-api.txt` e, dentro de `rag/`, `uvicorn rumo_rag.api:app --port 8001`. Para a geração usar o OpenRouter: `RUMO_LLM_BACKEND=openai RUMO_OPENAI_URL=https://openrouter.ai/api/v1 RUMO_OPENAI_MODEL=<modelo>:free RUMO_OPENAI_KEY=<chave>`. Aqui: `RUMO_API_URL=http://127.0.0.1:8001`. Publicado (o `render.yaml` do RUmo cria o serviço `rumo-api` no Render), a API exige um token: copie o `RUMO_API_TOKEN` gerado lá para o `RUMO_API_TOKEN` deste serviço, junto com `RUMO_API_URL=https://rumo-api.onrender.com` (ou o endereço que o Render der).

**Grupo 09 documental.** Inicie o projeto [FCTE-Campus](https://github.com/Muniz2811/FCTE-Campus), localmente na porta 8001 ou em uma hospedagem separada. Aqui, configure `G09_API_URL=http://127.0.0.1:8001` para uso local. No Render, use a URL HTTPS pública da API do FCTE-Campus e `G09_API_TOKEN` com o mesmo valor de `RAG_API_TOKEN` daquele serviço. O token é separado da chave Gemini e da senha de login do chat independente. O cliente acrescenta `/perguntar` automaticamente; não inclua essa rota na URL base. Nunca aponte para o próprio `coleta-fcte`.

**Contrato comum v1.0.** `POST /perguntar` continua disponível neste portal como compatibilidade: consultas de localização resolvidas no mapa usam essa ferramenta; consultas documentais vão à API do Grupo 09. A integração direta recomendada usa `/perguntar` no próprio FCTE-Campus. O corpo contém `pergunta`, `contexto` (campus, data, curso e UUID anterior quando aplicáveis) e `max_trechos`. O retorno mantém `grupo`, `resposta`, `encontrou_base`, `fontes` e `tempo_ms`. As respostas documentais do Grupo 09 acrescentam `status`, `contrato_versao`, `request_id`, `base_version`, `afirmacoes` e `trechos`. O contrato completo está no [README do FCTE-Campus](https://github.com/Muniz2811/FCTE-Campus#integração-com-o-orquestrador-e-acesso-online).

Os estados são `answered` (respondido), `insufficient` (faltam evidências) e `unavailable` (falha técnica). O cliente também aceita o contrato legado do RUmo e deriva o status a partir de `encontrou_base`. Preserva versões, chunks e trechos quando o serviço os fornece. Cada bloco mantém seus próprios índices de fonte; não há uma nova geração de texto misturando as respostas. Uma falha de um serviço mantém as demais partes disponíveis. Não há retentativa automática de chamadas que possam consumir cota.

`GET /api/chat/estado` informa **configuração**, não saúde remota: `llm`, `rumo` e `grupo09`. O chat mostra fontes com trechos e versões e preserva o UUID da última resposta documental para complementos de pergunta. O cliente tem espera máxima de três minutos; encerrar a espera não garante cancelamento de uma chamada já iniciada no provedor.

### Ônibus até o campus

Pergunte **“Qual ônibus pego amanhã para a FCTE?”**. O chat abre a data da viagem (horário de Brasília) e solicita **Usar minha localização e buscar ônibus** ou o **código numérico de uma parada**. O GPS aceita origens fora do campus. Esta primeira versão não interpreta um endereço digitado: sem GPS, use o código da parada ou o planejamento externo.

O formulário chama `POST /api/transporte/planejar`. Exemplo sem localização pessoal:

```json
{"codigo_parada":"1916","data":"2026-11-18"}
```

Também aceita `{"origem":{"latitude":-16.023,"longitude":-48.057},"data":"2026-11-18"}`; use apenas uma forma de origem. `caminhada_maxima_m` limita a caminhada até o embarque (padrão 1.200 m, máximo 3.000 m). O retorno traz texto, alternativas estruturadas, paradas, fontes, data e `tempo_real:false`. Não é um novo corpus do RAG: **linhas e horários são consultados pela ferramenta**, sem chamada ao Gemini/OpenRouter nesse fluxo. Os contratos e fontes dos RAGs permanecem separados.

O servidor consulta o [serviço público do DFTrans](https://www.sistemas.dftrans.df.gov.br/linha/numero/0.205): cadastro de paradas (`/parada/geo/paradas`), linhas por parada (`/linha/parada/codigo/{codigo}`), percurso por sequencial (`/percurso/linha/{sequencial}`) e tabela (`/horario/linha/{sequencial}`). Converte as coordenadas Web Mercator para longitude/latitude, procura até oito paradas próximas da origem e oito a até 1 km da referência do campus, cruza **sequencial e sentido**, confere a ordem no traçado e filtra o dia da semana. Retorna no máximo três alternativas candidatas, priorizando inicialmente menor soma de distâncias em linha reta até as paradas; **não afirma que são as viagens mais rápidas ou todas as linhas possíveis**. A última caminhada termina na referência geral do campus, não na porta de uma sala.

**Limites dos dados:** os horários publicados são **saídas do terminal**, não previsões de chegada à parada. Não há rastreamento de veículos, ETA de embarque/chegada ao campus nem cálculo de baldeações no chat. A grade semanal não identifica exceções de feriados. Algumas paradas existem no cadastro sem linhas vinculadas; percursos faltantes, indisponibilidade de consultas ou sentido não confirmado geram aviso de lista parcial. Ausência de resultado não comprova ausência de ônibus. O botão de Google Maps abre o planejamento externo, inclusive baldeações; os resultados de lá não são importados ao chat.

Caminhadas usam o serviço comunitário [FOSSGIS/OSRM para pedestres](https://routing.openstreetmap.de/about.html), com identificação do aplicativo, atribuição e intervalo mínimo de 1,05 s entre chamadas. Se a rota falhar ou o encaixe na rede ficar distante, o chat exibe **distância em linha reta, sem minutos**. O serviço não garante passagens abertas, portões ou acessibilidade. A origem só é lida após tocar no botão; segue ao backend e ao provedor de caminhada, que registra consultas conforme sua política. Não é incluída no histórico do chat, nas fontes ou nos links externos de planejamento. Coordenadas das **paradas públicas** são exibidas para permitir abrir o embarque no mapa.

**Render:** nenhuma nova chave nem pacote de IA é necessário. Os padrões de `TRANSPORTE_API_URL`, `TRANSPORTE_WALK_URL`, `TRANSPORTE_TIMEOUT_SECONDS` (12) e `TRANSPORTE_CACHE_SECONDS` (1.800) estão em `.env.example`; os dados do DFTrans ficam em cache de memória por 30 minutos, com até quatro consultas simultâneas e 256 entradas. Não usa Supabase para transporte. Mantenha **um worker/uma instância** no protótipo para respeitar o limite global do serviço comunitário (1 requisição/s); em escala, substitua o provedor por infraestrutura própria/contratada e coordene o limite entre instâncias. `TRANSPORTE_WALK_URL=` desliga as consultas de caminhada. A busca completa tem limite de 75 s e oferece alternativa externa quando o provedor falha. Endpoints públicos não têm garantia de disponibilidade ou contrato comercial de API.

Conferência em 17/11/2026: o DFTrans retornou 5.466 paradas; para a origem pública de exemplo acima e quarta-feira 18/11, foram recuperadas as linhas **0.234, 0.205 e 0.225**, com paradas e horários. É evidência de integração, não validação de campo dos itinerários. A consulta informou resultado parcial. O código também foi conferido com respostas simuladas para sentido invertido, dia útil/fim de semana, falha do provedor e GPS fora do campus.

`GET /api/chat/estado` também informa `provedor`, `modelo` e `transporte`. O modelo padrão no código é `nvidia/nemotron-3-ultra-550b-a55b:free`, mas só é chamado quando `CHAT_LLM_KEY` está configurada; isso não comprova disponibilidade desse modelo no catálogo do provedor. Em 17/11/2026, a consulta ao Render retornou `llm:false` e `modelo:null`: o Milton estava roteando por regras, enquanto os RAGs continuavam sendo serviços independentes. O Gemini do Grupo 09 não depende de `CHAT_LLM_KEY`.

**Render.** As variáveis adicionais já estão em `render.yaml`: `G09_API_URL`, `G09_API_TOKEN` e `G09_TIMEOUT_SECONDS` (120). Os modelos e o Chroma do Grupo 09 continuam no outro serviço; este backend faz somente chamadas HTTP. Para executar os três serviços localmente, reserve 8000 para este portal, 8001 para o FCTE-Campus e, por exemplo, 8002 para o RUmo. No comando do RUmo acima, troque `--port 8001` por `--port 8002` e configure `RUMO_API_URL=http://127.0.0.1:8002`.

**OpenClaw.** A skill em `integracoes/openclaw/skills/campus-fcte` leva o mesmo assistente para a interface do OpenClaw (e para Telegram ou WhatsApp). O passo a passo, com o OpenRouter gratuito, está em [integracoes/openclaw/README.md](integracoes/openclaw/README.md).

O assistente abre sem login, como todas as telas do app. `RATE_LIMIT_CHAT` (padrão 30) limita perguntas por minuto por IP. O chat precisa de rede; o mapa e a coleta continuam funcionando offline.

## Identidade visual

Todas as telas usam o design system de `frontend/src/styles/tokens.css`: azul UnB `#003366`, verde UnB `#006633`, neutros levemente azulados e componentes `u-btn`, `u-fab`, `u-chip` e `u-tag`. O assistente (`chat.css`, prefixo `as-`) usa só esses tokens. O alto contraste (☀) da coleta continua valendo por cima de tudo.

## Acesso, revisão e prazo de guarda

Todas as telas e APIs do coleta-fcte funcionam sem login, incluindo registros, fotos, propostas, exportações, revisão e editor de mapas. Variáveis antigas de autenticação (`APP_REQUIRE_AUTH`, `APP_PASSWORD`, `APP_USERS`, `APP_REVIEWERS`, `SESSION_SECRET`, `PUBLIC_MAP`, `PUBLIC_COLLECT`) são ignoradas, mesmo se ainda estiverem no Environment do Render. Novas operações têm autor nulo; o histórico antigo é preservado.

**Revisão.** Em **Salvas**, cada coleta pode ser **aprovada** ou **devolvida** com um motivo, sem conta ou papel de revisor. Situações: `pending` (pendente), `reviewed` (conferida por quem coletou), `approved` (aprovada), `returned` (devolvida). A revisão humana continua sendo uma etapa explícita, mas o sistema não verifica a identidade de quem a executa.

**Edição com histórico.** **Editar** corrige nome, prédio, andar, categoria, etiquetas, código, descrição e observações. Cada mudança entra em `history` com autor, data e valor antes/depois. Mudar uma coleta aprovada ou devolvida tira a aprovação: ela volta para revisão. Ponto e fotos não são editáveis.

`RATE_LIMIT_RECORDS` (padrão 60) e `RATE_LIMIT_ANALYZE` (padrão 12) limitam envios por minuto por IP. Acima do limite o servidor responde 429 com `Retry-After` e a fila do celular espera esse tempo. O limite fica na memória do processo: vale para uma instância só, como no Render Free.

`RETENTION_DAYS` define o prazo de guarda. Coletas mais antigas são apagadas com as fotos ao subir o servidor e, depois, no máximo a cada 6 horas. O padrão `0` nunca apaga; defina o prazo combinado com a universidade.

## Termo de finalidade

Na primeira abertura, o app mostra `config/consent.json` (finalidade, base legal, cuidados) e só libera a câmera depois de **Li e concordo**. Cada coleta guarda `consent_version`. Ao mudar o texto, suba `CONSENT_VERSION`: todos aceitam de novo. **O texto atual é um rascunho**, com a base legal marcada como “a definir”: valide com a universidade antes de coletar em campo.

O botão **?** no topo abre as orientações de coleta (o que fotografar, cópia da galeria, GPS, andar, revisão). Elas também aparecem uma vez depois do termo.

## Formulário configurável

`config/form.json` define categorias (`value` e `label`), andares e etiquetas. Mudar o arquivo e reiniciar o servidor muda o app, sem tocar no código; o celular guarda a versão mais recente para uso offline. As categorias que a IA sugere (`sala_de_aula`, `corredor` etc.) continuam sempre válidas. Arquivo inválido impede o servidor de subir, com a mensagem do erro.

## Consultar e exportar

Em **Salvas**: busca por texto, filtro por situação e prédio, 20 coletas por página, mapa da página atual e o painel **Cobertura do campus**, com coletas e aprovadas por prédio e andar, incluindo prédios do catálogo ainda sem nenhuma.

`/api/records` aceita `q`, `status`, `building`, `collected_by`, `limit` e `offset`; o total filtrado vem em `X-Total-Count` e, sem `limit`, devolve tudo. `/api/coverage` traz a cobertura. `/api/export.csv` e `/api/export.xlsx` trazem todas as coletas com os mesmos filtros; texto que começa com `=`, `+`, `-` ou `@` sai com apóstrofo, para a planilha não executar como fórmula. `/api/export.geojson` traz só as conferidas ou aprovadas.

Cada registro novo traz `schema_version` (hoje 3). Sem o campo: versão 1, anterior ao bloco `privacy` completo e ao autor. Versão 2: sem várias fotos, código, histórico e revisão.

## Offline: fila no celular

O app é instalável (PWA). Na primeira visita com internet ele guarda a interface, o Leaflet, os ícones, o formulário, o termo e o catálogo de prédios; depois disso abre sem rede.

**Atualização sem aba anônima.** Páginas, JS, CSS e mapas vêm sempre da rede primeiro; o servidor responde `304` quando o arquivo não mudou (ETag), então isso custa pouco. A cópia guardada só entra sem rede, com erro 5xx (servidor acordando) ou se a rede travar por mais de 6 s. A versão do service worker inclui uma impressão dos arquivos do frontend: cada deploy instala um service worker novo, que apaga o cache da versão anterior. `APP_VERSION` continua valendo, mas não precisa mais ser lembrado a cada deploy. As últimas respostas da API (mapas internos, catálogo) ficam num cache à parte que sobrevive aos deploys. JSON, GeoJSON, JS e CSS saem comprimidos (gzip): os mapas de 1 a 1,5 MB caem para uma fração disso.

**Toda coleta vai primeiro para a fila local**, mesmo com internet. As fotos ficam no IndexedDB do aparelho e sobrevivem a fechar o app. O app pede ao navegador armazenamento persistente, para a fila não ser apagada quando faltar espaço.

O envio é uma coleta por requisição, na ordem, com um `client_id` gerado no celular: reenviar a mesma coleta devolve o registro já salvo em vez de duplicar. Falha de rede e erro 5xx voltam para a fila com espera crescente (15 s a 10 min); erro 4xx marca a coleta como recusada até correção manual. Assim que o servidor confirma, as fotos são apagadas do celular.

**Segundo plano.** Quando o sistema acorda o service worker (Background Sync ao reconectar e, no Chrome com o app instalado, Periodic Background Sync), ele mesmo envia a fila, sem aba aberta. Página e service worker usam a mesma trava e nunca enviam juntos. Isso depende do navegador: funciona no Chrome/Android; no iPhone (Safari) não existe, e o envio acontece ao abrir o app.

**Servidor dormindo.** O Render Free hiberna. O app acorda o servidor ao abrir (`/ping`) e, se um envio demora mais de 6 s, avisa que o servidor está acordando (até 1 minuto) em vez de mostrar erro.

Na aba **Fila**:
- último envio e última conferência com o servidor;
- espaço usado do navegador, com aviso acima de 80% e recusa de nova coleta quando não cabe;
- **Conferir com o servidor**: pergunta quais coletas da fila já estão lá (`/api/records/status`), marca como enviadas as que chegaram sem o celular saber e avisa das que sumiram (excluídas ou expiradas);
- **Salvar cópia da fila**: baixa um JSON com as coletas não enviadas, fotos incluídas. **Restaurar cópia da fila** junta o arquivo de volta, sem duplicar. Use no fim do dia ou antes de trocar de celular.

**Mapa offline.** Com `TILE_CACHE_ENABLED=true` (padrão), o mapa vem do próprio servidor (`/tiles/z/x/y.png`), que busca cada mosaico no OpenStreetMap uma vez só para toda a equipe e guarda em disco (`TILE_CACHE_MAX_FILES`). Só serve dentro de `TILE_BBOX` (caixa do campus) e entre `TILE_MIN_ZOOM` e `TILE_MAX_ZOOM`, o que respeita a [política do OSM](https://operations.osmfoundation.org/policies/tiles/). **Baixar este pedaço do mapa** guarda no celular os mosaicos da área visível (limite `OFFLINE_TILE_BUDGET`). No Render Free o disco é apagado a cada deploy; o cache se refaz sozinho. Confira `TILE_BBOX` no `render.yaml`: o valor é aproximado.

**Prédio sem internet.** O catálogo de prédios (`/api/buildings/catalog`) fica guardado no celular e a sugestão roda no aparelho com a mesma regra do servidor.

A análise com Gemini exige rede: marque **analisar ao enviar** e o servidor analisa quando a coleta chega. Se falhar, a coleta é salva e o erro fica em `analysis_error`.

## Censura

A foto é reprocessada no servidor em toda entrada (`/api/records` e `/api/analyze`): só os pixels são reencodados, EXIF e GPS nunca passam, e rostos e placas encontrados são pixelizados, borrados e marcados com um retângulo branco. A operação é irreversível e acontece **antes** de salvar e **antes** de qualquer envio ao Gemini.

O detector de rostos é o YuNet (`config/models/face_detection_yunet_2023mar.onnx`, MIT; veja `config/models/NOTICE.md`), em duas escalas. Sem o modelo, cai para cascatas Haar, que erram muito mais. Placas usam cascatas do OpenCV treinadas em placas russas (`PLATE_BLUR`, ligado): bem menos confiáveis em placa brasileira. Blocos de texto (`TEXT_BLUR=auto`) ficam desligados por padrão, porque apagam também placas de sala e cartazes.

`FACE_BLUR`: `auto` censura quando o detector existe; `required` recusa a foto sem detector (padrão no `render.yaml`); `off` desliga. Cada registro guarda em `privacy` quantos rostos e placas foram borrados, com qual detector, e quantas áreas foram borradas à mão.

**Censura manual.** Em **Salvas**, **Borrar área da foto** abre a foto; arraste o dedo sobre o que precisa sumir e toque em **Aplicar censura**. A foto salva é substituída (no Supabase, o objeto é sobrescrito) e a ação entra no histórico. Não tem volta.

**Medir o acerto.** `python -m scripts.medir_censura PASTA --marcacoes rostos.json --saida PASTA_SAIDA` roda o detector em fotos reais, conta quantos rostos marcados à mão foram pegos e os falsos alarmes, e grava as versões censuradas para conferência. O formato das marcações está no topo do script. Faça isso com fotos do campus antes de prometer qualquer taxa de acerto, e apague as fotos de teste depois.

**Nenhum detector acerta sempre.** Rosto de perfil, de longe, coberto ou em foto escura escapa. Continue evitando fotografar pessoas. A cópia sem censura continua na galeria do celular, fora do alcance do app: o termo e as orientações avisam disso.

## Coletar

**Modo rápido** (interruptor no topo): uma tela só. O GPS contínuo já deixa o ponto pronto quando a foto é tirada; categoria e andar são toques em chips; o nome se monta sozinho. **Salvar e tirar a próxima** guarda na fila e abre a câmera. **Rajada** reaproveita o ponto da coleta anterior, sem esperar o GPS (útil dentro de um prédio). **Mais uma foto deste espaço** acrescenta fotos.

Fluxo completo em quatro telas:

1. **Foto:** câmera ou galeria. Foto da galeria com GPS gravado pela câmera já vem com o ponto de onde foi tirada (`location_source: exif`), com aviso para conferir.
2. **Local:** GPS, toque no mapa ou coordenadas. Ao confirmar, o app sugere o prédio pelo catálogo e avisa se já há coletas a menos de `DUPLICATE_RADIUS_METERS` (padrão 12 m) no mesmo andar — possível duplicata.
3. **Análise:** Gemini/mock opcional, ou **Preencher sem IA**.
4. **Revisão:** prédio, andar, categoria, etiquetas, **código da sala ou patrimônio** (com **Ler QR/código** onde o navegador oferece leitor, como Chrome no Android), descrição e observações (com **Ditar**, por voz, onde houver reconhecimento de fala; no Chrome precisa de internet), e **Mais fotos** (até `MAX_PHOTOS_PER_RECORD`, padrão 4 no total).

Depois de salvar, **Duplicar esta coleta com nova foto** copia todos os campos e abre a câmera: útil para salas iguais em sequência.

O botão **☀** no topo liga o alto contraste para sol forte (preto no branco, letras maiores, bordas grossas). A escolha fica guardada no aparelho.

Erros de JavaScript no celular são enviados ao servidor (até 10 por sessão), aparecem no log como “Erro no celular” e ficam em `/api/client-errors` (últimos 200 desde que o servidor subiu).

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

## Celular

GPS no celular exige HTTPS com certificado válido; `http://IP-DO-PC:8000` normalmente não permite. Localhost permite testar no computador. GPS dá a posição aproximada do aparelho: não identifica sala nem andar. Acima de 30 m há aviso. Se o mapa falhar, use GPS ou coordenadas: a localização continua obrigatória.

Antes de levar a campo, siga o roteiro de [docs/teste-celular.md](docs/teste-celular.md): câmera, GPS, instalação, mapa offline, envio em segundo plano, leitor de código, ditado e leitor de tela só podem ser confirmados num aparelho real.

Ao salvar, a fila copia os bytes da foto para um Blob independente da câmera/galeria e só confirma após a transação do IndexedDB terminar. Contagens usam os índices sem carregar fotos; o envio da página e do service worker lê uma coleta por vez. As prévias são liberadas após salvar ou sair da fila. Falhas mostram o tipo de erro do armazenamento, como `QuotaExceededError` ou `NotReadableError`, em vez de `null`. Falha local não comprova falta de RAM nem erro do Gemini. Não apague os dados do site para tentar corrigir: isso remove as coletas ainda não enviadas.

Se o IndexedDB recusar a gravação e houver internet, o formulário envia diretamente pela mesma API de coleta, incluindo a censura no servidor e a análise opcional. A tela só confirma **Coleta salva!** após a confirmação da foto principal e de todas as adicionais. Se uma resposta se perder ou uma foto adicional falhar, mantenha a página aberta e toque em salvar novamente: o mesmo `client_id`, as mesmas chaves das fotos e o progresso confirmado são reutilizados. Essa alternativa fica apenas em memória até ser concluída; fechar ou recarregar a página perde a tentativa que não chegou ao servidor. Com armazenamento local indisponível e sem rede, a coleta não pode ser confirmada como salva offline.

## Mapa interno dos prédios

`/planta` mostra cada prédio em 3D, andar por andar, no estilo de mapa de shopping: salas, laboratórios, banheiros, escadas e elevador com cor e ícone. Ao tocar numa sala, **Fotografar este ambiente** abre a coleta já preenchida (prédio, andar, nome, código da sala e o ponto da sala no lugar do GPS). Depois de salvar, **Escolher a próxima sala no mapa** volta ao mapa, que marca com ✓ as salas já fotografadas e mostra quantas faltam no andar.

Os prédios iniciais estão em `config/plantas/predios.json` (UED, UAC, RU, LDTEA, Quadra, Praça dos Containers Norte e Sul, Praça Salar). UED e UAC vêm com as salas geradas da planta em PDF; o RU (`mesp`), sem planta oficial, é montado à mão por `python -m scripts.planta_manual config/plantas/mesp.json` a partir de fotos e medidas no satélite. Os outros começam vazios.

Categoria de sala nova vinda dos mapas gerados (por exemplo, `auditorio`) não trava nada: o servidor aceita as categorias que já aparecem nos arquivos de `config/plantas`, o editor mostra o valor como "não listada" e o mapa desenha a sala como "a validar" até ela ganhar cor e ícone em `frontend/src/shared/ambientes.ts`.

`/planta/editar` é o editor. Nele dá para subir a planta do andar (PDF, PNG ou JPG) e encaixá-la sobre o mapa da rua, desenhar salas arrastando, renomear, trocar o tipo, mover, redimensionar e excluir. Também dá para criar andares e prédios novos e mover ou girar o prédio inteiro. Tudo fica no servidor (SQLite local ou tabela `plantas` do Supabase; rode de novo o `supabase/setup.sql`). O editor funciona sem login. Se duas pessoas editarem o mesmo prédio, a segunda a salvar recebe aviso em vez de apagar o trabalho da primeira.

Para gerar um rascunho a partir de um PDF vetorial de arquitetura: `python -m scripts.planta_para_geojson config/plantas/ued.json --saida frontend/public/assets/data/ued.geojson` (precisa de `pip install pymupdf`; veja o cabeçalho do script).

## Nome do prédio: catálogo local

`config/buildings.geojson` é um catálogo de polígonos e nomes revisados pela equipe. Ele começa vazio para não inventar dados reais da UnB. Para cada edifício, adicione uma Feature GeoJSON com geometria `Polygon` em `[longitude, latitude]` e propriedades `id`, `name` e opcionalmente `source`. Use limites reais revisados, anéis fechados e reinicie o backend após alterar o arquivo.

Um prédio só é sugerido se o ponto estiver inequivocamente dentro da área e afastado dos limites considerando a precisão do GPS (25 m quando desconhecida). Continua sendo sugestão. Nenhum serviço externo de geocodificação é consultado e o Gemini não participa.

## Estrutura

- `backend/main.py`: rotas, autenticação, revisão, edição, censura manual e proteção de origem.
- `backend/config.py`: ambiente e validação do deploy.
- `backend/records.py`: validação, SQLite, histórico, revisão, filtros, proximidade, cobertura e GeoJSON.
- `backend/cloud_store.py`: adaptador Supabase (metadados e fotos privadas).
- `backend/images.py`, `backend/faces.py`: processamento da foto e censura automática e manual.
- `backend/form.py`, `config/form.json`: formulário configurável.
- `config/consent.json`: termo de finalidade (rascunho).
- `backend/tiles.py`: mosaicos do mapa com cache em disco.
- `backend/buildings.py`, `config/buildings.geojson`: catálogo de prédios.
- `backend/exports.py`, `backend/limits.py`: planilhas e limite de envios.
- `backend/providers.py`, `backend/schemas.py`: Gemini/mock.
- `backend/web.py`: entrega do frontend na mesma origem da API.
- `backend/assistente.py`: chat (`/api/chat`), roteamento entre Grupo 09 e RUmo, busca nos mapas internos, LLM opcional e contrato `/perguntar`.
- `scripts/export_dataset.py`: exportação ZIP com registros, fotos e hashes.
- `scripts/medir_censura.py`: medição do acerto da censura.
- `frontend/src/campus/chat.tsx`, `frontend/src/styles/chat.css`: assistente (painel React sobre o mapa do campus).
- `frontend/coleta.html`, `frontend/src/styles/style.css`: telas e estilos da coleta (`/coleta`).
- `integracoes/openclaw/`: skill e guia para usar o assistente no OpenClaw.
- `frontend/src/coleta/app.ts`: coleta, fila e navegação.
- `frontend/src/coleta/records.ts`: coletas salvas, revisão, edição, cobertura e censura manual.
- `frontend/src/coleta/db.ts`, `sync.ts`: fila no IndexedDB, cópia de segurança e envio.
- `frontend/src/coleta/exif.ts`, `geo.ts`, `tools.ts`, `frontend/src/shared/errors.ts`: GPS da foto, prédio offline, ditado/leitor de código, erros do celular.
- `frontend/index.html`, `frontend/src/campus/campus.ts`: mapa 3D do campus (página inicial); `rotas.ts`, `rotas_worker.ts` e `rotavista.ts` (rotas a pé e como aparecem), `clima.ts` e `sol.ts` (tempo e luz), `chao3d.ts` (chão modelado).
- `frontend/planta.html`, `editor.html`, `frontend/src/planta/`: mapa interno e editor; `src/shared/ambientes.ts` (tipos de sala, cores e ícones, usados também pelo campus), `geoplanta.ts`, `src/campus/rotulos3d.ts`.
- `backend/plantas.py`, `backend/propostas.py`: mapas internos editáveis e propostas por sala.
- `frontend/src/sw.ts`, `frontend/public/manifest.webmanifest`: app instalável, cache offline e envio em segundo plano.
- `frontend/package.json`: MapLibre 4.7.1 (build CSP), Leaflet 1.9.4, pdf.js 3.11 e React 19 vêm do npm; `frontend/src/vendor/open-bot-avatar`: avatar do Milton.
- `supabase/setup.sql`: estrutura e permissões.
- `Dockerfile`, `compose.yaml`, `deploy/Caddyfile`, `render.yaml`: deploy.
- `tests/`: testes (`python -m pytest`).

O Dockerfile faz o build do frontend num estágio Node e copia `backend`, `config`, `frontend/public` e `frontend/dist` para a imagem final. No Render (runtime Python), o `buildCommand` do `render.yaml` roda `npm ci && npm run build`. Dados privados continuam fora do repositório.

## Limitações

- **Censura:** o acerto não foi medido com fotos reais do campus; use `scripts/medir_censura.py`. Placa brasileira é mal detectada; crachás e telas só saem com censura manual.
- **Termo:** o texto e a base legal são rascunho e precisam ser validados pela universidade.
- **Segundo plano:** não existe no Safari/iPhone; lá a fila sai ao abrir o app.
- **Aparelho real:** câmera, GPS, instalação, mapa offline, leitor de código, ditado e leitor de tela foram testados só em Chromium simulado (Playwright), não num celular. Siga [docs/teste-celular.md](docs/teste-celular.md).
- **Escala:** filtros e cobertura rodam em memória no servidor; bom para milhares de coletas, não para centenas de milhares. Limite de envios e erros do celular ficam na memória de uma instância.
- **Mosaicos no Render Free:** o cache em disco some a cada deploy.
- `VisionProvider` permite adicionar OpenAI; esse adaptador não foi implementado.

## Mapa do campus (página inicial)

`/` abre o campus em 3D: chão modelado (lote oficial, gramados, barro, ruas na largura real, calçadas com meio-fio, vagas e carros, árvores, postes, bancos, guarita, pontos de ônibus), prédios do OpenStreetMap com a altura real e exterior modelado da UED, UAC, RU e LDTEA. Sem `chao.geojson`, volta a foto de satélite. Ao aproximar de um prédio com planta (UED, UAC), as salas aparecem por andar; tocar numa sala leva à coleta (`/coleta?predio=..&sala=..`) e às fotos e propostas. A coleta fica em `/coleta`; o link antigo `/?predio=..&sala=..` redireciona para lá.

Mapa, coleta, fotos, registros, propostas, exportação, revisão e edição abrem sem login. Variáveis antigas de senha ou de fechamento do mapa não alteram esse comportamento.

**Tempo e luz** (`frontend/src/campus/clima.ts`, contas em `sol.ts`): sol e lua na posição real da hora (sombra dos blocos, cor do céu e do chão), luzes acesas à noite, e tempo atual e previsão de 7 dias do [Open-Meteo](https://open-meteo.com/) (sem chave), renovados a cada 10 minutos e guardados no aparelho. Chuva, garoa, neblina e trovoada viram efeito no mapa. O navegador busca a previsão direto no Open-Meteo (liberado no `connect-src` da CSP); o service worker nunca guarda essa resposta. Para ver um efeito sem esperar o tempo: `/?clima=chuva&hora=19:30`.

**Rota no mapa** (`frontend/src/campus/rotavista.ts`): a câmera enquadra a rota inteira já inclinada, o andar aberto fica em destaque e os outros apagados, trechos no andar de cima e escadas/rampas aparecem como faixas 3D, e a rota vai no link (`#rota=...`) para compartilhar.

Rotas a pé (`frontend/src/campus/rotas.ts`, num Web Worker): grade de 50 cm sobre o lote inteiro com o chão modelado. Calçada e caminho custam menos, brita e estacionamento um pouco mais, rua mais ainda (a rota usa a calçada e atravessa quando compensa), grama, barro e mata mais caro; canteiro, quadra e prédio sem planta bloqueiam. As instruções dizem quando atravessar a rua ou o estacionamento, seguir pela calçada, entrar e sair dos prédios, e quantos degraus tem a escada. No modo acessível só rampa e elevador.

**Abertura e desempenho.** A logo aparece na hora (só CSS) e some quando o mapa desenhou; a câmera desce até a vista 3D centrada nos prédios. Os arquivos carregam em paralelo, as camadas internas de cada prédio só são montadas quando ele abre pela primeira vez, as fontes grandes (chão, exteriores) são recortadas só até o zoom 16 e o motor de rotas roda num Web Worker (`rotas_worker.js`), aquecido em segundo plano. No celular o mapa usa no máximo 1,5x de resolução e sem antialias.

**Controles.** Coluna à direita: zoom, bússola, 3D/2D, interior dos prédios ao aproximar (desligável: mais leve), modo escuro (`tema.js`, segue o aparelho) e onde estou. Cada prédio tem uma badge com o ícone do tipo (`predios_icones.js`) que leva até ele. Créditos do mapa num "i".

**Milton** (`chat.tsx`, `milton.ts`): o assistente é o Milton, avatar animado do [open-bot-avatar](https://github.com/DominikScholz/open-bot-avatar) (MIT, vendorizado em `frontend/src/vendor/open-bot-avatar`): olha para o cursor, "pensa" enquanto espera e fica feliz com a resposta. A conversa segue o estilo do Waze (balões, sugestões em pílulas). Pergunta escrita ou falada na busca ("quanto custa o RU?") vai para o Milton.

**Tempo simulado.** No painel do tempo dá para escolher outra hora e outro tempo (para mostrar como o campus reage) e desligar a reação do mapa ao tempo ("O mapa reage ao tempo e à hora").

**Origem antes da rota:** ao perguntar pelo banheiro mais próximo, o Milton primeiro mostra “De onde você vai sair?”, com o botão **Usar minha localização** e a seleção manual de prédio/andar/ambiente. O navegador só consulta o GPS depois do clique. Se a API do RAG estiver numa versão antiga, indisponível ou sem destinos estruturados, a coleta usa o inventário completo do mapa da UAC/UED, com fontes locais, para continuar a navegação. Uma resposta documental dizendo que a IA não tem sua posição não substitui esse fluxo.

**Milton + RAG + rotas.** Perguntas como “qual o banheiro mais perto?”, “quantos banheiros existem na UED?”, “como chego no Lab. de Hardware?” e “onde fica a I10?” enviam uma intenção estruturada em `contexto.navegacao` à API do Grupo 09. O inventário curado retorna todos os candidatos e suas fontes (não só o top-5 de chunks). Contagens são exatas para o inventário; a proximidade é comparada pelos percursos calculados no motor A* já existente, em vez de distância em linha reta. Ambientes ambíguos pedem escolha de destino. O chat, o botão GPS do mapa e o Como chegar compartilham a mesma leitura de localização: o cache dura até 30 segundos, e leituras antigas são renovadas mesmo com a pessoa parada. Precisão acima de 35 m gera um aviso, sem rejeitar o ponto aceito pelo mapa. Dentro de prédios é necessário confirmar um ambiente/andar. Sem GPS ou fora do campus, há seleção manual. Coordenadas pessoais permanecem no aparelho, sem envio ao RAG/Gemini e sem gravação no histórico do chat. O resultado mostra distância e tempo aproximados e desenha a rota no mapa. Erros de caminho não são tratados como prova de maior distância; a resposta informa quando a comparação ficou incompleta.

Arquivos dessa integração: `backend/navegacao.py` reconhece a intenção; `backend/consultas_rag.py` valida os destinos citados; `frontend/src/campus/navegacao_chat.ts` coordena origem, escolhas e rotas; `campus.ts` fornece o motor/GPS; `chat.tsx` mostra o resultado. Atualize primeiro o FCTE-Campus e depois esta coleta, usando os mesmos `G09_API_URL` e `G09_API_TOKEN`. Não precisa de serviço de rotas pago ou SQL novo. A cobertura inicial do inventário do RAG é UAC/UED; mapas estimados e disponibilidade real de elevadores não equivalem a acessibilidade confirmada.

**Rotas:** a linha não atravessa parede (grade fina de 5 cm com as paredes de cada andar, conferida a cada trecho esticado), corre pelo meio do corredor, escolhe a escada/rampa/elevador de menor custo total e só entra no prédio pelos acessos reais: `entradas` em `config/plantas/ued.json`/`uac.json` (`python -m scripts.marcar_entradas`; a UED só abre nos acessos marcados, `entradas_somente`) e portas de fachada. As portas de todas as salas da UED e da UAC vêm do desenho de porta do PDF (arcos e folhas das camadas AR-POR/AR-ESQ: `python -m scripts.portas_do_pdf`) e aparecem em 3D. Teste de força bruta: `node tests/rotas_forca_bruta.mjs --n 400` (e `tests/test_rotas_forca_bruta.py`).

**Interiores sem PDF** (`scripts/planta_manual.py`): RU, LDTEA, quadra, empresas juniores, laboratórios anexos, garagem, subestação, grupo gerador e as praças dos containers, a partir de `config/plantas/<id>.json` (pesquisa em fotos e notícias; o que é estimado está na própria config). `python -m scripts.ligar_plantas` gera todas, liga cada uma ao contorno do campus e registra em `predios.json`.

**Viaduto da DF-480** (`python -m scripts.modelos_viaduto`): alças sobre a rodovia ao lado do campus, com tabuleiro em três vãos, pilares-parede nos canteiros, encontros inclinados e rampas em aterro, pelo OSM e pela foto do Street View (`config/viaduto.json`).

**Postes:** `python -m scripts.postes_extra` completa os postes das vias com os dos estacionamentos (nas ilhas das árvores) e dos caminhos do campus; todos acendem à noite.

**Acesso sem login.** Nenhuma tela ou API exige conta, senha, cookie de sessão ou cabeçalho Basic. Links antigos para `/entrar` redirecionam para `/coleta`. A galeria mostra fotos, descrição, etiquetas e situação de revisão; coletas pendentes continuam identificadas como pendentes, sem aprovação ou inclusão automática no RAG. Limites de requisições, validação de dados, censura das fotos e verificação de origem das requisições continuam ativos.

- Dados do campus: `python -m scripts.campus_osm --saida frontend/public/assets/data/campus.geojson` (© colaboradores do OpenStreetMap, ODbL).
- Satélite: servido e guardado pelo backend em `/tiles/sat/{z}/{x}/{y}.jpg`, só dentro de `SATELLITE_BBOX` (padrão: Esri World Imagery, com atribuição no mapa).
- Perímetro: poligonal oficial do lote (CONPLAN 2023, 35,3 ha) em `config/campus_poligonal.json`, usada pelo `campus_osm`.
- Chão 3D: `python -m scripts.campus_chao --mosaicos 'http://127.0.0.1:8000/tiles/sat/{z}/{x}/{y}.jpg'` (com o app rodando) gera `frontend/public/assets/data/chao.geojson`. Vias e mobiliário vêm do OSM; estacionamentos e caminhos digitalizados em `config/campus_estacionamentos.json` e `config/campus_caminhos.json`, com fileiras e carros posicionados pelos carros da foto (zoom 19); gramados, barro e árvores lidos da foto.
- Relevo: `python -m scripts.relevo --dem Copernicus_DSM_COG_10_S16_00_W049_00_DEM.tif` gera `frontend/public/assets/data/relevo/` (blocos terrarium do terreno 3D) a partir do Copernicus DEM GLO-30, sem prédios, viaduto e copas e com patamar plano sob cada prédio (`pip install tifffile imagecodecs scipy`). Detalhes vistos nos vídeos (mesas, totens, placas, bancos) ficam em `config/campus_detalhes.json`.
- Exterior dos prédios: `python -m scripts.modelos_exterior` gera `frontend/public/assets/data/exteriores.geojson` a partir da seção `exterior` de `config/plantas/*.json` (UED, UAC) e de `config/exteriores/*.json` (RU, LDTEA). Prédios pequenos (contêineres, galpões, oficinas, garagem) vêm de `config/exteriores/anexos.json`, montados por `scripts/modelos_anexos.py` sobre o contorno do OSM. Fontes das fachadas: fotos do ArchDaily (UED), FCTE, UnB Imagens e Secom UnB.
- Acabamentos dos mapas internos (escadas por lances, rampas com patamares e guarda-corpo, jardins rebaixados, paisagismo): `python -m scripts.aplicar_modelos config/plantas/ued.json frontend/public/assets/data/ued.geojson`, sem reler o PDF.
- Planta encaixada no prédio do OSM: `python -m scripts.encaixar_plantas config/plantas/ued.json --predio ued --mapa frontend/public/assets/data/ued.geojson --campus frontend/public/assets/data/campus.geojson` e depois gere o mapa interno de novo. Os códigos das salas são mantidos.
