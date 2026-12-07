/* Ponte tipada entre o chat e o motor existente. O GPS das rotas internas fica no navegador. */
import type {Alvo, ResultadoRota, Rota} from './rotas.ts';
import type {LngLat} from '../shared/tipos.ts';
import {montarHashRota} from './rotavista.ts';

export interface LocalRag {
  predio_id: string; predio: string; ambiente_id: string; nome: string;
  andar: number; andar_nome: string; categoria: string; fonte_n: number;
}
export interface PlanoNavegacao {
  operacao: 'listar' | 'contar' | 'proximidade' | 'rota'; locais: LocalRag[]; total: number; acessivel: boolean;
}
export interface EscolhasNavegacao {origem?: string; destino?: string; andar?: string}
export interface OpcaoOrigem {chave: string; rotulo: string; predio: string}
export interface ResolucaoNavegacao {
  texto: string; acoes?: {url: string; rotulo: string}[];
  pendencia?: {tipo: 'origem' | 'destino' | 'andar'; opcoes: {chave: string; rotulo: string}[]};
}
interface MapaNavegacao {
  existe(local: LocalRag): boolean;
  origens(): OpcaoOrigem[];
  andares(predio: string): {nivel: number; nome: string}[];
  gps(): Promise<{ponto: LngLat; precisao: number; instante: number} | null>;
  dentroDoCampus(p: LngLat): boolean;
  predioEm(p: LngLat): {id: string; nome: string; aoArLivre?: boolean} | null;
  rota(origem: Alvo, destino: Alvo, acessivel: boolean): Promise<ResultadoRota | null>;
  exibir(origem: Alvo, destino: Alvo, rota: Rota, acessivel: boolean): void;
}
let mapa: MapaNavegacao | null = null;
// Só a escolha fica em memória nesta página. Coordenadas não entram no histórico do chat.
// O modo GPS consulta o leitor compartilhado, que renova posições com mais de 30 s.
let origemDaConversa: string | undefined;
let andarDaConversa: {predio: string; nivel: number} | undefined;
export const ORIGEM_GPS = '__gps__';
export function registrarNavegacaoChat(adaptador: MapaNavegacao) { mapa = adaptador; }
export function limparOrigemNavegacaoChat() { origemDaConversa = undefined; andarDaConversa = undefined; }

/** Minutos a pé entre dois pontos, sem mostrar a rota (cartão "seu dia"). null sem mapa, sem
    caminho completo ou se o cálculo passar de `limiteMs`. */
export async function minutosAPe(origem: Alvo, destino: Alvo, limiteMs = 6000): Promise<number | null> {
  if (!mapa) return null;
  const tempo = new Promise<null>((ok) => setTimeout(() => ok(null), limiteMs));
  try {
    const r = await Promise.race([mapa.rota(origem, destino, false), tempo]);
    return r && !('erro' in r) && !r.semAcesso && r.linhas.length ? Math.max(1, Math.round(r.minutos)) : null;
  } catch { return null; }
}
const chave = (l: LocalRag) => `${l.predio_id}/${l.ambiente_id}`;
const alvo = (l: LocalRag): Alvo => ({tipo: 'sala', predio: l.predio_id, id: l.ambiente_id, nome: l.nome});
const referencia = (l: LocalRag) => `**${l.nome}**, ${l.andar_nome} da ${l.predio} (${l.ambiente_id}) [${l.fonte_n}]`;

export async function resolverNavegacao(plano: PlanoNavegacao, escolhas: EscolhasNavegacao = {}): Promise<ResolucaoNavegacao> {
  if (!mapa) return {texto: 'O mapa ainda está carregando. Aguarde e envie a pergunta novamente.'};
  const locais = plano.locais.filter((l) => mapa!.existe(l));
  if (!locais.length) return {texto: 'Não encontrei um destino compatível entre as fichas e o mapa atual. Informe o prédio e o nome do ambiente.'};
  // Uma versão diferente do mapa não pode produzir um "mais perto" incompleto.
  if (plano.operacao === 'proximidade' && locais.length !== plano.locais.length) {
    return {texto: 'Alguns ambientes do inventário não correspondem ao mapa atual. Não consigo comparar todos os caminhos até a equipe sincronizar os mapas.'};
  }
  if (plano.operacao === 'listar') {
    return {texto: locais.slice(0, 10).map((l) => `- ${referencia(l)}.`).join('\n')
      + (locais.length > 10 ? `\nMostrando 10 de ${locais.length} ambientes.` : ''),
      acoes: locais.slice(0, 10).flatMap((l) => [
        {rotulo: `Ver ${l.nome} no mapa`, url: `/#${chave(l)}`},
        {rotulo: `Como chegar a ${l.nome}`, url: `/#${montarHashRota('', chave(l), plano.acessivel)}`},
      ])};
  }
  let candidatos = locais;
  if (escolhas.destino) candidatos = locais.filter((l) => chave(l) === escolhas.destino);
  if (!candidatos.length) return {texto: 'Esse destino não faz parte dos ambientes encontrados.'};
  if (plano.operacao === 'rota' && candidatos.length > 1) {
    return {texto: 'Encontrei mais de um ambiente com esse nome. Para qual deles você quer ir?',
      pendencia: {tipo: 'destino', opcoes: candidatos.map((l) => ({chave: chave(l), rotulo: `${l.nome} — ${l.predio}, ${l.andar_nome}`}))}};
  }
  const origens = mapa.origens();
  let origem: Alvo | null = null;
  let filtroPredio: string | null = null;
  let opcoesAndar: {chave: string; rotulo: string}[] = [];
  let avisoGps = '';
  let motivo = 'De onde você vai sair? Toque em **Usar minha localização** abaixo para autorizar o GPS, ou escolha o prédio, andar e ambiente. Depois eu comparo os caminhos e traço a rota.';
  const origemEscolhida = escolhas.origem ?? origemDaConversa;
  if (origemEscolhida && origemEscolhida !== ORIGEM_GPS) {
    const o = origens.find((o) => o.chave === origemEscolhida);
    if (o) {
      const [predio, id] = o.chave.split('/');
      origem = {tipo: 'sala', predio, id, nome: o.rotulo};
      andarDaConversa = undefined;
    }
  } else if (origemEscolhida === ORIGEM_GPS) {
    const gps = await mapa.gps();
    if (gps && Date.now() - gps.instante >= 0 && Date.now() - gps.instante <= 30000 && mapa.dentroDoCampus(gps.ponto)) {
      if (Number.isFinite(gps.precisao) && gps.precisao > 35) {
        avisoGps = `\nO GPS informa uma precisão aproximada de ${Math.round(gps.precisao)} m. A rota parte do mesmo ponto indicado no mapa.`;
      }
      const predio = mapa.predioEm(gps.ponto);
      // Praças com planta (como os containers) não têm ambiguidade de andar.
      // Seu contorno serve ao mapa, mas a origem continua sendo o ponto do GPS.
      if (predio && !predio.aoArLivre) {
        filtroPredio = predio.id;
        const andares = mapa.andares(predio.id);
        opcoesAndar = andares.map((a) => ({chave: `${predio.id}/${a.nivel}`, rotulo: a.nome}));
        const escolhido = andares.find((a) => escolhas.andar
          ? escolhas.andar === `${predio.id}/${a.nivel}`
          : andarDaConversa?.predio === predio.id && andarDaConversa.nivel === a.nivel);
        if (escolhido) {
          andarDaConversa = {predio: predio.id, nivel: escolhido.nivel};
          origem = {tipo: 'ponto', lngLat: gps.ponto, predio: predio.id, andar: escolhido.nivel, nome: 'Sua localização'};
          avisoGps += `\nAndar informado: **${escolhido.nome}** da ${predio.nome}. O GPS não mede o andar.`;
        }
        motivo = `O GPS aponta para a ${predio.nome}, mas não identifica o andar. Selecione em qual andar você está; a rota será calculada em seguida.`;
      } else {
        andarDaConversa = undefined;
        origem = {tipo: 'ponto', lngLat: gps.ponto, nome: 'Sua localização'};
      }
    } else if (gps && !mapa.dentroDoCampus(gps.ponto)) {
      motivo = 'Sua posição está fora do campus. Escolha um ponto de partida dentro dele.';
    } else {
      motivo = 'Não consegui obter uma leitura atual do GPS. Confira a permissão de localização e tente novamente, ou escolha uma origem abaixo.';
    }
  }
  if (!origem) {
    if (filtroPredio && opcoesAndar.length) {
      origemDaConversa = ORIGEM_GPS;
      return {texto: motivo, pendencia: {tipo: 'andar', opcoes: opcoesAndar}};
    }
    origemDaConversa = undefined;
    andarDaConversa = undefined;
    return {texto: motivo, pendencia: {tipo: 'origem',
      opcoes: origens.filter((o) => !filtroPredio || o.predio === filtroPredio).map(({chave, rotulo}) => ({chave, rotulo}))}};
  }
  origemDaConversa = origemEscolhida;
  if (candidatos.length > 80) return {texto: 'Há muitos destinos para comparar de uma vez. Informe o tipo de ambiente ou um prédio.'};
  const resultados = await Promise.all(candidatos.map(async (local) => {
    const destino = alvo(local);
    const rota = await mapa!.rota(origem!, destino, plano.acessivel);
    return {local, destino, rota};
  }));
  const completas = resultados.filter((r): r is typeof r & {rota: Rota} =>
    r.rota !== null && !('erro' in r.rota) && !r.rota.semAcesso && r.rota.linhas.length > 0);
  completas.sort((a, b) => a.rota.metros - b.rota.metros || chave(a.local).localeCompare(chave(b.local)));
  const melhor = completas[0];
  if (!melhor) return {texto: 'Não encontrei um caminho completo nas plantas para essa origem e esses destinos. Escolha outro ponto de partida ou confira o mapa.'};
  // Uma rota com erro/tempo esgotado não prova que o destino seja mais distante.
  const incompletas = resultados.filter((r) => !r.rota || 'erro' in r.rota || r.rota.semAcesso);
  const ressalva = incompletas.length ? '\nNão foi possível comparar todos os destinos; esta é a menor entre as rotas completas calculadas.' : '';
  const inicio = plano.operacao === 'proximidade' ? 'A opção com menor percurso entre as rotas calculadas é ' : 'O caminho é até ';
  const origemCodigo = origem.tipo === 'sala' ? `${origem.predio}/${origem.id}` : '';
  mapa.exibir(origem, melhor.destino, melhor.rota, plano.acessivel);
  return {texto: `${inicio}${referencia(melhor.local)}.\n\nPercurso de aproximadamente **${melhor.rota.metros} m**, cerca de **${melhor.rota.minutos} min** a pé.`
      + (origem.tipo === 'sala' ? `\nSaída: **${origem.nome}**.` : '\nSaída: sua localização atual no mapa.')
      + (plano.acessivel ? ' Opção sem escadas conforme as plantas; não confirma o funcionamento do elevador.' : '') + avisoGps + ressalva,
    acoes: [{rotulo: 'Ver rota no mapa', url: `/#${montarHashRota(origemCodigo, chave(melhor.local), plano.acessivel)}`} ]};
}
