---
name: campus-fcte
description: Responde perguntas sobre o campus FCTE/UnB (Gama) — onde fica sala, laboratório, banheiro ou prédio (mapa do Grupo 09) e Restaurante Universitário, cardápio, preços e disciplinas/pré-requisitos (RUmo, Grupo 04) — sempre com as fontes oficiais.
metadata:
  {
    "openclaw":
      {
        "emoji": "🗺️",
        "requires": { "bins": ["curl"], "env": ["CAMPUS_FCTE_URL"] },
        "primaryEnv": "CAMPUS_FCTE_URL",
      },
  }
---

# Campus FCTE

Use esta skill sempre que a pessoa perguntar sobre o campus FCTE/UnB Gama:

- **localização**: "onde fica a sala X", "tem banheiro no térreo da UED?", "em que andar fica o Lab. de Hardware?";
- **Restaurante Universitário**: preço da refeição, cardápio do dia, horários, gratuidade, Bolsa Alimentação;
- **disciplinas**: pré-requisitos, fluxo do curso, matrícula, calendário acadêmico.

Não responda essas perguntas de memória. A resposta tem de vir do serviço abaixo, que só usa os mapas internos e documentos oficiais da UnB.

## Como perguntar

Mande a pergunta da pessoa, com as palavras dela, para o orquestrador do campus:

```bash
curl -sS --max-time 120 -X POST "$CAMPUS_FCTE_URL/api/chat" \
  ${CAMPUS_FCTE_AUTH:+-u "$CAMPUS_FCTE_AUTH"} \
  -H 'Content-Type: application/json' \
  -d "$(jq -n --arg m "PERGUNTA AQUI" '{mensagem: $m}')"
```

Sem `jq`, monte o JSON à mão, escapando aspas e quebras de linha: `{"mensagem": "Onde fica o Lab. de Hardware?"}`.

Para continuar uma conversa ("e no andar de cima?"), mande também o histórico recente (até 20 itens):

```json
{"mensagem": "e no andar de cima?",
 "historico": [{"papel": "usuario", "texto": "Onde tem banheiro no térreo da UED?"},
               {"papel": "assistente", "texto": "<resposta anterior>"}]}
```

## Como ler a resposta

```json
{"partes": [
  {"grupo": "grupo09", "rotulo": "Mapa da FCTE", "resposta": "**Lab. de Hardware** fica na UED, Térreo (código T-004). [1]",
   "encontrou_base": true, "indisponivel": false,
   "fontes": [{"n": 1, "titulo": "Mapa interno · UED · Lab. de Hardware", "url": "/planta?predio=ued#T-004"}],
   "acoes": [{"rotulo": "Ver Lab. de Hardware no mapa", "url": "/planta?predio=ued#T-004"}],
   "alertas": []},
  {"grupo": "grupo04", "rotulo": "RUmo · RU e disciplinas", "resposta": "... [1]", "fontes": [...]}
]}
```

Regras ao responder para a pessoa:

1. **Uma seção por parte**, com o rótulo (`Mapa da FCTE` ou `RUmo · RU e disciplinas`). Não misture as duas respostas num texto só.
2. Mantenha as citações `[n]` e liste as fontes de cada parte no fim dela. URLs que começam com `/` são do próprio app: prefixe com `$CAMPUS_FCTE_URL` (ex.: `$CAMPUS_FCTE_URL/planta?predio=ued#T-004`, que abre a sala no mapa 3D).
3. Se `encontrou_base` for `false`, diga que não encontrou nas fontes. **Não complete com conhecimento próprio.**
4. Se `indisponivel` for `true`, avise que aquele sistema está fora do ar e entregue a outra parte normalmente.
5. Se `alertas` não estiver vazio, avise a pessoa para conferir esses valores na fonte.
6. Erro 401: faltou `CAMPUS_FCTE_AUTH` (`usuario:senha`). Erro 429: espere o tempo em `Retry-After` e tente uma vez de novo.

## Atalho só para localização

Se a pergunta for só sobre lugar, dá para chamar direto o contrato do Grupo 09:

```bash
curl -sS -X POST "$CAMPUS_FCTE_URL/perguntar" ${CAMPUS_FCTE_AUTH:+-u "$CAMPUS_FCTE_AUTH"} \
  -H 'Content-Type: application/json' -d '{"pergunta": "Onde fica o almoxarifado?"}'
```

Resposta: `{"grupo": "grupo09", "resposta": "...", "encontrou_base": true, "fontes": [...]}`.
