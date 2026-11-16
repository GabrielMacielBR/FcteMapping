/* Motor de rotas do lado da página: as consultas rápidas (dentro do campus? em qual prédio?)
   rodam aqui mesmo; a rota vai para o Web Worker. Se o worker falhar, calcula aqui. */
import {criarMotor, type Alvo, type Motor, type ResultadoRota} from './rotas.ts';
import type {PedidoMotor} from './rotas.worker.ts';
import type {Colecao, LngLat, Planta} from '../shared/tipos.ts';

export interface MotorAssincrono {
  rota(origem: Alvo, destino: Alvo, opcoes: {acessivel: boolean}): Promise<ResultadoRota>;
  dentroDoCampus(lngLat: LngLat): boolean;
  predioEm(lngLat: LngLat): Planta | null;
}

export function criarMotorAssincrono(campus: Colecao, plantas: Map<string, Planta>, chao: Colecao | null): MotorAssincrono {
  const local: Motor = criarMotor(campus, plantas, chao);
  let worker: Worker | null = null;
  let proximo = 0;
  interface Pedido {ok: (r: ResultadoRota) => void; origem: Alvo; destino: Alvo; acessivel: boolean}
  const pendentes = new Map<number, Pedido>();

  try {
    worker = new Worker(new URL('./rotas.worker.ts', import.meta.url), {type: 'module'});
    worker.onmessage = (ev: MessageEvent<{id: number; resultado: ResultadoRota}>) => {
      pendentes.get(ev.data.id)?.ok(ev.data.resultado);
      pendentes.delete(ev.data.id);
    };
    worker.onerror = () => {
      // Sem worker (navegador antigo, CSP): os pedidos em aberto e os próximos rodam aqui.
      worker?.terminate();
      worker = null;
      const abertos = [...pendentes.values()];
      pendentes.clear();
      for (const p of abertos) p.ok(aqui(p.origem, p.destino, p.acessivel));
    };
    worker.postMessage({tipo: 'dados', campus, plantas, chao} satisfies PedidoMotor);
  } catch {
    worker = null;
  }

  function aqui(origem: Alvo, destino: Alvo, acessivel: boolean): ResultadoRota {
    try { return local.rota(origem, destino, {acessivel}); } catch (e) {
      console.error(e);
      return {erro: 'Não foi possível calcular a rota.'};
    }
  }

  return {
    rota(origem, destino, {acessivel}) {
      if (!worker) return new Promise((ok) => setTimeout(() => ok(aqui(origem, destino, acessivel)), 40));
      const id = ++proximo;
      return new Promise((ok) => {
        pendentes.set(id, {ok, origem, destino, acessivel});
        worker!.postMessage({tipo: 'rota', id, origem, destino, acessivel} satisfies PedidoMotor);
        // Worker que morre no meio: depois de 20 s, calcula aqui.
        setTimeout(() => {
          if (!pendentes.has(id)) return;
          pendentes.delete(id);
          ok(aqui(origem, destino, acessivel));
        }, 20000);
      });
    },
    dentroDoCampus: local.dentroDoCampus,
    predioEm: local.predioEm,
  };
}
