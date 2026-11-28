/* Qual sala está aberta na folha do mapa. Os motores (mapa3d/interiores.ts e campus/campus.ts)
   marcam aqui ao abrir a ficha de uma sala; o React (app/telas/MapaExtras.tsx) lê para levar
   essa sala às telas Sala (12 · 73:7863) e Avaliar (11 · 59:5900). Sem isso, as telas
   caíam na sala de exemplo (I-9) para qualquer sala clicada. */
export interface SalaAberta {
  predio: string;        // id do prédio (ex.: "ued")
  codigo: string;        // id da sala na planta
  nome: string;          // "Sala I-9", "Laboratório de Hardware"...
  predioNome: string;    // "UED"
  andar: string;         // "Térreo", "1º andar"
  area: number | null;   // m²
  categoria: string;     // "Sala de aula", "Laboratório"...
}

const CHAVE = 'fcte-sala-aberta';

export function marcarSalaAberta(sala: SalaAberta | null): void {
  const v = document.getElementById('v-detalhe');
  if (!v) return;
  if (sala) v.dataset.sala = JSON.stringify(sala);
  else delete v.dataset.sala;
}

export function salaDoDetalhe(): SalaAberta | null {
  const bruto = document.getElementById('v-detalhe')?.dataset.sala;
  if (!bruto) return null;
  try { return JSON.parse(bruto) as SalaAberta; } catch { return null; }
}

/** Guarda a sala para a tela que abrir em seguida (sobrevive ao recarregar a página). */
export function lembrarSala(sala: SalaAberta): void {
  try { sessionStorage.setItem(CHAVE, JSON.stringify(sala)); } catch { /* ok */ }
}

/** A sala da rota `sala/<predio>/<codigo>` (ou `avaliar/aula/<predio>/<codigo>`), se for a lembrada. */
export function salaDaRota(predio?: string, codigo?: string): SalaAberta | null {
  if (!predio || !codigo) return null;
  try {
    const s = JSON.parse(sessionStorage.getItem(CHAVE) || 'null') as SalaAberta | null;
    if (s && s.predio === predio && s.codigo === codigo) return s;
  } catch { /* ok */ }
  return {predio, codigo, nome: codigo, predioNome: predio.toUpperCase(), andar: '', area: null, categoria: 'Sala'};
}

export const idDaSala = (s: SalaAberta) => `${s.predio}/${s.codigo}`;
