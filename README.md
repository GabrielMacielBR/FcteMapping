# Coleta FCTE — fotos e mapeamento

Protótipo de pesquisa com interface mobile por etapas, GPS, mapa, análise Gemini/mock e registros em SQLite local ou Supabase. Não usa planta oficial nem inventa dados reais da UnB.

O app funciona **offline**: instalado no celular, ele abre sem rede, guarda cada coleta numa fila local e envia tudo quando houver internet. Ao chegar no servidor, a foto passa por **censura automática de rostos** antes de ser salva ou analisada. Quem coleta não precisa marcar nada.

## Executar localmente

Requer Python 3.11+. No PowerShell, na raiz do projeto:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.lock.txt
Copy-Item .env.example .env
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000 --no-access-log
```

Não sobrescreva seu `.env` existente. As dependências já estão instaladas nesta máquina. Abra http://127.0.0.1:8000. Documentação da API em `/docs`.

## Offline: fila no celular

O app é instalável (PWA). Na primeira visita com internet ele guarda a interface, o Leaflet e os ícones; depois disso abre sem rede.

**Toda coleta vai primeiro para a fila local**, mesmo com internet. A foto fica no IndexedDB do aparelho e sobrevive a fechar o app. A aba **Fila** mostra o que está aguardando, o que falhou e por quê, com reenvio e descarte item a item.

O envio é uma coleta por requisição, na ordem. Cada uma leva um `client_id` gerado no celular: reenviar a mesma coleta devolve o registro já salvo em vez de duplicar, tanto no SQLite quanto no Supabase. Falha de rede e erro 5xx voltam para a fila com espera crescente (15 s a 10 min); erro 4xx marca a coleta como recusada e espera correção manual. Assim que o servidor confirma, a foto é apagada do celular.

O envio em segundo plano apenas acorda abas abertas: **com o app fechado, nada é enviado**. Abrir o app, voltar para ele ou reconectar dispara o envio.

No mapa, **Baixar este pedaço do mapa** guarda os mosaicos da área visível (zoom atual e o seguinte) para uso offline, limitado por `OFFLINE_TILE_BUDGET` (padrão 400) e com pausa entre pedidos, porque a [política do OSM](https://operations.osmfoundation.org/policies/tiles/) desencoraja download em massa. Para áreas grandes, sirva mosaicos próprios em `MAP_TILE_URL`.

Sem internet, a consulta ao catálogo de prédios é adiada e o nome é informado por quem coleta. A análise com Gemini também exige rede: marque **analisar ao enviar** e o servidor faz a análise no momento em que a coleta chega. Se a análise falhar, a coleta ainda é salva e o erro fica registrado em `analysis_error`.

## Censura de rostos

A foto é reprocessada no servidor em toda entrada (`/api/records` e `/api/analyze`): só os pixels são reencodados, EXIF e GPS nunca passam, e os rostos encontrados são pixelizados, borrados e marcados com um retângulo branco. A operação é irreversível e acontece **antes** de salvar e **antes** de qualquer envio ao Gemini.

O detector é o YuNet (`config/models/face_detection_yunet_2023mar.onnx`, MIT; veja `config/models/NOTICE.md`), rodando pelo OpenCV em duas escalas para pegar rostos próximos e ao fundo. Sem o arquivo do modelo, cai para as cascatas Haar do OpenCV, que erram muito mais. Sem o OpenCV instalado, não há censura: `/health` informa o estado em `faces` e a interface repete o aviso.

`FACE_BLUR` controla o comportamento: `auto` censura quando o detector existe, `required` recusa o envio quando ele não existe, `off` desliga. Cada registro guarda quantos rostos foram borrados e com qual detector, em `privacy`.

**Nenhum detector acerta sempre.** Rosto de perfil, de longe, parcialmente coberto ou em foto escura escapa. Continue evitando fotografar pessoas: a censura automática reduz o risco, não o elimina. A cópia sem censura continua na galeria do celular, fora do alcance do app.

## Coletar

**Modo rápido** (interruptor no topo) reduz a coleta a uma tela: tirou a foto, o GPS já vem do rastreamento contínuo, categoria e andar são toques em chips, o nome é montado sozinho a partir de prédio, andar e categoria. **Salvar e tirar a próxima** guarda na fila e já abre a câmera, mantendo prédio, andar e categoria. Dá para passar ao formulário completo a qualquer momento.

No fluxo completo, categoria, andar e etiquetas também são chips, prédio e nome têm autocompletar com o que já foi usado (baixado de `/api/suggestions` e `/api/buildings` e guardado para uso offline), e **Guardar prédio, andar e categoria** repete o contexto na coleta seguinte.

O cadastro é um fluxo de quatro telas, com avanço/volta e ações fixas na parte inferior. Os dados ficam preservados ao voltar etapas ou alternar para a lista na mesma aba.

1. **Foto:** tire uma foto ou escolha JPEG/PNG/WebP da galeria. A prévia substitui o seletor; use **Trocar foto** para substituir. A origem é registrada automaticamente pelo botão usado, sem dropdown.
2. **Local:** toque em **Usar minha localização**, marque no mapa ou informe coordenadas manualmente. Confira precisão e horário. **Confirmar localização** exige um ponto válido e consulta apenas o catálogo local de prédios, sem chamada de IA. Sem sugestão, o preenchimento é manual. GPS original e ponto corrigido ficam separados.
3. **Análise:** clique em **Analisar com Gemini** para analisar a foto, sem checkbox adicional, ou avance por **Preencher sem IA** para preencher a descrição manualmente sem consumir Gemini. Uma nova análise da foto substitui categoria/descrição preenchidas pela análise anterior.
4. **Revisão:** confira o prédio sugerido ou informe-o manualmente. Andar é um conjunto de chips com subsolo, térreo, 1º ao 10º andar e Outro, sem inferência pelo GPS ou mapa. Preencha nome, categoria, descrição e observações. Marque a revisão humana se concluída e toque em **Salvar coleta**. **Registrar outro espaço** mantém o andar, limpa o prédio e consulta novamente para o novo ponto.

**Fila** mostra o que ainda não saiu do celular. **Coletas salvas** abre uma seção separada com mapa, lista, exportação GeoJSON e exclusão, e exige internet. Registros antigos sem coordenadas continuam consultáveis; não é permitido criar novos registros sem ponto.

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

## Celular 

No celular, `http://IP-DO-PC:8000` normalmente não permite GPS. Use HTTPS com certificado válido. No próprio computador, localhost permite testar geolocalização, cuja precisão pode ser baixa. Há mensagens para permissão negada, indisponibilidade e timeout.

GPS representa a posição aproximada do dispositivo; não garante o ponto do objeto nem identifica sala ou andar. Acima de 30 m há aviso, sem garantia abaixo desse valor. Fotos de galeria não disparam GPS automaticamente e exigem confirmação do local. Esta versão não extrai localização EXIF. Se o mapa falhar, use GPS ou coordenadas manuais: a localização continua obrigatória.

Mapa genérico com Leaflet 1.9.4 e OpenStreetMap. Configure `MAP_TILE_URL` e `MAP_ATTRIBUTION`. Atribuição visível; sem download em massa ou mapas offline. Mosaicos públicos têm limites e disponibilidade de melhor esforço: [política OSM](https://operations.osmfoundation.org/policies/tiles/). CDN e provedor de mapas recebem acessos do navegador. O app não captura nem envia o mapa ao Gemini.

## Nome do prédio: catálogo local

`config/buildings.geojson` é um catálogo de polígonos e nomes revisados pela equipe. Ele começa vazio para não inventar dados reais da UnB. Para cada edifício, adicione uma Feature GeoJSON com geometria `Polygon` em `[longitude, latitude]` e propriedades `id`, `name` e opcionalmente `source`. Use limites reais revisados, anéis fechados e reinicie o backend após alterar o arquivo. `BUILDING_CATALOG_PATH` pode apontar para outro arquivo.

O backend sugere um prédio do catálogo apenas se o ponto estiver inequivocamente dentro da área cadastrada e afastado dos limites considerando a precisão GPS. Quando a precisão é desconhecida, usa margem conservadora de 25 m. Isso continua sendo sugestão e não confirma sala, andar ou identificação oficial.

Se não houver sugestão no catálogo, informe o prédio manualmente. A identificação do prédio não consome Gemini. O andar sempre é informado pela pessoa. O backend não consulta Nominatim ou outro serviço externo de geocodificação. A captura e leitura de mapa por LLM foram removidas; o Gemini só é chamado no botão explícito de análise da foto.

## Estrutura

- `backend/main.py`: rotas, autenticação e proteção de origem.
- `backend/config.py`: ambiente e validação do deploy.
- `backend/images.py`: validação e processamento da foto.
- `backend/providers.py`, `schemas.py`: Gemini/mock e validação da resposta.
- `backend/records.py`: GPS, revisão, SQLite e GeoJSON.
- `backend/cloud_store.py`: adaptador Supabase (metadados e fotos privadas).
- `backend/buildings.py`: identificação por catálogo local.
- `backend/faces.py`: detecção de rostos (YuNet ou Haar), sem chamada de rede.
- `config/models/`: modelo YuNet e sua licença.
- `backend/web.py`: entrega do frontend na mesma origem da API.
- `config/buildings.geojson`: catálogo revisado dos prédios, inicialmente vazio.
- `supabase/setup.sql`: estrutura inicial e permissões.
- `scripts/export_dataset.py`: exportação ZIP com registros, fotos e hashes.
- `frontend/index.html`: telas da coleta, da fila e do modo rápido.
- `frontend/assets/css/style.css`: estilos mobile.
- `frontend/assets/js/app.js`: navegação e integração com a API.
- `frontend/assets/js/db.js`: fila e preferências no IndexedDB.
- `frontend/assets/js/sync.js`: envio da fila, repetição e idempotência.
- `frontend/sw.js`, `frontend/manifest.webmanifest`: app instalável e cache offline.
- `frontend/assets/vendor/leaflet/`: Leaflet 1.9.4 local, para o mapa abrir sem rede.
- `Dockerfile`, `compose.yaml`, `deploy/Caddyfile`: deploy preparado.
- `render.yaml`, `.python-version`: deploy gerenciado no Render, sem servidor próprio.

Frontend e backend têm diretórios separados. O FastAPI entrega o HTML e `/assets` na mesma origem, mantendo um único serviço no Render e a mesma autenticação. O Dockerfile copia `backend`, `frontend` e `config`. Inclua as três pastas no GitHub; dados privados continuam fora do repositório.

`requirements.lock.txt` fixa as dependências, incluindo `opencv-python-headless` e `numpy`, usados só pela censura de rostos. A pasta de testes foi removida a pedido do usuário: fila, idempotência e censura não têm proteção automática contra regressão. Câmera e GPS precisam ser conferidos no navegador/celular. O navegador de controle não está disponível neste ambiente; não foi feita chamada real ao Gemini nesta alteração.

## Limitações e evolução

A censura automática não foi medida com fotos reais do campus: sabe-se que o detector carrega e que o borrão altera os pixels certos, não quantos rostos ele encontra num corredor cheio. Placas de veículo, crachás e telas com dados pessoais **não** são censurados. Não há tela para revisar e corrigir a censura depois do envio.

Com o app fechado a fila não é enviada. A fila ocupa espaço no celular sem avisar quando a cota do navegador acabar, e não pode ser exportada: limpar os dados do site perde o que ainda não foi enviado. Câmera, GPS, instalação do app e mapa offline precisam ser conferidos em aparelho real; não foi possível testar aqui.

Uma coleta carrega uma foto só. Não há leitura de QR, ditado de voz, uso de coordenada EXIF nem formulário configurável pela equipe. Listagem sem paginação, busca ou filtro, adequada a pequenos levantamentos.

Edição posterior, histórico de revisão, revisão por outra pessoa, exportação CSV/XLSX e usuários individuais ficam pendentes. Não há limite de taxa nos endpoints nem política de retenção das fotos. `deploy/Caddyfile`, citado no `compose.yaml`, não está no repositório. `/api/records` permite consultar o conjunto em JSON. Para crescer: PostgreSQL/PostGIS, armazenamento de objetos, autenticação individual e histórico. `VisionProvider` permite adicionar OpenAI; esse adaptador ainda não foi implementado. RAG, transporte, matrícula e sistema multiagentes ficam para fases futuras.
