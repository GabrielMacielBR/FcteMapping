/* Configurações do mapa do campus: tudo que dá para ligar, desligar e testar num lugar só.
   - Aparência: tema (automático/claro/escuro) e animação de abertura.
   - Tempo e hora: o mapa reage ao tempo? simular hora, tempo e estação; efeitos na tela
     (chuva, neblina, relâmpago) e postes piscando.
   - Elementos da tela: Milton, botão do tempo, nomes dos prédios, botão Coletar e interior
     dos prédios ao aproximar.
   Cada escolha fica no aparelho (localStorage) e vale na hora. */

import {$} from '../shared/dom.ts';
import {chaveMotorMapa, motorMapa} from '../shared/motor-mapa.ts';

const ler = (k: string, padrao: string): string => { try { const v = localStorage.getItem(k); return v === null ? padrao : v; } catch { return padrao; } };
const gravar = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* sem armazenamento: vale só agora */ } };

// Elementos da tela: classe no <body> esconde cada um. Coletar começa escondido (fica aqui).
const ELEMENTOS = [
  {chave: 'tela-milton', rotulo: 'Botão do guia (seu pet)', dica: 'O assistente continua no painel e na busca', classe: 'sem-milton', padrao: 'sim'},
  {chave: 'tela-clima', rotulo: 'Botão do tempo', dica: 'Temperatura e previsão no canto do mapa', classe: 'sem-clima-chip', padrao: 'sim'},
  {chave: 'tela-rotulos', rotulo: 'Nomes dos prédios', dica: 'Badges com o ícone de cada prédio', classe: 'sem-rotulos', padrao: 'sim'},
  {chave: 'tela-coletar', rotulo: 'Botão Coletar', dica: 'Atalho para a coleta de fotos e dados', classe: 'sem-coletar', padrao: 'nao'},
];
for (const e of ELEMENTOS) document.body.classList.toggle(e.classe, ler(e.chave, e.padrao) !== 'sim');

const SIMULACOES: [string, string][] = [['', 'Real'], ['limpo', 'Limpo'], ['nublado', 'Nublado'], ['garoa', 'Garoa'], ['chuva', 'Chuva'], ['tempestade', 'Tempestade'], ['neblina', 'Neblina']];
const hhmm = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

const painel = document.createElement('section');
painel.id = 'config-painel';
painel.className = 'cf-painel';
painel.hidden = true;
painel.setAttribute('role', 'dialog');
painel.setAttribute('aria-labelledby', 'cf-titulo');
document.body.append(painel);

function chave(id: string, rotulo: string, dica: string, ligado: boolean): string {
  return `<label class="cf-chave"><input id="${id}" type="checkbox" ${ligado ? 'checked' : ''}>
    <span><strong>${rotulo}</strong>${dica ? `<small>${dica}</small>` : ''}</span></label>`;
}

function grupo(nome: string, opcoes: [string, string][], atual: string | null | undefined, attr: string): string {
  return `<div class="cf-grupo" role="group" aria-label="${nome}">${opcoes.map(([v, r]) =>
    `<button type="button" ${attr}="${v}" aria-pressed="${String((atual || '') === v)}">${r}</button>`).join('')}</div>`;
}

function desenhar() {
  const clima = window.climaFcte;
  const sim: {clima?: string | null; hora?: Date | null; estacao?: string | null} = clima?.simulacao || {};
  const tema = window.temaFcte?.preferencia() || 'auto';
  const horaSim = sim.hora ? sim.hora.getHours() + sim.hora.getMinutes() / 60
    : Number(new Date().toLocaleString('en-US', {hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo'})) % 24;
  const interiores = $('interiores')?.getAttribute('aria-pressed') !== 'false';
  painel.innerHTML = `
    <header class="cf-topo">
      <h2 id="cf-titulo">Configurações</h2>
      <button class="cf-fechar" type="button" aria-label="Fechar as configurações"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </header>
    <div class="cf-corpo">
      <a class="cf-coletar" href="/coleta"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.4"/></svg>
        <span><strong>Coletar fotos e dados</strong><small>Fotografe e registre um ambiente do campus</small></span></a>

      <h3>Motor do mapa</h3>
      ${grupo('Motor do mapa', [['maplibre', 'MapLibre'], ['three', 'Three.js']], motorMapa, 'data-motor')}
      <p class="cf-nota">A troca recarrega a página e fica salva neste navegador.</p>

      <h3>Aparência</h3>
      ${grupo('Tema', [['auto', 'Automático'], ['claro', 'Claro'], ['escuro', 'Escuro']], tema, 'data-tema')}
      ${chave('cf-intro', 'Animação de abertura', 'A câmera desce até o campus ao abrir', ler('sem-intro', window.modoLeveFcte ? 'sim' : 'nao') !== 'sim')}
      ${chave('cf-leve', 'Modo leve', 'Para celular mais fraco: menos detalhe e resolução menor (recarrega o mapa)', Boolean(window.modoLeveFcte))}

      <h3>Tempo e hora</h3>
      ${clima ? `
      ${chave('cf-reativo', 'O mapa reage ao tempo e à hora', 'Sol, noite com postes acesos, chuva, neblina e estação reais', clima.reativo)}
      ${chave('cf-efeitos', 'Chuva e neblina na tela', 'Gotas, névoa e relâmpagos por cima do mapa', clima.efeitos)}
      ${chave('cf-pisca', 'Postes piscando à noite', 'Alguns postes com lâmpada falhando, como no campus', clima.pisca)}
      <div class="cf-teste">
        <p class="cf-teste-tit">Testar outra hora, tempo e estação</p>
        <label class="cf-hora"><span>Hora: <strong id="cf-hora-txt">${hhmm(horaSim)}</strong></span>
          <input id="cf-hora" type="range" min="0" max="23.75" step="0.25" value="${horaSim.toFixed(2)}" aria-label="Hora simulada"></label>
        ${grupo('Tempo', SIMULACOES, sim.clima, 'data-clima')}
        ${grupo('Estação', [['', 'Estação real'], ['chuva', 'Chuvas'], ['seca', 'Seca']], sim.estacao, 'data-estacao')}
        <button type="button" class="cf-agora" ${sim.clima || sim.hora || sim.estacao ? '' : 'hidden'}>Voltar ao agora</button>
      </div>` : '<p class="cf-nota">O tempo ainda está carregando…</p>'}

      <h3>Elementos da tela</h3>
      ${ELEMENTOS.map((e) => chave(`cf-${e.chave}`, e.rotulo, e.dica, ler(e.chave, e.padrao) === 'sim')).join('')}
      ${chave('cf-interiores', 'Interior dos prédios ao aproximar', 'Desligado, aproximar mostra só o prédio por fora (mais leve)', interiores)}
    </div>`;

  painel.querySelector('.cf-fechar')!.addEventListener('click', () => abrir(false));
  const marcado = (e: Event) => (e.target as HTMLInputElement).checked;
  painel.querySelectorAll<HTMLButtonElement>('[data-motor]').forEach((botao) => botao.addEventListener('click', () => {
    const motor = botao.dataset.motor!;
    gravar(chaveMotorMapa, motor);
    if (motor === motorMapa) return;
    const destino = new URL(location.href);
    destino.searchParams.set('motor', motor);
    location.assign(destino.href);
  }));
  painel.querySelectorAll<HTMLElement>('[data-tema]').forEach((b) => b.addEventListener('click', () => {
    gravar('tema', b.dataset.tema!);
    window.temaFcte?.aplicar(b.dataset.tema);
    desenhar();
  }));
  $('cf-intro').addEventListener('change', (e) => gravar('sem-intro', marcado(e) ? 'nao' : 'sim'));
  $('cf-leve').addEventListener('change', (e) => { gravar('mapa-leve', marcado(e) ? 'sim' : 'nao'); location.reload(); });
  if (clima) {
    $('cf-reativo').addEventListener('change', (e) => clima.definirReativo(marcado(e)));
    $('cf-efeitos').addEventListener('change', (e) => clima.definirEfeitos(marcado(e)));
    $('cf-pisca').addEventListener('change', (e) => clima.definirPisca(marcado(e)));
    const faixa = $('cf-hora');
    const climaAtual = () => painel.querySelector<HTMLElement>('[data-clima][aria-pressed=true]')?.dataset.clima || null;
    faixa.addEventListener('input', () => { $('cf-hora-txt').textContent = hhmm(Number(faixa.value)); });
    faixa.addEventListener('change', () => { clima.simular(climaAtual(), hhmm(Number(faixa.value))); desenhar(); });
    painel.querySelectorAll<HTMLElement>('[data-clima]').forEach((b) => b.addEventListener('click', () => {
      clima.simular(b.dataset.clima || null, clima.simulacao.hora ? hhmm(Number(faixa.value)) : null);
      desenhar();
    }));
    painel.querySelectorAll<HTMLElement>('[data-estacao]').forEach((b) => b.addEventListener('click', () => { clima.definirEstacao(b.dataset.estacao || null); desenhar(); }));
    painel.querySelector('.cf-agora')!.addEventListener('click', () => { clima.definirEstacao(null); clima.simular(null, null); desenhar(); });
  }
  for (const e of ELEMENTOS) {
    $(`cf-${e.chave}`).addEventListener('change', (ev) => {
      gravar(e.chave, marcado(ev) ? 'sim' : 'nao');
      document.body.classList.toggle(e.classe, !marcado(ev));
    });
  }
  $('cf-interiores').addEventListener('change', (ev) => {
    const ligado = $('interiores')?.getAttribute('aria-pressed') !== 'false';
    if (ligado !== marcado(ev)) $('interiores')?.click();
  });
}

function abrir(sim: boolean): void {
  painel.hidden = !sim;
  $('config')?.setAttribute('aria-expanded', String(sim));
  document.body.classList.toggle('config-aberta', sim);
  if (sim) { desenhar(); painel.querySelector<HTMLElement>('.cf-fechar')?.focus(); } else $('config')?.focus({preventScroll: true});
}

$('config')?.addEventListener('click', () => abrir(Boolean(painel.hidden)));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !painel.hidden) abrir(false); });
document.addEventListener('pointerdown', (e) => {
  if (!painel.hidden && !painel.contains(e.target as Node) && !$('config')?.contains(e.target as Node)) abrir(false);
});
addEventListener('clima-pronto', () => { if (!painel.hidden) desenhar(); });
addEventListener('tema', () => { if (!painel.hidden) desenhar(); });
window.configFcte = {abrir: () => abrir(true)};
