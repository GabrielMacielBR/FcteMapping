/* Motor de rotas num Web Worker: o A* e as grades (térreo e paredes de cada prédio) rodam fora
   do fio principal, então o mapa e as animações não engasgam enquanto a rota é calculada.
   Mensagens: {tipo:'iniciar', campus, plantas:[...], chao, aquecer} -> {tipo:'pronto'};
   {tipo:'rota', id, origem, destino, acessivel} -> {tipo:'rota', id, r}. */
import {criarMotor, type Motor} from './rotas.ts';
import type {Planta} from '../shared/tipos.ts';

let motor: Motor | null = null;

self.onmessage = ({data}) => {
  if (data.tipo === 'iniciar') {
    motor = criarMotor(data.campus, new Map((data.plantas as Planta[]).map((p) => [p.id, p])), data.chao);
    self.postMessage({tipo: 'pronto'});
    // Aquece: monta a grade do térreo (e as paredes dos prédios) antes da primeira rota pedida.
    if (data.aquecer) {
      try { motor.rota({tipo: 'ponto', lngLat: data.aquecer[0], nome: 'a'}, {tipo: 'ponto', lngLat: data.aquecer[1], nome: 'b'}); } catch { /* só aquecer */ }
      self.postMessage({tipo: 'aquecido'});
    }
    return;
  }
  if (data.tipo === 'rota') {
    let r;
    try { r = motor ? motor.rota(data.origem, data.destino, {acessivel: data.acessivel}) : {erro: 'O motor de rotas ainda está carregando.'}; } catch (e) { r = {erro: 'Não foi possível calcular a rota.', detalhe: String(e)}; }
    self.postMessage({tipo: 'rota', id: data.id, r});
  }
};
