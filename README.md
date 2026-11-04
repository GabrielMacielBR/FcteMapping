# Coleta FCTE — fotos e mapeamento

Protótipo de pesquisa com interface mobile por etapas, GPS, mapa, análise Gemini/mock e registros em SQLite local ou Supabase. Não usa planta oficial nem inventa dados reais da UnB.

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

O cadastro é um fluxo de quatro telas, com avanço/volta e ações fixas na parte inferior. Os dados ficam preservados ao voltar etapas ou alternar para a lista na mesma aba.

1. **Foto:** tire uma foto ou escolha JPEG/PNG/WebP da galeria. A prévia substitui o seletor; use **Trocar foto** para substituir. A origem é registrada automaticamente pelo botão usado, sem dropdown.
2. **Local:** toque em **Usar minha localização**, marque no mapa ou informe coordenadas manualmente. Confira precisão e horário. **Confirmar localização** exige um ponto válido e consulta apenas o catálogo local de prédios, sem chamada de IA. Sem sugestão, o preenchimento é manual. GPS original e ponto corrigido ficam separados.
3. **Análise:** clique em **Analisar com Gemini** para analisar a foto, sem checkbox adicional, ou avance por **Preencher sem IA** para preencher a descrição manualmente sem consumir Gemini. Uma nova análise da foto substitui categoria/descrição preenchidas pela análise anterior.
4. **Revisão:** confira o prédio sugerido ou informe-o manualmente. Andar é uma lista com subsolo, térreo, 1º ao 10º andar e Outro, sem inferência pelo GPS ou mapa. Preencha nome, categoria, descrição e observações. Marque a revisão humana se concluída e toque em **Salvar coleta**. **Registrar outro espaço** mantém o andar, limpa o prédio e consulta novamente para o novo ponto.

**Coletas salvas** abre uma seção separada com mapa, lista, exportação GeoJSON e exclusão. Registros antigos sem coordenadas continuam consultáveis; não é permitido criar novos registros sem ponto.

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
- `backend/web.py`: entrega do frontend na mesma origem da API.
- `config/buildings.geojson`: catálogo revisado dos prédios, inicialmente vazio.
- `supabase/setup.sql`: estrutura inicial e permissões.
- `scripts/export_dataset.py`: exportação ZIP com registros, fotos e hashes.
- `frontend/index.html`: telas da coleta.
- `frontend/assets/css/style.css`: estilos mobile.
- `frontend/assets/js/app.js`: navegação e integração com a API.
- `Dockerfile`, `compose.yaml`, `deploy/Caddyfile`: deploy preparado.
- `render.yaml`, `.python-version`: deploy gerenciado no Render, sem servidor próprio.

Frontend e backend têm diretórios separados. O FastAPI entrega o HTML e `/assets` na mesma origem, mantendo um único serviço no Render e a mesma autenticação. O Dockerfile copia `backend`, `frontend` e `config`. Inclua as três pastas no GitHub; dados privados continuam fora do repositório.

`requirements.lock.txt` fixa as dependências. A pasta de testes foi removida a pedido do usuário. Câmera e GPS precisam ser conferidos no navegador/celular. O navegador de controle não está disponível neste ambiente; não foi feita chamada real ao Gemini nesta alteração.

## Limitações e evolução

Não há fila offline nem sincronização. O formulário é preservado na aba em caso de falha, mas fechar/recarregar pode perder dados não salvos. Se um salvamento ficar sem resposta, confira a lista antes de repetir: não há deduplicação automática entre tentativas. Listagem sem paginação, adequada a pequenos levantamentos.

Edição posterior, histórico de revisão, filtros, exportação JSON dedicada e usuários individuais ficam pendentes. `/api/records` permite consultar o conjunto em JSON. Para crescer: PostgreSQL/PostGIS, armazenamento de objetos, autenticação individual e histórico. `VisionProvider` permite adicionar OpenAI; esse adaptador ainda não foi implementado. RAG, transporte, matrícula e sistema multiagentes ficam para fases futuras.
