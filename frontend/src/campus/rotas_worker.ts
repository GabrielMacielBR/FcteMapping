/* Motor de rotas num Web Worker: o A* e as grades (térreo e paredes de cada prédio) rodam fora
   do fio principal, então o mapa e as animações não engasgam enquanto a rota é calculada.
   Mensagens: {tipo:'iniciar', campus, plantas:[...], chao | chaoUrl, aquecer} -> {tipo:'pronto'};
   Com chaoUrl o próprio worker baixa o chão (1,4 MB): o fio principal não lê nem copia esse JSON,
   e o navegador já tem o arquivo em cache (o worker do mapa 3D baixou antes).
   {tipo:'rota', id, origem, destino, acessivel} -> {tipo:'rota', id, r}. */
import {criarMotor, type Motor} from './rotas.ts';
import type {Planta} from '../shared/tipos.ts';

let motor: Motor | null = null;

const lerChao = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);

self.onmessage = async ({data}) => {
  if (data.tipo === 'iniciar') {
    const chao = data.chao ?? (data.chaoUrl ? await lerChao(data.chaoUrl) : null);
    motor = criarMotor(data.campus, new Map((data.plantas as Planta[]).map((p) => [p.id, p])), chao);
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
