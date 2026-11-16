/* Calcula a rota fora da thread principal: a grade de 50 cm e o A* levam centenas de
   milissegundos e travariam a câmera. Recebe os dados uma vez e depois só os pedidos. */
import {criarMotor, type Alvo, type Motor} from './rotas.ts';
import type {Colecao, Planta} from '../shared/tipos.ts';

export type PedidoMotor =
  | {tipo: 'dados'; campus: Colecao; plantas: Map<string, Planta>; chao: Colecao | null}
  | {tipo: 'rota'; id: number; origem: Alvo; destino: Alvo; acessivel: boolean};

let motor: Motor | null = null;

self.onmessage = (ev: MessageEvent<PedidoMotor>) => {
  const msg = ev.data;
  if (msg.tipo === 'dados') {
    motor = criarMotor(msg.campus, msg.plantas, msg.chao);
    return;
  }
  let resultado;
  try {
    resultado = motor ? motor.rota(msg.origem, msg.destino, {acessivel: msg.acessivel}) : {erro: 'O mapa ainda está carregando.'};
  } catch (e) {
    console.error(e);
    resultado = {erro: 'Não foi possível calcular a rota.'};
  }
  self.postMessage({id: msg.id, resultado});
};
