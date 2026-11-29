# Usabilidade do app: o Figma, o que foi feito e o que falta

Rascunho de 28/11/2026, antes da entrevista. Fontes:

- **App:** navegado no Chrome em janela de celular (500×715), `npm run dev`, modo protótipo ligado. São 41 prints em [`prints/app/`](prints/app/).
- **Figma:** arquivo "Milton · Design System", lido pelo MCP: páginas Telas, Fluxos, Ícones e Arquivo · decisões. Os prints das 12 seções estão em [`prints/figma/`](prints/figma/).

## Resumo: por que parece gambiarra

São três causas. Quase todas as queixas vêm delas.

**1. Há dois apps empilhados.**
- O mapa ainda é o app antigo (`src/campus/campus.ts`, 2.427 linhas), com folha própria (início, lista, detalhe, rota), gaveta de configurações e chat antigo.
- As telas do Figma foram feitas em React por cima (`src/app/telas/`) e conversam com o mapa por eventos.
- Resultado: a mesma coisa existe duas vezes.
  - A folha da sala existe no visual do Figma ([40](prints/app/40-orfa-sala-folha-figma.jpg)), mas o toque no mapa abre a antiga ([11](prints/app/11-sala-cantina-folha.jpg), [12](prints/app/12-sala-detalhes-vazio.jpg)).
  - O chat do Figma é limpo, mas o que abre é o antigo, com botões amarelos e `<select>` nativo ([26](prints/app/26-chat-visual-antigo.jpg)).

**2. O Figma é um conjunto de telas estáticas do caminho feliz, e o app copiou ao pé da letra.**
- Os textos do Figma viraram texto fixo: "Li a foto", "Pelo seu e-mail da UnB, parece Eng. de Software", "Você comentou de glúten… Já marquei", "Hoje, 27/11".
- No Figma eles ilustram um caso. No app aparecem mesmo quando você escolheu "Digitar disciplinas", não entrou com e-mail, não falou de glúten, ou quando hoje é dia 28.
- O Figma não desenha o que acontece em volta: tocar num prédio que não é sala, voltar, errar, ficar sem dado.

**3. Faltam as ligações entre as telas.**
- Telas inteiras do Figma estão prontas no código, mas nada leva até elas:
  - "Depois do almoço" ([37](prints/app/37-orfa-depois-do-almoco.jpg))
  - "Depois da aula" ([38](prints/app/38-orfa-depois-da-aula.jpg))
  - "Disciplina" ([39](prints/app/39-orfa-disciplina.jpg))
  - "Sala · folha aberta" ([40](prints/app/40-orfa-sala-folha-figma.jpg))
- Só abrem digitando o endereço (`?tela=avaliar/almoco`). Por isso a avaliação parece ausente: ela existe, mas não aparece.

## Tela a tela

### 03 · Mapa (o centro do app)

| Figma | App hoje | Diferença |
|---|---|---|
| **Mapa inicial:** mapa limpo, poucos pins, sem chips. A folha mostra a próxima aula. | 3D com dezenas de rótulos, chips de categoria, chip do tempo, bússola, 3D e GPS sempre visíveis ([06](prints/app/06-mapa-inicial.jpg)). | Muito mais ruído. Os chips e o tempo cobrem os rótulos. |
| **Destino (11:454):** tocar num lugar mostra nome, "3 min a pé · 220 m · térreo", dica do Milton, rota pontilhada já desenhada, **Me leva lá** e **Detalhes**. | Tocar num prédio abre o interior com 30+ rótulos de sala, e a folha continua em "Sua próxima aula" ([10](prints/app/10-interior-ued-rotulos.jpg), [36](prints/app/36-toque-uac-interior.jpg)). Pela lista, ainda aparece o cartão "Para você" por cima ([09](prints/app/09-toque-ued-lista-cartao-por-cima.jpg)). | **Não implementado para prédio.** É a sua queixa principal. |
| **Busca (52:2833):** filtros, resultados com "2 min a pé · nota 4,2 · acessível" em ordem de distância e "Perguntar ao Milton: …". | Os filtros existem. Os resultados são 24 linhas "Sanitário Feminino" repetidas, sem distância nem nota e sem a sugestão do Milton ([41](prints/app/41-busca-banheiro.jpg)). | Falta distância, nota, agrupamento e Milton. |
| **Rota em andamento:** seta da curva certa (↱), referência ("no bicicletário"), "Pode falar". | A seta é sempre "›", inclusive em "Vire à esquerda" e "Entre na UED" ([20](prints/app/20-navegacao-seta-errada.jpg)). "Ver tudo" corta o fim do trajeto ([19](prints/app/19-rota-ver-tudo-cortado.jpg)). | Ícone de manobra e enquadramento. |
| Não existe no Figma. | "Prédios com mapa por dentro", "Compartilhar onde estou" (ícone verde grande), lista com nomes repetidos e "1 ambientes" ([07](prints/app/07-folha-alta-compartilhar.jpg), [08](prints/app/08-lista-predios.jpg)). | Sobra do app antigo. |

### 12 · Sala, disciplina e sugestão

| Figma | App hoje |
|---|---|
| **Meia-tela ao tocar** (73:7742): "SALA DE AULA · UED", I-9, nota 4,3 (38), dica ligada à sua aula, 3 fotos + "+11", **Rota até aqui**, Avaliações / Avaliar / Tirar foto. | Folha antiga: rosto do Milton no lugar do ícone da sala, sem nota, sem fotos, sem dica. "Detalhes" vira "Menos", estica a folha até o topo com 60 % vazio e repete "Fotografar" ao lado de "Tirar foto" ([11](prints/app/11-sala-cantina-folha.jpg), [12](prints/app/12-sala-detalhes-vazio.jpg)). |
| **Folha aberta** (73:7863): abas Resumo/Fotos/Avaliações/Aulas, notas por aspecto, "Pergunte sobre esta sala". | Feita em React ([40](prints/app/40-orfa-sala-folha-figma.jpg)), mas **órfã**: o mapa não a abre. |
| **Disciplina com RAG** (73:8067): semana do plano, conteúdos, prazos, pergunta com fonte. | Feita ([39](prints/app/39-orfa-disciplina.jpg)), **órfã**, com dados de exemplo. |
| **Sugestão do Milton ao abrir** (73:8209). | Feita. Aparece também ao tocar um prédio na lista, por cima de tudo ([09](prints/app/09-toque-ued-lista-cartao-por-cima.jpg)). |

### 04–05 · RU

| Figma | App hoje |
|---|---|
| A entrevista acontece **na 1ª vez** em que a aba RU abre. É pulável e o Milton diz por que pergunta. | Fiel ao desenho ([22](prints/app/22-aba-ru-vira-entrevista.jpg)), mas os textos "Você pediu prato leve 3 vezes" e "Você comentou de glúten… Já marquei" aparecem sem nada marcado ([23](prints/app/23-ru-alergia-ja-marquei.jpg)). |
| **Seu RU hoje:** foto do prato montado, "Combina com você · sem glúten · 520 kcal", "Tirei o macarrão e dobrei a abobrinha", Abre / Fila / **A pé**. | Sem foto do prato (cardápio não publicado). "Fila: Curta" com o RU fechado. "Seg, 30" no café e "Sáb, 28" no almoço ([24](prints/app/24-seu-ru-hoje.jpg)). |
| Cardápio completo (52:2490). | Existe (`ru/cardapio`). |

### 06 · Eventos

O mais fiel ao Figma ([27](prints/app/27-eventos.jpg), [28](prints/app/28-evento-detalhe.jpg), [29](prints/app/29-cartaz-camera.jpg), [30](prints/app/30-li-o-cartaz.jpg)).

- **Capa do evento:** o desenho de faixas amarelas e brancas (o print que você mandou) **é o mesmo desenho do Figma**. Lá ele marca onde entra a foto do cartaz, mas no app virou a capa. O certo é usar a foto do cartaz publicado, ou um padrão por categoria quando não houver.
- **Foto de evento existe:** "Publicar cartaz" → câmera → "Li o cartaz!" → "Publicado!" com pin no mapa. Só que ela é um botão flutuante escondido na aba Eventos, o obturador abre o seletor de arquivos (a câmera desenhada é ilustração) e "Li o cartaz!" não tem voltar.
- **Interesses (1ª vez)** e **Publicado + pin no mapa** existem no código. Não passei por eles navegando.
- **Textos que se contradizem:** "Hackathon hoje 18h" e, na mesma tela, "Você foi no Hackathon ontem?".

### 07 e 11 · Avaliação em tudo

O que o Figma decidiu (página Fluxos, "Regras da avaliação"):

- O Milton **só pede quando sabe que você esteve lá** (grade + localização), logo depois do momento.
- Um toque com as **caras do Milton** (ruim, ok, bom); detalhes e foto são opcionais.
- **No máximo 1 pedido por dia**, sempre com "Pular". Depois de 3 pulos, para de pedir naquele lugar.
- Foto só do lugar, com o motivo ("atualiza o mapa").
- Disciplinas: anônima, no fim do semestre.
- Quem avalia vê o efeito em "Suas contribuições".

O que o app tem:

| Momento (Figma) | App |
|---|---|
| Depois do almoço (59:5719) | Tela pronta, **sem gatilho** ([37](prints/app/37-orfa-depois-do-almoco.jpg)). |
| Depois da aula + foto da sala (59:5900, 59:6107) | Tela pronta, **sem gatilho** ([38](prints/app/38-orfa-depois-da-aula.jpg)). |
| Depois do evento (59:6237) | Não encontrei a tela nem o gatilho. Só o link "Você foi no Hackathon ontem?". |
| Disciplina · resumo (59:6170) | Aba "Avaliações" dentro da Disciplina, que é órfã. |
| Resumo do local + Avaliar (07) | Funciona pela folha da sala, com **estrelas** ([13](prints/app/13-avaliacoes-local.jpg)–[15](prints/app/15-valeu.jpg)). No site real diz "avaliações ainda não ligadas", mas depois do envio mostra "+1 no resumo". |
| Entrar com Google (41:1777) | Existe em `conta.ts`; não testei. |
| Suas contribuições (59:6413) | Existe no Perfil, com números de exemplo ([33](prints/app/33-contribuicoes.jpg)). |

O Figma mistura **estrelas** (07, lugar) e **caras do Milton** (11, momento). Vale escolher uma só.

### 08 · Milton

| Figma | App |
|---|---|
| **Para você agora:** cartões com ação (Rota, Ver, Quero ir) e "Notei que você almoça às 12h…". | Fiel ([25](prints/app/25-milton-para-voce.jpg)). Ônibus "em 18 min… às 12:40" às 21h. |
| **Conversa** (42:2059): balões caramelo, resposta como cartão ("Montei a rota com 2 paradas"), fontes numa linha e barra de abas visível. | Chat antigo: cabeçalho próprio com ✕, cartão "Mapa da FCTE · Grupo 09", botões amarelos, `<select>`, "Fontes (8)" ([26](prints/app/26-chat-visual-antigo.jpg)). **É a maior quebra visual.** |
| **Ouvindo:** tela cheia. | Fiel ([21](prints/app/21-ouvindo.jpg)). Durante a rota, porém, troca a navegação por tela cheia. |

### 09 · Perfil e configurações

| Figma | App |
|---|---|
| Sobre você (4 itens) e Configurações (Avisos, Tema, Respostas por voz, O que o Milton sabe). | Igual, mais "Suas contribuições" e uma seção **Mapa** ("Coletar fotos e dados", "Mais ajustes do mapa") ([31](prints/app/31-perfil.jpg), [32](prints/app/32-perfil-mapa.jpg)). |
| Não existe. | "Mais ajustes" abre a **gaveta antiga** sobre o mapa ([34](prints/app/34-configuracoes-gaveta.jpg)): motor MapLibre/Three.js, simulador de hora e clima, liga/desliga de botões, Aparência (repete o Tema) e "Coletar" de novo. |
| Não existe. | `/coleta` é outro app, com tema claro e outra tipografia ([35](prints/app/35-coleta.jpg)). |

### 01–02 · Primeira abertura e grade

Fiéis ao Figma ([01](prints/app/01-boas-vindas.jpg)–[05](prints/app/05-grade-confere-li-a-foto.jpg)), mas com três problemas:

- O texto da 3ª tela não acompanha a escolha feita.
- "Editar" não faz nada.
- "Baixe o app" (58:3099) é só do protótipo.

### 10 · Estados

"Milton sem IA" está fiel ([25](prints/app/25-milton-para-voce.jpg)). "Sem internet" e "Notificações" existem no código; não testei.

## Barra de abas

- **Ela flutua no próprio Figma:** 12 px da borda, cantos de 24 px, com o Milton saltando para fora.
- **O problema é o conteúdo:** no Figma, as telas param antes da barra. No app, o conteúdo rola por baixo e em volta dela ("Quero / Não" do Milton e "conferido pelo Milton" do evento aparecem cortados).
- **O rótulo "Milton" em negrito** também está em todas as telas do Figma, mas lá parece aba ativa.
- **Propostas** (decidir na entrevista):
  - **(a)** Colar a barra embaixo, com fundo cheio até a borda e a área segura do celular.
  - **(b)** Manter flutuante, mas com o conteúdo terminando antes dela e um fundo sólido em volta.
- Em qualquer caso, o rótulo do Milton só fica em negrito quando a aba Milton está ativa.

## Ícones

O Figma tem **três famílias**:

1. **Badges:** pastilha redonda colorida, contorno marrom e borda creme (lugares, prédios, clima, Perfil).
2. **Ações:** a mesma ilustração, sem pastilha, base 24 px ([icones-acoes](prints/figma/icones-acoes.png)).
3. **Abas:** traço de 2 px, só a ativa ganha cor. Decisão "3 · Ícones da barra", que diz "padrão dos bons apps".

O app usa as três corretamente. O que incomoda vem das **ações ilustradas**:

- **Voltar e fechar:** um chevron com contorno marrom e borda creme dentro de um círculo vira um "‹" com sombra dupla. Em 20 px parece borrado ([28](prints/app/28-evento-detalhe.jpg), o seu print).
- **Minha localização:** uma mira com quatro hastes e círculo dentro de outro círculo.
- **Microfone:** pastilha dentro da pastilha.
- **Peso desigual na mesma folha:** o "Compartilhar" verde e a câmera laranja têm peso visual de ilustração ao lado de botões de texto ([12](prints/app/12-sala-detalhes-vazio.jpg)).

**Proposta:** usar o traço de 2 px das abas para **toda ação de interface** (voltar, fechar, GPS, microfone, buscar, compartilhar, câmera, 3D, bússola, filtro). A ilustração fica para o que é **conteúdo**: badges de lugar e prédio, clima, Milton. Isso segue a própria decisão do Figma e deixa os controles leves. O GPS vira uma seta de navegação, ou um ponto com anel. O microfone vira um traço simples, sem pastilha.

## Navegação: o que não flui

- **Seis jeitos de mostrar detalhe:**
  - folha antiga do mapa
  - folha React sobre o mapa
  - tela cheia sem mapa
  - gaveta lateral
  - painel do chat
  - fluxo sem barra
- **Fechar e voltar mudam de lugar em cada um deles:** ‹ no canto, ✕ na folha, ✕ no topo, tocar na aba de novo, arrastar a alça.
- **A barra de abas some** em alguns fluxos (busca de partida, entrevistas, cartaz) sem um padrão que o usuário perceba.
- **Tocar na aba RU leva a um questionário de tela cheia.** O Figma manda fazer isso só na 1ª vez, mas na 1ª vez a pessoa quer ver o cardápio. A entrevista poderia ser um cartão dentro do "Seu RU hoje".
- **Configurações de desenvolvimento estão visíveis para o aluno:** motor do mapa, simulador de hora e clima.
- **Ações repetidas:** "Tirar foto" e "Fotografar"; "Tema" e "Aparência"; "Coletar" duas vezes; "Ver por dentro" com o interior já aberto.
- **Fluidez medida:** 100 fps no PC, sem quadros acima de 50 ms ao abrir prédio. A lentidão percebida é do fluxo, não da renderização. Num celular de verdade isso ainda precisa ser medido.

## O que está no Figma e ainda não chega ao usuário

1. **Destino ao tocar em prédio**, com rota pontilhada já desenhada (03 · Destino).
2. **Folha da sala nova** no lugar da antiga, com nota, fotos, dica e "Pergunte sobre esta sala" (12).
3. **Avaliação na hora certa:** gatilhos depois do almoço, da aula e do evento, com no máximo 1 por dia e "Pular" (11).
4. **Foto da sala** depois da aula, com a câmera guiada "Enquadra a frente da sala" (11 · 59:6107).
5. **Página da disciplina**, ligada à próxima aula e à grade (12 · RAG).
6. **Conversa do Milton no visual novo**, com resposta em cartão e ação (08 · 42:2059).
7. **Busca com distância, nota e "Perguntar ao Milton"** (03 · 52:2833).
8. **Seu RU hoje com o prato montado** para o seu perfil (05). Depende do cardápio real.
9. **Depois do evento** (11 · 59:6237) e **Publicado + pin no mapa** (06).
10. **Entrar com Google** só na hora de avaliar ou publicar (07 · 41:1777).
11. **Tema claro como principal.** Todo o Figma é desenhado primeiro no claro (papel creme). O app abre no escuro à noite pelo automático.

## Milton mais presente, de forma sutil

O Figma já tem as peças. Falta posicioná-las.

- **No mapa:**
  - Uma linha de dica dentro da folha de destino ("Entra pela porta lateral, perto do bicicletário").
  - O Milton da barra muda de expressão conforme o momento. Isso já existe com o humor do chat.
- **Na sala:** "Sua aula de Cálculo 2 é aqui às 14h" e "Pergunte sobre esta sala".
- **Nos momentos:** o pedido de avaliação vem dele, com o rosto, em meia-folha sobre o mapa, nunca em tela cheia.
- **Na rota:** "Pode falar" como pílula pequena, sem sair da navegação.
- **Na busca:** a última linha "Perguntar ao Milton: …" leva a pergunta para a conversa.

## Decisões da entrevista (28/11)

| Tema | Decisão |
|---|---|
| Toque em prédio | **Destino primeiro:** folha com nome, tipo, distância, dica do Milton, Me leva lá e o que tem dentro. O interior só abre por "Ver por dentro". |
| Barra de abas | **Colada embaixo**, fundo cheio até a borda e a área segura. O Milton continua saltando para fora. |
| Ícones de ação | **Traço simples de 2 px**, como as abas. A ilustração fica só em badges, clima e Milton. |
| Avaliação | **Caras do Milton** (ruim, ok, bom) em tudo. Pedido **na hora certa**, depois do almoço, da aula e do evento, com no máximo 1 por dia e "Pular". |
| Foto de evento | Fica na aba Eventos e ganha mais três entradas: **câmera na busca do mapa** (ao lado do microfone; o Milton entende se é cartaz, sala ou prato), **pedido ao Milton** (chat ou voz) e **pin do evento no mapa**. |
| O que sai da vista do aluno | Ajustes do mapa de desenvolvimento (motor, simulador de hora e clima, liga/desliga de botões), Coleta (fica só em `/coleta`), a lista "Prédios com mapa por dentro" e "Compartilhar onde estou" na folha inicial (vai para o destino e a rota). |
| Tema | Segue o padrão do celular, fácil de trocar nas configurações, e é **perguntado na primeira abertura**. |
| RU | **Cardápio primeiro.** O perfil alimentar vira um cartão do Milton dentro do "Seu RU hoje", em folha curta. |
| Modo leve | **Desligado por padrão** (o app não trava no celular). É perguntado na primeira abertura. |
| Primeira abertura | **Mapa 3D de verdade** no lugar da foto do mapa. Pergunta o tema e o modo leve. |
| Abertura do app | **Tela de carregamento nova** com o Milton fazendo alguma coisa enquanto o mapa carrega. |
| Dados de exemplo | Só com `?prototipo=1`. O `npm run dev` mostra o app real. |
| Ordem | **Navegação → o que falta do Figma → Milton 3D.** |

## Milton vivo em 3D

O pedido: "o Milton mais animado… refazer ele todo animado com Three.js, para que ele interaja mais, reaja mais nas páginas, tenha animação para tudo mesmo e seja algo mais vivo."

**Hoje:**
- É só a cabeça, em SVG do Figma, com 6 expressões (neutro, feliz, pensando, apontando, erro, ouvindo).
- Já anima por CSS: pisca, mexe as orelhas, respira, segue o dedo com os olhos e pula ao trocar de expressão (`src/ui/milton.ts`, `milton.css`).

**Decidido:**

- **Three.js, estilo fiel ao desenho:**
  - Volumes arredondados com contorno marrom e borda creme (toon shading), como se o SVG do Figma ganhasse volume.
  - Não é low-poly.
  - O app já usa `three` 0.181 no mapa.
- **Dois cortes do mesmo personagem:**
  - **Cabeça** na barra de abas e nos cartões pequenos.
  - **Corpo inteiro** quando o contexto pede:
    - andando no mapa durante a rota
    - apontando um botão
    - comemorando uma avaliação
    - no carregamento
- **Animação para tudo.** Cada evento do app vira um gesto:

| Momento | Gesto |
|---|---|
| Ocioso | Respira, pisca, mexe as orelhas, olha em volta; à noite boceja e cochila na barra. |
| Toque na barra | Vira para a aba escolhida; pula de leve. |
| Buscando ou pensando | Coça o queixo, bolhas sobem. |
| Resposta pronta | Sorri, levanta a pata, aponta o cartão. |
| Ouvindo (voz) | Põe o fone e inclina a cabeça. |
| Falando | Boca acompanha o áudio, com sincronia simples por volume. |
| Rota | Corpo inteiro andando sobre o trajeto no mapa 3D; aponta a próxima curva. |
| Chegou | Comemora (pulo + confete curto). |
| Avaliou | Faz a cara escolhida (ruim, ok, bom) e agradece. |
| Erro ou sem internet | Gota de suor, orelhas baixas. |
| Carregando o app | Cena curta: o Milton arruma o mapa, rega uma planta, lê a grade. |

- **Sempre 3D**, inclusive no celular. O SVG atual fica só como reserva se o WebGL falhar.

**Como fazer:**
1. **Modelo:** capivara modelada no Blender a partir do desenho do Figma, com esqueleto (cabeça, orelhas, mandíbula, pálpebras, patas, corpo) e formas de expressão (*morph targets*: sorriso, boca aberta, sobrancelhas). Exportada em glTF/GLB com compressão.
2. **Visual:** material toon com 2–3 tons da paleta do Figma, contorno por casca invertida (*inverted hull*) em marrom e uma borda creme para separar do fundo escuro.
3. **Animações:** clipes no Blender (andar, pular, apontar, comemorar, cochilar, ouvir) e mistura em tempo real com `AnimationMixer`. Olhar e virar a cabeça são procedurais (seguem o dedo e o alvo da tela).
4. **Um único renderizador:**
   - O Milton da barra e das folhas fica num canvas transparente fixo por cima da interface, sem um WebGL por instância.
   - O Milton do mapa entra na cena do mapa 3D.
   - Um módulo `milton3d` recebe os mesmos humores que o app já emite (`milton-humor`).
5. **Teste no celular:** medir no aparelho real antes de espalhar pelo app, já que a regra é sempre 3D.

**Risco principal:** o modelo. Ninguém da equipe modelou a capivara ainda. Sem o modelo dá para começar com uma versão montada no código (esferas e cápsulas suavizadas com o mesmo material). Ela serve para validar os gestos e o desempenho enquanto o modelo final é feito.

## Plano

**Fase 1: limpar a casa (sem tela nova)**
- **Barra de abas colada embaixo:** o conteúdo termina antes dela e o rótulo do Milton fica em negrito só quando a aba dele está ativa.
- **Ícones de ação em traço de 2 px:** voltar, fechar, GPS, microfone, buscar, compartilhar, câmera, 3D, bússola, filtro.
- **Configurações:**
  - Sai da vista do aluno: gaveta de ajustes do mapa (fica num modo dev), Coleta no Perfil, lista de prédios e "Compartilhar onde estou" na folha inicial.
  - Repetições removidas: "Fotografar", "Ver por dentro" com o interior aberto e "Aparência" (o tema fica só no Perfil).
  - Modo leve desligado por padrão.
- **Dados de exemplo** só com `?prototipo=1`.
- **Textos fixos do Figma:** trocar por texto condicional ou tirar ("Li a foto", "Já marquei", "Você pediu prato leve 3 vezes", datas, "Fila: Curta", ônibus fora do horário, "Hackathon hoje" com "você foi ontem?").
- **Bugs:**
  - seta da manobra
  - "Ver tudo" da rota
  - foco da busca de partida
  - "Editar" da grade
  - "Li o cartaz!" sem voltar
  - cartão "Para você" por cima do destino

**Fase 2: um só jeito de navegar**
- **Toque em prédio:** folha Destino com rota pontilhada já desenhada. O interior só abre por "Ver por dentro", com rótulos limitados por zoom e prioridade e os chips escondidos.
- **Toque em sala:** a folha React nova (meia-tela → folha aberta, 12 · 73:7742/73:7863). A folha antiga do `campus.ts` sai.
- **Regra única:**
  - O que é sobre um lugar abre em folha sobre o mapa.
  - O que é seção abre em tela com a barra.
  - Fluxo curto (avaliar, foto) abre em meia-folha.
  - Voltar e fechar sempre no mesmo lugar.
- **Conversa do Milton** no visual 08 (balões, resposta em cartão com ação, fontes numa linha, barra visível). O chat antigo sai.
- **RU:** o cardápio abre direto e a entrevista vira um cartão do Milton.
- **Busca:** distância, nota, agrupamento por prédio, ordem por proximidade e "Perguntar ao Milton: …".

**Fase 3: o que falta do Figma**
- **Avaliação na hora certa** com as caras do Milton em tudo (a avaliação do lugar sai das estrelas):
  - almoço, pela grade + horário do RU
  - aula, pela grade
  - evento marcado como "Quero ir"
  - no máximo 1 por dia, "Pular", e depois de 3 pulos para de pedir naquele lugar
- **Foto:**
  - foto da sala depois da aula (câmera guiada)
  - foto do prato no almoço
  - câmera na busca do mapa, ao lado do microfone, que reconhece cartaz, sala ou prato
  - "Tirei foto de um cartaz" pelo Milton
  - eventos publicados com pin no mapa
  - capa do evento com a foto do cartaz
- **Disciplina** ligada à próxima aula e à sala.
- **Primeira abertura nova:**
  - mapa 3D de verdade no topo
  - pergunta do tema (padrão do celular, com troca fácil)
  - pergunta do modo leve

**Fase 4: Milton 3D**
- **Prova curta:** versão montada no código (esferas e cápsulas suavizadas), material toon e contorno, num canvas por cima da barra; medir no celular.
- **Abertura do app:** a tela de carregamento com o Milton fazendo alguma coisa entra primeiro com essa versão e troca de modelo depois.
- **Modelo final:** glTF com esqueleto, expressões e clipes.
- **Integração:** os humores do app viram gestos (tabela acima); a cabeça vai para a barra e o corpo inteiro para o mapa (rota), as folhas, a conversa e a voz.

## Implementado (28/11, mesma sessão)

**Navegação**
- Barra de abas colada embaixo; o rótulo "Milton" só fica em negrito quando a aba dele está ativa; o ícone da aba escolhida dá um pulinho.
- Tocar num prédio abre a folha Destino: badge, tipo, distância, dica do Milton (do que a planta tem), "Me leva lá", "Ver por dentro", "Perguntar" e "Enviar". O interior só abre sob pedido e fecha ao afastar.
- Tocar numa sala abre a meia-tela do Figma: "Rota até aqui", Avaliações · Avaliar · Tirar foto e "Abrir ficha", que leva à folha aberta (antes órfã).
- Meias-telas do tamanho do conteúdo; na rota, o passo a passo fica recolhido.
- Seletor de andar novo: pilha de lajes em perspectiva, animada; o piso sobe no mapa 3D ao trocar de andar.
- Busca: resultados repetidos agrupados ("2 aqui") e tempo a pé quando há GPS.
- Conversa do Milton: sem os selos internos ("Grupo 09"), com lista de busca no lugar do `<select>`, fontes numa linha e o registro técnico só no modo dev.
- RU: o cardápio abre direto; o perfil alimentar virou convite do Milton.
- Primeira abertura sobre o mapa 3D real (a câmera passeia), com perguntas de tema e de modo leve.

**Fora da vista do aluno**
- Ajustes de motor, simulador e botões, e a Coleta, só com `?dev=1`.
- Lista de prédios e "Compartilhar onde estou" saíram da folha inicial.
- Botões de tema, interior e configurações saíram do mapa.

**Modos**
- Modo leve desligado por padrão; liga na abertura ou no Perfil.
- Dados de exemplo só com `?prototipo=1`.

**Ícones**
- Todas as ações em traço de 2 px na cor do texto (`src/ui/icones-linha.ts`).
- Manobras da rota com seta certa: esquerda, direita, entrar, subir, chegar.

**Avaliação e fotos**
- Avaliação numa meia-folha sobre o mapa, com as caras do Milton, para lugar, aula, almoço e evento. O "Valeu" aparece com confete, sem sair do mapa.
- Sem contas ligadas no site, a avaliação fica guardada no celular e aparece em Suas contribuições.
- Pedidos na hora certa (`src/app/gatilhos.ts`):
  - aula que acabou, pela grade;
  - evento marcado, depois que termina;
  - almoço, só com localização perto do RU;
  - no máximo 1 por dia, "Pular", e depois de 3 pulos não pede mais naquele lugar.
- Câmera na busca do mapa: o Milton sugere se a foto é cartaz, sala ou prato. "Tirei foto de um cartaz" no chat abre a câmera do cartaz. Eventos da semana aparecem como pinos flutuando sobre o prédio.
- Capa do evento: a foto do cartaz, ou um badge do tema quando não há foto (saiu o esqueleto de cartaz).

**Grade e textos**
- Grade de verdade: digitar disciplina, dias, horário e sala (procurada nas plantas), guardada no celular. Ela alimenta a próxima aula no mapa e na aba Milton e o "Me leva pra aula".
- Textos que fingiam saber da pessoa foram trocados: "Li a foto", "Já marquei glúten", "Fila: Curta", ônibus fora de hora, "Próximo: seg, 30".

**Milton 3D** (`src/milton3d/`)
- Capivara de pelúcia original, com pelo em camadas (shell fur). Validada de frente, de três-quartos e de lado contra a anatomia da capivara: cabeça larga e quadrada, focinho que continua a cabeça, olhos e orelhas no alto, narinas em fenda.
- Um único canvas WebGL desenha todos os Miltons de 36 px para cima; abaixo disso, ou sem WebGL, fica o desenho 2D.
- 7 humores e 9 gestos.
- Na barra, reage às abas, ao chat e às folhas, e cochila de madrugada.
- Anda sobre a rota no mapa e comemora ao chegar.
- Na tela de carregamento, anda num mini-campus.

**Vida no mapa 3D**
- Anel pulsando no prédio escolhido.
- Alfinete 3D que cai e flutua no destino.
- Brilho percorrendo a rota.
- Piso subindo ao trocar de andar.

**Testes**
- `npm run build` e `tsc` passam.
- Duas falhas do pytest já existiam antes deste trabalho, conferidas no último commit sem mudanças:
  - `test_rotas_forca_bruta[1]`: 3 rotas acessíveis até a quadra em obras;
  - `test_ru::test_chat_de_cardapio_leva_ao_prato`: o RU está fechado no sábado.
