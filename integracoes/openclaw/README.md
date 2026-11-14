# Campus FCTE no OpenClaw

O [OpenClaw](https://docs.openclaw.ai) é um agente que roda no seu computador, com interface web própria (Control UI) e opção de responder pelo Telegram, WhatsApp e outros canais. A skill `campus-fcte` ensina o agente a chamar o orquestrador do campus (`/api/chat`), que divide cada pergunta entre o **mapa da FCTE (Grupo 09)** e o **RUmo (Grupo 04)** e devolve as respostas com as fontes.

O mesmo orquestrador alimenta o chat da tela inicial do app (`/`). O OpenClaw é uma segunda porta de entrada.

```
Pessoa ──► OpenClaw (Control UI / Telegram)   ou   Chat do app (/)
                     │ skill campus-fcte (curl)        │
                     └───────────► FcteMapping /api/chat ◄┘
                                     ├─► mapas internos (Grupo 09)
                                     └─► RUmo POST /perguntar (Grupo 04)
```

## 1. Chave gratuita do OpenRouter

1. Crie a conta e a chave em https://openrouter.ai/keys.
2. Escolha um modelo gratuito (o nome termina em `:free`) em https://openrouter.ai/models?max_price=0. A lista muda com frequência. Prefira um modelo bom em português e com contexto de 32k ou mais.
3. Modelos `:free` têm limite diário de requisições e podem ficar lentos em horário de pico. Confira os limites atuais na página de preços do OpenRouter.

A mesma chave serve para os três lugares abaixo (OpenClaw, chat do app e RUmo). Guarde-a só em `.env` e na configuração local do OpenClaw. Nunca no Git nem no frontend.

## 2. Subir os dois serviços

**RUmo (Grupo 04)**, no repositório `residencia-grupo-4`:

```bash
python -m venv .venv && .venv/bin/pip install -r requirements-api.txt
cd rag
RUMO_LLM_BACKEND=openai \
RUMO_OPENAI_URL=https://openrouter.ai/api/v1 \
RUMO_OPENAI_MODEL='<modelo>:free' \
RUMO_OPENAI_KEY='<chave>' \
../.venv/bin/uvicorn rumo_rag.api:app --port 8001
```

Sem o índice vetorial (`python -m rumo_rag ingerir`, que precisa de torch), a API usa só a busca BM25. Ela continua achando cardápio por data e códigos de disciplina, mas erra mais em perguntas vagas.

**FcteMapping (Grupo 09)**: no `.env`:

```dotenv
CHAT_LLM_KEY=<chave>
CHAT_LLM_MODEL=<modelo>:free
RUMO_API_URL=http://127.0.0.1:8001
```

```bash
.venv/bin/python -m uvicorn backend.main:app --port 8000
```

Abra http://127.0.0.1:8000: o chat já é a tela inicial.

## 3. Instalar o OpenClaw

Precisa do Node 24.16+ (o instalador cuida disso):

```bash
curl -fsSL https://openclaw.ai/install.sh | bash
# ou: npm install -g openclaw@latest --allow-scripts=openclaw && openclaw onboard --install-daemon
```

No onboarding, escolha o OpenRouter como provedor:

```bash
openclaw onboard --auth-choice openrouter-api-key
openclaw models set 'openrouter/<provedor>/<modelo>:free'
```

O mesmo pode ser feito direto em `~/.openclaw/openclaw.json`:

```json5
{
  env: { vars: { OPENROUTER_API_KEY: "<chave>" } },
  agents: { defaults: { model: { primary: "openrouter/<provedor>/<modelo>:free" } } },
  skills: {
    entries: {
      "campus-fcte": {
        enabled: true,
        env: {
          CAMPUS_FCTE_URL: "http://127.0.0.1:8000",
          // só se o servidor exigir senha (APP_PASSWORD/APP_USERS):
          // CAMPUS_FCTE_AUTH: "equipe:<senha>"
        }
      }
    }
  }
}
```

## 4. Instalar a skill

Copie a pasta da skill para o workspace do agente:

```bash
mkdir -p ~/.openclaw/workspace/skills
cp -r integracoes/openclaw/skills/campus-fcte ~/.openclaw/workspace/skills/
openclaw gateway restart   # as skills são lidas ao iniciar a sessão
```

Abra a interface com `openclaw dashboard` (padrão: http://127.0.0.1:18789/) e pergunte, por exemplo: *"Onde fica o Lab. de Hardware e o que tem no almoço do RU hoje?"*

A skill usa a ferramenta `exec` (curl). Ela vem liberada por padrão. Se você restringiu ferramentas com `tools.allow`/`tools.deny`, libere `exec`.

## Conferir sem o OpenClaw

```bash
curl -s -X POST http://127.0.0.1:8000/api/chat -H 'Content-Type: application/json' \
  -d '{"mensagem": "Onde fica o Lab. de Hardware e quanto custa o almoço no RU?"}' | python -m json.tool
curl -s http://127.0.0.1:8000/api/chat/estado     # LLM e RUmo ligados?
curl -s http://127.0.0.1:8001/saude               # RUmo: modo de busca e backend
```
