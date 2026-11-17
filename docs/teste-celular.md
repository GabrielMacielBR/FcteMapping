# Teste em celular real

O que só dá para confirmar num aparelho de verdade. Faça antes de levar a equipe a campo, num Android com Chrome e, se alguém da equipe usar, num iPhone com Safari. Anote modelo, sistema e navegador ao lado de cada item.

Use o endereço HTTPS do deploy (Render). Em `http://` o celular não libera GPS nem câmera.

## 1. Primeira abertura e instalação

- [ ] O termo aparece e os botões de foto ficam bloqueados até **Li e concordo**.
- [ ] As orientações aparecem uma vez depois do termo e reabrem pelo **?**.
- [ ] O navegador oferece **Instalar app** / **Adicionar à tela inicial**; o ícone aparece e o app abre em tela cheia.
- [ ] Com o app instalado, ative o modo avião e abra de novo: a tela de coleta aparece.

## 2. Câmera e GPS

- [ ] **Tirar foto** abre a câmera traseira.
- [ ] Ao ar livre, **Usar minha localização** dá precisão abaixo de 30 m em até 20 s.
- [ ] Dentro de prédio: anote a precisão. O aviso de precisão baixa aparece acima de 30 m?
- [ ] Modo rápido com GPS contínuo: ao tirar a foto, o ponto já está pronto.
- [ ] **Rajada** ligada: a segunda foto usa o mesmo ponto sem esperar.
- [ ] Foto da galeria tirada com a localização da câmera ligada: o ponto vem da foto, com o aviso “Ponto lido da própria foto”.
- [ ] Foto da galeria sem localização: o app pede o ponto normalmente.

## 3. Offline

- [ ] Em **Local**, aproxime o mapa do campus e toque **Baixar este pedaço do mapa**. Modo avião: o mapa daquela área continua aparecendo.
- [ ] Em modo avião, faça 3 coletas completas. O contador da **Fila** mostra 3.
- [ ] Ainda offline: o prédio é sugerido pelo catálogo guardado no celular (se o catálogo tiver prédios).
- [ ] **Salvar cópia da fila** baixa um arquivo JSON. Abra a pasta Downloads e confira que ele existe.
- [ ] Desligue o modo avião **com o app fechado**. Em alguns minutos, sem abrir o app, as coletas chegam ao servidor? (Esperado no Android/Chrome; no iPhone, só ao abrir.)
- [ ] Abra o app: a fila mostra as coletas como enviadas, com o horário do último envio.
- [ ] **Conferir com o servidor** confirma as 3.
- [ ] Limpe os dados do site, abra de novo e use **Restaurar cópia da fila** com um arquivo de coletas não enviadas: elas voltam e são enviadas sem duplicar.

## 4. Servidor dormindo (Render Free)

- [ ] Deixe o servidor 20 minutos sem uso. Envie uma coleta: aparece “O servidor estava dormindo e está acordando”, e a coleta chega sem erro.

## 5. Campos extras

- [ ] **Ler QR/código** aparece no Chrome/Android, abre a câmera e lê um QR code e um código de barras de patrimônio.
- [ ] **Ditar** aparece, pede o microfone e escreve em português na descrição e nas observações.
- [ ] **Mais fotos**: acrescente 2 fotos; depois de enviada, a coleta em **Salvas** mostra as 3.
- [ ] **Duplicar esta coleta com nova foto** copia os campos e abre a câmera.

## 6. Revisão e censura

- [ ] Sem login, coletar, abrir **Salvas** e aprovar ou devolver com motivo. Conferir que o histórico registra a alteração sem atribuir uma conta.
- [ ] **Devolver** exige motivo; a coleta fica marcada em vermelho; A corrige por **Editar** e ela volta para revisão.
- [ ] Fotografe um cartaz com rosto impresso (não uma pessoa): o rosto chega borrado.
- [ ] **Borrar área da foto**: arrastar o dedo desenha o retângulo sem rolar a página; depois de aplicar, a foto aparece borrada.

## 7. Sol forte e acessibilidade

- [ ] Ao ar livre, com o brilho no máximo, o modo **☀** deixa os textos e botões legíveis.
- [ ] Android com TalkBack (ou iPhone com VoiceOver) ligado:
  - [ ] Os chips de categoria e andar são anunciados como opção, com “marcado” no escolhido.
  - [ ] As etiquetas são anunciadas como caixas de seleção.
  - [ ] Os botões **?** e **☀** têm nome falado (“Como coletar”, “Alto contraste…”).
  - [ ] Avisos de envio, GPS e erro são lidos sem precisar procurar.
  - [ ] Dá para chegar a **Salvar coleta** e acioná-lo só com gestos do leitor.
- [ ] Com a fonte do sistema no maior tamanho, nenhum botão fica cortado.

O que já foi verificado sem aparelho: o fluxo completo roda sem erros no Chromium (Playwright), incluindo o envio em segundo plano disparado pelo navegador; o axe-core não acusa problemas de acessibilidade nas telas de termo, coleta, fila, salvas e sol forte.
