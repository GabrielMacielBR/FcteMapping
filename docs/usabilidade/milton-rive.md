# Milton em Rive: o que o arquivo precisa ter

O app já está pronto para trocar o Milton 3D por um Milton 2.5D feito no [Rive](https://rive.app). Basta salvar o arquivo exportado em:

```
frontend/public/assets/milton/milton.riv
```

O código não muda. Sem esse arquivo, o app continua com o Milton 3D (e, sem WebGL, com o desenho 2D). O runtime do Rive só é baixado quando o arquivo existe.

## Personagem

- **Quem é:** o Milton, capivara-guia do campus. Fofo, macio, de pelúcia: cabeça larga e quadradinha com cantos suaves, focinho que continua a cabeça, olhos grandes e brilhantes, orelhas redondas no alto e bochechas rosadas.
- **Paleta:** marrons do Figma "Milton · Design System": pelo `#C48D5A`, focinho `#A2734E`, patas `#4F3426`, bochecha `#E0918A`.
- **Estilo:** 2.5D. Partes desenhadas (ou renderizadas em 3D e exportadas em PNG, como no [Spaceman](https://rive.app/community/1833-3656-spaceman)) e montadas com ossos e malhas, para girar a cabeça e respirar com volume.

## Artboards

| Nome | Onde aparece | Tamanho na tela |
|---|---|---|
| `Milton` | corpo inteiro: carregamento, "Valeu!", comemorações | 100–200 px |
| `Milton cabeça` (opcional) | barra de abas, cartões, caras da avaliação | 28–64 px |

Sem `Milton cabeça`, o app usa `Milton` nos dois casos.

## State machine `Milton`

| Entrada | Tipo | O que faz |
|---|---|---|
| `humor` | número | 0 neutro · 1 feliz · 2 pensando · 3 apontando · 4 erro · 5 ouvindo (fone) · 6 dormindo |
| `olharX`, `olharY` | número (−100 a 100) | olhos e cabeça seguem o dedo |
| `andando` | booleano | ciclo de andar (rota, carregamento) |
| `pular` | gatilho | pulinho (troca de aba) |
| `acenar` | gatilho | tchauzinho (abrir a aba do Milton) |
| `apontar` | gatilho | aponta para a folha que abriu |
| `comemorar` | gatilho | comemoração (chegou ao destino, avaliou) |
| `virar` | gatilho | vira para o lado e volta |
| `sim`, `nao` | gatilho | balança a cabeça |

O estado parado deve respirar, piscar e mexer as orelhas sozinho.

Entradas que o arquivo não tiver são ignoradas, então dá para começar só com `humor` e `olharX`/`olharY`.

## Como o app usa (para conferir)

- `frontend/src/milton3d/rive.ts`: carrega o arquivo uma vez, monta um canvas por Milton, pausa os que saem da tela e liga humor, gestos e olhar às entradas.
- **Mesmos eventos do Milton 3D:** `milton-humor` (chat, folhas, avaliação) e `milton-gesto` (abas, chegada).
- **Segurança:** o servidor libera WebAssembly no CSP (`script-src 'self' 'wasm-unsafe-eval'`) e o `.wasm` sai do próprio app, sem CDN.
