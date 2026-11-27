import * as THREE from 'three';
import {tipoDoPredio} from '../campus/predios_icones.ts';
import {paraLocal, type LngLat} from './geo.ts';
import {contem, type Edificio} from './plantas.ts';
import type {Buffers} from './cena.ts';
import PlantaWorker from './construir.worker.ts?worker';
import {ICONES} from '../shared/ambientes.ts';
import estilos from './interiores.css?inline';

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
  function fecharFicha() {
    if (elId('v-detalhe').hidden) return;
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
    elId('d-tipo').textContent = sala.categoria;
    elId('d-nome').textContent = sala.nome;
    elId('d-fatos').textContent = [elId('dentro-nome').textContent, atual?.nome, sala.codigo,
      Number.isFinite(sala.area) ? Math.round(sala.area) + ' m²' : ''].filter(Boolean).join(' · ');
    const predio = encodeURIComponent(ativo), codigo = encodeURIComponent(sala.codigo);
    const foto = elId('d-fotografar') as HTMLAnchorElement, ficha = elId('d-ficha') as HTMLAnchorElement;
    foto.href = '/coleta?predio=' + predio + '&sala=' + codigo;
    ficha.href = '/planta?predio=' + predio + '#' + codigo;
    ficha.querySelector('.rotulo')!.textContent = 'Fotos e propostas';
    const rota = elId('d-rota');
    rota.onclick = () => location.assign('/#rota=|' + predio + '/' + codigo);
    foto.hidden = ficha.hidden = rota.hidden = false;
    elId('d-milton').hidden = true;
    elId('v-inicio').hidden = true;
    elId('v-detalhe').hidden = false;
    elId('painel').dataset.altura = 'meio';
    if (innerWidth < 900) elId('painel').style.height = '38dvh';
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
        el.innerHTML = ICONES[sala.icone] || '';
        el.style.setProperty('--tipo', sala.cor);
      }
      el.addEventListener('click', () => abrirSala((atual?.salas.indexOf(sala) ?? -1) + 1));
    }
    el.append(document.createTextNode(edificio ? r.nome.split(' - ')[0] : r.nome));
    camada.append(el);
    const [x, z] = paraLocal(r.centro);
    return {el, pos: new THREE.Vector3(x, r.altura + .5, z), id: edificio?.id};
  }
  const predios = edificios.map(e => marca(e, e));
  let salas: ReturnType<typeof marca>[] = [], ativo = '', worker: Worker | undefined;
  let pisos: Piso[] = [];
  let atual: Piso | undefined;
  let reposicionar = true;
  function limparSalas() { salas.forEach(s => s.el.remove()); salas = []; }
  function trocar(piso: Piso) {
    fecharFicha();
    atual = piso;
    for (const b of andares.querySelectorAll('button')) b.setAttribute('aria-pressed', String(Number(b.dataset.nivel) === piso.nivel));
    limparSalas();
    salas = piso.salas.filter(r => r.nomeado).sort((a,b) => Number(!!b.icone) - Number(!!a.icone)).map(r => marca(r));
    reposicionar = true;
    mostrar(ativo, piso.buffers);
    redesenhar();
  }
  function selecionar(id: string) {
    worker?.terminate();
    ativo = id; pisos = [];
    fecharFicha();
    atual = undefined;
    limparSalas(); nav.hidden = true;
    mostrar('');
    if (!id) return;
    const w = new PlantaWorker();
    worker = w;
    w.onmessage = ({data}) => {
      w.terminate();
      if (ativo !== id) return;
      if (!data.pisos?.length) { redesenhar(); return; }
      pisos = data.pisos;
      elId('dentro-nome').textContent = edificios.find(e => e.id === id)?.nome.split(' - ')[0] || id;
      andares.replaceChildren(...pisos.map(p => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = p.nome; b.dataset.nivel = String(p.nivel);
        b.onclick = () => trocar(p);
        return b;
      }));
      nav.hidden = false;
      trocar(pisos[0]);
    };
    w.postMessage({planta: id});
  }
  const v = new THREE.Vector3();
  const vista = new THREE.Matrix4(), anterior = new THREE.Matrix4();
  function atualizar(camera: THREE.Camera, alvo: LngLat, zoom: number) {
    vista.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!reposicionar && vista.equals(anterior)) return;
    reposicionar = false;
    anterior.copy(vista);
    const proximo = zoom >= 18 ? edificios.find(e => contem(e.anel, alvo))?.id : '';
    const id = proximo && (ativo === proximo || zoom >= 18.4) ? proximo : '';
    if (id !== ativo) selecionar(id);
    const w = container.clientWidth, h = container.clientHeight;
    const caixas: number[][] = [];
    for (const r of [...predios, ...salas]) {
      v.copy(r.pos).project(camera);
      const x = (v.x + 1) * w / 2, y = (1 - v.y) * h / 2;
      const largura = Math.min(150, (r.el.textContent?.length || 0) * 7 + (r.id ? 34 : 8));
      const caixa = [x - largura / 2, y - 15, x + largura / 2, y + 15];
      const oculto = (r.id === ativo && pisos.length > 0) || Math.abs(v.z) > 1 || x < 0 || x > w || y < 0 || y > h ||
        caixas.some(c => caixa[0] < c[2] && caixa[2] > c[0] && caixa[1] < c[3] && caixa[3] > c[1]);
      r.el.hidden = oculto;
      if (!oculto) {
        caixas.push(caixa);
        r.el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px) translate(-50%,-50%)`;
      }
    }
  }
  return {atualizar, abrirSala, destruir() { worker?.terminate(); controlador.abort(); camada.remove(); nav.hidden = true; }};
}
