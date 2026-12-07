import * as THREE from 'three';
import {alturaEm} from './relevo.ts';
import {tipoDoPredio} from '../campus/predios_icones.ts';
import {paraLocal, type LngLat} from './geo.ts';
import {contem, type Edificio} from './plantas.ts';
import type {Buffers} from './cena.ts';
import PlantaWorker from './construir.worker.ts?worker';
import {iconeHtml} from '../shared/icone-ambiente.ts';
import {marcarSalaAberta} from '../shared/sala-aberta.ts';
import {alturaDoConteudo} from '../shared/folha-inicio.ts';
import estilos from './interiores.css?inline';
import {preencherDestino} from '../shared/destino.ts';
import {lembrarSala, idDaSala} from '../shared/sala-aberta.ts';
import {FIGMA_DE, imgIlustracao} from '../ui/figma-urls.ts';

interface Rotulo {nome: string; centro: LngLat; altura: number}
interface Sala extends Rotulo {codigo: string; nomeado: boolean; area: number; categoria: string; icone?: string; cor: string}
interface Piso {nivel: number; nome: string; salas: Sala[]; buffers: Buffers}

export function interiores(container: HTMLElement, edificios: Edificio[], voar: (e: Edificio) => void,
  mostrar: (id: string, buffers?: Buffers) => void, redesenhar: () => void, sair: () => void, destacar: (id: number) => void) {
  const camada = document.createElement('div');
  const estilo = document.createElement('style');
  estilo.textContent = estilos;
  camada.append(estilo);
  camada.className = 'tres-rotulos';
  const elId = (id: string) => document.getElementById(id)!;
  const nav = elId('dentro'), andares = elId('andares');
  const controlador = new AbortController(), eventos = {signal: controlador.signal};
  container.append(camada);
  elId('sair').addEventListener('click', sair, eventos);
  /* Foco (29/11): com um lugar aberto na folha, só o nome dele fica no mapa (destacado); os
     outros ao redor somem para não encher a tela. Sala: guardada em abrirSala; prédio: o
     navegar.ts avisa com o evento "mapa-foco". Fechou a folha, os nomes voltam. */
  let focoSala: Sala | null = null, focoPredio = '';
  const detalhe = elId('v-detalhe');
  const semFoco = () => detalhe.hidden;
  new MutationObserver(() => { if (detalhe.hidden) { focoSala = null; focoPredio = ''; } reposicionar = true; redesenhar(); })
    .observe(detalhe, {attributes: true, attributeFilter: ['hidden']});
  addEventListener('mapa-foco', (e) => { focoPredio = String((e as CustomEvent<string>).detail || ''); preCarregar(focoPredio); focoSala = null; reposicionar = true; redesenhar(); }, eventos);
  // Só fecha a ficha de SALA (a do prédio, aberta pelo navegar.ts, continua).
  function fecharFicha() {
    if (elId('v-detalhe').hidden || !elId('v-detalhe').dataset.sala) return;
    elId('v-detalhe').hidden = true;
    elId('v-inicio').hidden = false;
    elId('painel').dataset.altura = 'baixo';
    elId('painel').style.removeProperty('height');
    destacar(0);
  }
  for (const id of ['detalhe-voltar','detalhe-fechar']) elId(id).addEventListener('click', fecharFicha, eventos);
  function abrirSala(indice: number) {
    const sala = atual?.salas[indice - 1];
    if (!sala) { fecharFicha(); return; }
    destacar(indice);
    focoSala = sala; focoPredio = ''; reposicionar = true;
    // a câmera centraliza a sala na parte livre da tela (cena.ts)
    dispatchEvent(new CustomEvent('mapa-centrar', {detail: sala.centro}));
    const nomePredio = elId('dentro-nome').textContent || ativo;
    const aberta = {predio: ativo, codigo: sala.codigo, nome: sala.nome, predioNome: nomePredio, andar: atual?.nome || '',
      area: Number.isFinite(sala.area) ? Math.round(sala.area) : null, categoria: sala.categoria};
    marcarSalaAberta(aberta);
    const badge = (sala.icone && FIGMA_DE[sala.icone] && imgIlustracao(FIGMA_DE[sala.icone], 40)) || iconeHtml(sala.icone || 'sala', 40) || imgIlustracao('badges/aula', 40);
    const aula = /aula|sala/i.test(sala.categoria + ' ' + sala.nome);
    preencherDestino({
      tipo: 'sala', rotuloTipo: `${sala.categoria} · ${nomePredio}`, nome: sala.nome, badge, cor: sala.cor,
      fatos: [atual?.nome || '', sala.codigo, Number.isFinite(sala.area) ? `${Math.round(sala.area)} m²` : ''],
      dica: `Fica no ${atual?.nome?.toLowerCase() === 'térreo' ? 'térreo' : atual?.nome || 'prédio'} da ${nomePredio}.${aula ? ' Quer saber como ela é? Abra a ficha.' : ''}`,
      principal: {rotulo: 'Rota até aqui', ir: () => dispatchEvent(new CustomEvent('mapa3d-rota', {detail: {tipo: 'sala', predio: ativo, id: sala.codigo, nome: `${sala.nome} (${nomePredio})`}}))},
      ficha: {ir: () => { lembrarSala(aberta); dispatchEvent(new CustomEvent('fcte-ir', {detail: `sala/${idDaSala(aberta)}`})); }},
      milton: {ir: () => { void import('../campus/chat.tsx').then(() => window.milton?.perguntar(`Sobre ${sala.nome} da ${nomePredio}: como ela é?`)); }},
    });
    for (const v of ['v-inicio', 'v-lista', 'v-rota', 'v-mira']) elId(v).hidden = true;
    elId('v-detalhe').hidden = false;
    elId('painel').dataset.altura = 'meio';
    // Folha do tamanho da ficha (o cartão do React entra logo depois: mede de novo).
    if (innerWidth < 900) for (const ms of [0, 150, 450]) setTimeout(() => document.documentElement.style.setProperty('--folha', `${alturaDoConteudo()}px`), ms);
  }
  function marca(r: Rotulo, edificio?: Edificio) {
    const el = document.createElement('button');
    el.className = edificio ? 'tres-predio' : 'tres-sala';
    if (edificio) {
      const tipo = tipoDoPredio({predio: edificio.id, nome: r.nome});
      el.innerHTML = tipo.icone;
      el.style.setProperty('--tipo', tipo.cor);
      el.setAttribute('aria-label', r.nome);
      el.title = r.nome;
      el.addEventListener('click', () => voar(edificio));
    }
    else {
      const sala = r as Sala;
      if (sala.icone) {
        el.innerHTML = iconeHtml(sala.icone);
        el.style.setProperty('--tipo', sala.cor);
      } else el.classList.add('discreto');   // jardim, pátio, circulação: só o nome
      el.addEventListener('click', () => abrirSala((atual?.salas.indexOf(sala) ?? -1) + 1));
    }
    el.append(document.createTextNode(edificio ? r.nome.split(' - ')[0] : r.nome));
    camada.append(el);
    const [x, z] = paraLocal(r.centro);
    return {el, pos: new THREE.Vector3(x, r.altura + .5 + alturaEm(x, z), z), id: edificio?.id, ref: r};
  }
  const predios = edificios.map(e => marca(e, e));
  let salas: ReturnType<typeof marca>[] = [], ativo = '';
  let pisos: Piso[] = [];
  let atual: Piso | undefined;
  let reposicionar = true;
  function limparSalas() { salas.forEach(s => s.el.remove()); salas = []; }
  function trocar(piso: Piso) {
    fecharFicha();
    atual = piso;
    for (const b of andares.querySelectorAll('button')) b.setAttribute('aria-pressed', String(Number(b.dataset.nivel) === piso.nivel));
    elId('dentro-andar').textContent = piso.nome;
    andares.classList.remove('trocou'); void andares.offsetWidth; andares.classList.add('trocou');
    limparSalas();
    salas = piso.salas.filter(r => r.nomeado).sort((a,b) => Number(!!b.icone) - Number(!!a.icone)).map(r => marca(r));
    reposicionar = true;
    mostrar(ativo, piso.buffers);
    redesenhar();
  }
  function selecionar(id: string) {
    ativo = id; pisos = [];
    fecharFicha();
    atual = undefined;
    limparSalas(); nav.hidden = true;
    document.body.classList.remove('interior-aberto');
    mostrar('');
    if (!id) return;
    carregar(id).then((prontos) => {
      if (ativo !== id) return;
      if (!prontos.length) { semPlanta.add(id); redesenhar(); return; }
      pisos = prontos;
      elId('dentro-nome').textContent = edificios.find(e => e.id === id)?.nome.split(' - ')[0] || id;
      // Seletor de andar em pilha de lajes (o andar de cima no topo): a laje escolhida sobe e acende.
      andares.replaceChildren(...[...pisos].sort((a, b) => b.nivel - a.nivel).map(p => {
        const b = document.createElement('button');
        b.type = 'button'; b.dataset.nivel = String(p.nivel);
        b.setAttribute('aria-label', p.nome);
        b.innerHTML = '<span class="laje" aria-hidden="true"><i></i></span><span class="laje-nome"></span>';
        b.querySelector('.laje-nome')!.textContent = p.nome.replace(/º andar$/, 'º');
        b.onclick = () => trocar(p);
        return b;
      }));
      andares.style.setProperty('--n', String(pisos.length));
      nav.hidden = false;
      document.body.classList.add('interior-aberto');
      // Veio da busca ou de um link (#predio/sala): abre o andar e a ficha daquela sala.
      const alvo = pendente && pendente.predio === id ? pendente.codigo : '';
      pendente = null;
      const nivelPedido = andarPendente && andarPendente.predio === id ? andarPendente.nivel : null;
      andarPendente = null;
      const piso = (alvo && pisos.find((p) => p.salas.some((s) => s.codigo === alvo)))
        || (nivelPedido !== null && pisos.find((p) => p.nivel === nivelPedido)) || pisos[0];
      trocar(piso);
      if (alvo) abrirSala(piso.salas.findIndex((s) => s.codigo === alvo) + 1);
    });
  }
  /* Planta montada uma vez por prédio e guardada: reabrir é instantâneo. O pedido começa já
     quando a ficha do prédio abre (evento "mapa-foco") ou no toque em "Ver por dentro", em
     paralelo ao voo da câmera, e não só quando o zoom chega perto. */
  const montadas = new Map<string, Promise<Piso[]>>();
  function carregar(id: string): Promise<Piso[]> {
    let pronto = montadas.get(id);
    if (pronto) return pronto;
    pronto = new Promise<Piso[]>((ok) => {
      const w = new PlantaWorker();
      w.onmessage = ({data}) => { w.terminate(); ok(data.pisos || []); };
      w.onerror = () => { w.terminate(); ok([]); };
      w.postMessage({planta: id});
    });
    montadas.set(id, pronto);
    pronto.then((p) => { if (!p.length) montadas.delete(id); });
    return pronto;
  }
  const preCarregar = (id: string) => { if (id && !semPlanta.has(id) && edificios.some((e) => e.id === id)) void carregar(id); };
  let pendente: {predio: string; codigo: string} | null = null;
  /** Abre a ficha de uma sala: se o prédio já está aberto, na hora; senão quando ele abrir. */
  function focar(predio: string, codigo: string) {
    if (ativo === predio && pisos.length) {
      const piso = pisos.find((p) => p.salas.some((s) => s.codigo === codigo));
      if (piso) { if (piso !== atual) trocar(piso); abrirSala(piso.salas.findIndex((s) => s.codigo === codigo) + 1); return; }
    }
    pendente = {predio, codigo};
    preCarregar(predio);
    pedido = predio; pedidoEm = performance.now();
    reposicionar = true;
  }
  let andarPendente: {predio: string; nivel: number} | null = null;
  /** Prédio cujo interior foi pedido (Ver por dentro, sala da busca, rota). Sem pedido, aproximar mostra só o prédio por fora. */
  let pedido = '', pedidoEm = 0;
  function abrirInterior(id: string | null) { preCarregar(id || ''); pedido = id || ''; pedidoEm = performance.now(); reposicionar = true; }
  /** Troca para o andar `nivel` do prédio (na hora, ou assim que o prédio abrir). */
  function andar(predio: string, nivel: number) {
    if (ativo === predio && pisos.length) {
      const piso = pisos.find((p) => p.nivel === nivel);
      if (piso && piso !== atual) trocar(piso);
      return;
    }
    andarPendente = {predio, nivel};
    pedido = predio;
    reposicionar = true;
  }
  const PRINCIPAIS = new Set(['ued', 'uac', 'ru', 'ldtea']);
  /* Interior automático (02/12): chegando perto de um prédio com planta, ele abre sozinho.
     Distância padrão, em metros, da câmera ao ponto para onde ela olha (o centro da tela), igual
     em qualquer tela: abre a 230 m ou menos (≈ zoom 18,4 numa tela de 800 px) com esse ponto
     sobre o prédio; fecha passando de 290 m (folga para não piscar no limite) ou ao sair dele. */
  const ABRE_INTERIOR_M = 230, FECHA_INTERIOR_M = 290;
  const semPlanta = new Set<string>();
  let automatico = '';
  function predioSob(alvo: LngLat): string {
    const e = edificios.find((x) => !semPlanta.has(x.id) && contem(x.anel, alvo));
    return e?.id || '';
  }
  const v = new THREE.Vector3();
  const vista = new THREE.Matrix4(), anterior = new THREE.Matrix4();
  function atualizar(camera: THREE.Camera, alvo: LngLat, zoom: number, permitirInterior = true, distancia = Infinity, podeAutomatico = true) {
    vista.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!reposicionar && vista.equals(anterior)) return;
    reposicionar = false;
    anterior.copy(vista);
    // Afastou (zoom < 17.4): o pedido acaba e o prédio fecha. Logo depois do pedido a câmera
    // ainda está voando até lá (começa longe): sem essa folga, o 1º toque na busca se perdia.
    if (pedido && zoom < 17.4 && performance.now() - pedidoEm > 2400) pedido = '';
    // Automático: só com a pessoa conduzindo a câmera (num voo de rota ou busca, não abre de passagem).
    if (!permitirInterior || distancia > FECHA_INTERIOR_M) automatico = '';
    else if (podeAutomatico) {
      const sob = predioSob(alvo);
      if (sob && distancia <= ABRE_INTERIOR_M) automatico = sob;
      else if (automatico && sob !== automatico) automatico = '';
    }
    // Pedido explícito abre já durante o voo da câmera (a planta vem pré-carregada); depois da
    // folga, só perto (zoom >= 17.4).
    const pedidoValendo = pedido && (zoom >= 17.4 || performance.now() - pedidoEm < 2400);
    const id = permitirInterior ? (pedidoValendo ? pedido : automatico) : '';
    if (id !== ativo) selecionar(id);
    const w = container.clientWidth, h = container.clientHeight;
    const caixas: number[][] = [];
    for (const r of [...predios, ...salas]) {
      v.copy(r.pos).project(camera);
      const x = (v.x + 1) * w / 2, y = (1 - v.y) * h / 2;
      const largura = Math.min(150, (r.el.textContent?.length || 0) * 7 + (r.id ? 34 : 8));
      const caixa = [x - largura / 2, y - 15, x + largura / 2, y + 15];
      // Afastado, só os prédios grandes (UED, UAC, LDTEA, RU); os outros a partir do zoom 18,
      // a mesma regra do mapa MapLibre (campus.ts, atualizarRotulosPredio).
      const pequeno = Boolean(r.id) && !PRINCIPAIS.has(r.id!) && zoom < 18;
      const comFoco = !semFoco() && (focoSala || focoPredio);
      const eFoco = Boolean(comFoco) && (focoSala ? r.ref === focoSala : r.id === focoPredio);
      // De perto, só o lugar aberto fica com nome; afastando (zoom < 17,4), os prédios principais
      // voltam, com o aberto destacado.
      const foraDoFoco = Boolean(comFoco) && !eFoco && (zoom >= 17.4 || !r.id);
      const oculto = foraDoFoco || (!eFoco && pequeno) || (r.id === ativo && pisos.length > 0) || Math.abs(v.z) > 1 || x < 0 || x > w || y < 0 || y > h ||
        (!eFoco && caixas.some(c => caixa[0] < c[2] && caixa[2] > c[0] && caixa[1] < c[3] && caixa[3] > c[1]));
      r.el.hidden = oculto;
      r.el.classList.toggle('foco', eFoco);
      if (!oculto) {
        caixas.push(caixa);
        r.el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px) translate(-50%,-50%) scale(var(--escala, 1))`;
      }
    }
  }
  return {atualizar, abrirSala, focar, andar, abrirInterior, destruir() { controlador.abort(); camada.remove(); nav.hidden = true; }};
}
