/* Cartão "Hoje no campus" (topo do mapa): o RU e os eventos da semana revezam no mesmo lugar,
   em vez de o evento flutuar como pino sobre o mapa. Troca a cada 6 s; para enquanto a pessoa
   está com o dedo, o mouse ou o foco no cartão. Sem evento, fica só o RU. */
import {imgFigma} from '../ui/figma-urls.ts';

export interface EventoTopo {id: string; titulo: string; local: string; inicio?: string; sigaa?: {semHora?: boolean; turno?: string | null}}

const TROCA_MS = 6000;
const ZONA = 'America/Sao_Paulo';
let relogio = 0;

function quando(inicio?: string, semHora = false, turno?: string | null): string {
  if (!inicio) return '';
  const d = new Date(inicio);
  if (Number.isNaN(d.getTime())) return '';
  const dia = (x: Date) => x.toLocaleDateString('sv-SE', {timeZone: ZONA});
  const hoje = new Date(), amanha = new Date(Date.now() + 864e5);
  const hora = d.toLocaleTimeString('pt-BR', {timeZone: ZONA, hour: '2-digit', minute: '2-digit'}).replace(':00', 'h').replace(':', 'h');
  // Evento do SIGAA sem hora marcada: o dia e o turno, nunca uma hora inventada.
  const resto = semHora ? (turno ? ` · ${turno.toLowerCase()}` : '') : ` ${hora}`;
  if (dia(d) === dia(hoje)) return `Hoje${resto}`;
  if (dia(d) === dia(amanha)) return `Amanhã${resto}`;
  const semana = d.toLocaleDateString('pt-BR', {timeZone: ZONA, weekday: 'short'}).replace('.', '');
  return `${semana.charAt(0).toUpperCase()}${semana.slice(1)}${resto}`;
}

export function mostrarEventosNoTopo(eventos: EventoTopo[], abrir: (destino: string) => void) {
  const ru = document.getElementById('ru-cartao');
  const ev = document.getElementById('evento-cartao') as HTMLAnchorElement | null;
  const cartao = document.getElementById('hoje-cartao');
  if (!ru || !ev || !cartao) return;
  clearInterval(relogio);
  const lista = [...eventos].sort((a, b) => (a.inicio || '').localeCompare(b.inicio || '')).slice(0, 5);
  if (!lista.length) { ev.hidden = true; ru.hidden = false; return; }
  document.getElementById('evento-cartao-ico')!.innerHTML = imgFigma('badges/evento', 30);
  let atual = -1;   // -1 = RU
  const mostrar = (i: number) => {
    atual = i;
    const naVez = i >= 0 ? lista[i] : null;
    ru.hidden = Boolean(naVez);
    ev.hidden = !naVez;
    if (!naVez) return;
    document.getElementById('evento-cartao-cab')!.textContent = naVez.titulo;
    const detalhe = [quando(naVez.inicio, Boolean(naVez.sigaa?.semHora), naVez.sigaa?.turno), naVez.local.split(/[·,]/)[0].trim()].filter(Boolean).join(' · ');
    document.getElementById('evento-cartao-itens')!.textContent = detalhe || 'Evento no campus';
    ev.href = `/?tela=eventos/${encodeURIComponent(naVez.id)}`;
    ev.setAttribute('aria-label', `Evento: ${naVez.titulo}${detalhe ? `, ${detalhe}` : ''}`);
    // entra deslizando de leve (mapa.css: .hoje-troca); sem animação com movimento reduzido
    ev.classList.remove('hoje-troca'); void ev.offsetWidth; ev.classList.add('hoje-troca');
  };
  ev.onclick = (e) => { e.preventDefault(); if (atual >= 0) abrir(`eventos/${lista[atual].id}`); };
  let pausado = false;
  const pausar = (v: boolean) => () => { pausado = v; };
  for (const [tipo, v] of [['pointerenter', true], ['pointerleave', false], ['focusin', true], ['focusout', false]] as const) {
    cartao.addEventListener(tipo, pausar(v));
  }
  // Ciclo: RU → evento 1 → RU → evento 2 … (o RU volta sempre, é o que mais se consulta)
  let proximo = 0;
  relogio = window.setInterval(() => {
    if (pausado || document.hidden) return;
    if (atual >= 0) { ru.classList.remove('hoje-troca'); void ru.offsetWidth; ru.classList.add('hoje-troca'); mostrar(-1); return; }
    mostrar(proximo);
    proximo = (proximo + 1) % lista.length;
  }, TROCA_MS);
}
