/* Chão do campus em 3D a partir de assets/data/chao.geojson (scripts/campus_chao.py).
   Polígonos de cobertura do solo vão direto para uma camada 'fill'; árvores, postes,
   bancos, guarita, pontos de ônibus e pergolados solares viram peças extrudadas aqui,
   para o arquivo continuar pequeno. Medidas em metros, aproximadas. */
import type {Anel, Colecao, Feicao, LngLat, Props} from '../shared/tipos.ts';
import {pecasDeObra} from './obras3d.ts';

// Tons calmos: a variação fica nos gramados perto dos prédios, não no cerrado.
export const COR_CHAO: Record<string, string> = {
  // Um tom só para todo chão verde (grama, mata e entorno): só o barro e os pisos se destacam.
  fundo: '#a4b47e', lote: '#a4b47e', mata: '#a4b47e', grama: '#a4b47e', canteiro: '#94ad6c',
  asfalto: '#5b5f64', calcada: '#d8d4ca', branca: '#f1f1ec', amarela: '#e6bf3a', barro: '#b97f5a', brita: '#bdb7aa',
};

function conversor([lon, lat]: LngLat): (dx: number, dy: number) => LngLat {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110574;
  return (dx: number, dy: number): LngLat => [lon + dx / kx, lat + dy / ky];
}

function circulo(centro: LngLat, raio: number, lados = 8, giro = 0): Anel {
  const p = conversor(centro);
  const anel: Anel = [];
  for (let i = 0; i <= lados; i++) {
    const a = giro + (i % lados) * 2 * Math.PI / lados;
    anel.push(p(raio * Math.cos(a), raio * Math.sin(a)));
  }
  return anel;
}

function retangulo(centro: LngLat, larg: number, comp: number, rumoGraus = 0, dx = 0, dy = 0): Anel {
  const p = conversor(centro);
  const a = (rumoGraus * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const canto = (x: number, y: number) => { const X = x + dx, Y = y + dy; return p(X * c - Y * s, X * s + Y * c); };
  const w = larg / 2, h = comp / 2;
  const anel = [canto(-w, -h), canto(w, -h), canto(w, h), canto(-w, h)];
  return [...anel, anel[0]];
}

// Pseudoaleatório estável por posição: a mesma árvore sai sempre igual.
function semente(lon: number, lat: number): number {
  const x = Math.sin(lon * 12.9898e3 + lat * 78.233e3) * 43758.5453;
  return x - Math.floor(x);
}

// Frota típica: branco, prata, cinza e preto dominam; vermelho e azul são minoria.
const CARROS = ['#ecebe7', '#e6e5e1', '#b8bbbe', '#b0b3b6', '#7a7e83', '#2a2d32', '#33363b', '#ecebe7', '#8e2a26', '#26446e'];
const COPAS = ['#4f6b33', '#5d7a3a', '#47622f', '#6a8240', '#576f36'];

type Adicionar = (anel: Anel, base: number, topo: number, cor: string, tipo: string, extras?: Props) => void;

function pergolaIntercalada(f: Feicao, add: Adicionar): void {
  const [a,b,,d] = f.geometry.coordinates[0] as Anel;
  const kx=111320*Math.cos(a[1]*Math.PI/180), ky=110574;
  const distancia=(p: LngLat,q: LngLat)=>Math.hypot((p[0]-q[0])*kx,(p[1]-q[1])*ky);
  // A seta da equipe acompanha A→B: o lado maior de cada módulo segue esse eixo.
  const L=distancia(a,b), ux=(b[0]-a[0])*kx/L, uy=(b[1]-a[1])*ky/L;
  const lado=Math.sign((d[0]-a[0])*kx*(-uy)+(d[1]-a[1])*ky*ux);
  const vx=-uy*lado, vy=ux*lado;
  const D=(d[0]-a[0])*kx*vx+(d[1]-a[1])*ky*vy;
  const ponto=(x: number,y: number): LngLat=>[a[0]+(ux*x+vx*y)/kx,a[1]+(uy*x+vy*y)/ky];
  const bloco=(x0: number,y0: number,x1: number,y1: number,base: number,topo: number,cor: string,tipo='pergola',extras: Props={})=>add(
    [ponto(x0,y0),ponto(x1,y0),ponto(x1,y1),ponto(x0,y1),ponto(x0,y0)],base,topo,cor,tipo,
    {modelo_id:'praca-solar-intercalada',...extras});
  const metal='#88614e', h=f.properties.altura_m || 3.2;
  const espessura=f.properties.espessura_cobertura_m || .5;
  const declive=Math.tan((f.properties.inclinacao_graus || 4)*Math.PI/180);
  const cota=(x: number)=>h+declive*x;
  // Toda a cobertura acompanha um único plano, inclusive vigas e molduras.
  const inclinado=(x0: number,y0: number,x1: number,y1: number,baixo: number,alto: number,cor: string,tipo: string,extras: Props={})=>{
    const n=Math.max(1,Math.ceil((x1-x0)/1.0));   // 1 m: degrau de 7 cm na inclinação de 4° (antes 18 cm, 6x mais peças)
    for (let k=0;k<n;k++) {
      const a=x0+(x1-x0)*k/n,b=x0+(x1-x0)*(k+1)/n,z=cota((a+b)/2);
      bloco(a,y0,b,y1,z+baixo,z+alto,cor,tipo,extras);
    }
  };
  for (const y of [.12,D-.12]) inclinado(.03,y-.12,L-.03,y+.12,.1-espessura,.1,metal,'pergola-viga');
  for (const x of [.12,L-.12]) inclinado(x-.12,.03,x+.12,D-.03,.1-espessura,.1,metal,'pergola-viga');
  const rows=f.properties.fileiras || 10, cols=f.properties.modulos_por_fileira || 5;
  const passoY=(D-.7)/rows, passoX=(L-.7)/(cols+.5);
  const largura=passoX*.78, profundidade=passoY*(f.properties.profundidade_relativa || .5);
  // Faixas contínuas e largas ocupam os intervalos entre as fileiras.
  // A espessura aparece na vista lateral; não são hastes ligadas a cada módulo.
  const vao=passoY-profundidade;
  for (let j=0;j<=rows;j++) {
    const centro=.35+j*passoY;
    const y0=Math.max(.03,centro-vao/2),y1=Math.min(D-.03,centro+vao/2);
    if(y1>y0) {
      inclinado(.03,y0,L-.03,y1,.1-espessura,.1,metal,'pergola-faixa-cobertura',{faixa:j});
      // A faixa dobra nas duas extremidades: mesma largura e profundidade,
      // formando um pórtico contínuo até o solo, sem hastes finas adicionais.
      for (const [x0,x1,lado] of [[.03,.03+espessura,'a'],[L-.03-espessura,L-.03,'b']] as [number, number, string][])
        bloco(x0,y0,x1,y1,0,cota(x1)+.12-espessura,metal,'pergola-portico',{faixa:j,lado});
    }
  }
  for (let j=0;j<rows;j++) {
    const y=.35+(j+.5)*passoY;
    const inicio=(L-((cols-1)*passoX+largura))/2+(j%2?.25:-.25)*passoX;
    for (let i=0;i<cols;i++) {
      const x=inicio+i*passoX, y0=y-profundidade/2, y1=y+profundidade/2;
      const id={modulo_id:`${j}-${i}`,fileira:j,coluna:i};
      // Só o módulo (a moldura à parte dobrava as peças e quase não aparece).
      inclinado(x,y0,x+largura,y1,.1,.18,'#536f87','painel-solar',id);
    }
  }
}

export function pecasDoChao(chao: Colecao): Colecao {
  const pecas: Feicao[] = [];
  const add: Adicionar = (anel, base, topo, cor, tipo, extras={}) => pecas.push({type: 'Feature',
    properties: {base_m: base, altura_m: topo, cor_hex: cor, tipo, ...extras},
    geometry: {type: 'Polygon', coordinates: [anel]}});
  for (const f of chao.features) {
    const p = f.properties;
    const c = f.geometry.coordinates;
    if (p.tipo.endsWith('_obra')) {
      pecas.push(...pecasDeObra(f));
      continue;
    }
    if (p.tipo === 'alambrado' && f.geometry.type === 'LineString') {
      // Tela de alambrado: postes a cada ~3 m, três travessas e a tela (faixa fina) entre postes;
      // refletor nos cantos. Cada trecho é uma peça curta (acompanha o relevo).
      const h = p.altura_m || 4;
      const kx = 111320 * Math.cos(c[0][1] * Math.PI / 180), ky = 110574;
      for (let i = 1; i < c.length; i++) {
        const a = c[i - 1], b = c[i];
        const L = Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * ky), n = Math.max(1, Math.round(L / 3));
        const rumo = Math.atan2((b[0] - a[0]) * kx, (b[1] - a[1]) * ky) * 180 / Math.PI;
        add(circulo(a, 0.25, 6), 0, h + 2.5, '#8d9499', 'alambrado');
        add(retangulo(a, 0.8, 0.4, rumo), h + 2.3, h + 2.6, '#e9e6d8', 'alambrado');
        for (let k = 0; k < n; k++) {
          const p0: LngLat = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n];
          const pm: LngLat = [a[0] + (b[0] - a[0]) * (k + .5) / n, a[1] + (b[1] - a[1]) * (k + .5) / n];
          add(circulo(p0, 0.05, 5), 0, h, '#8d9499', 'alambrado');
          add(retangulo(pm, 0.03, L / n, rumo + 90), 0.1, h, '#6f8c7a', 'alambrado');
          for (const z of [0.1, h / 2, h - 0.06]) add(retangulo(pm, 0.06, L / n, rumo + 90), z, z + 0.06, '#8d9499', 'alambrado');
        }
      }
      continue;
    }
    if (p.tipo === 'arvore') {
      const r = Math.max(1.2, p.raio_m);
      const s = semente(c[0], c[1]);
      const h = 2.6 + r * 1.15 + s * 1.5;     // cerrado: árvores baixas e copa larga
      const cor = COPAS[Math.floor(s * COPAS.length)];
      // Tronco e uma copa (a copa de cima à parte somava mais 1.100 peças no campus).
      add(circulo(c, 0.12 + r * 0.03, 5), 0, h * 0.5, '#6b5844', 'tronco');
      add(circulo(c, r, 8, s), h * 0.45, h, cor, 'copa');
    } else if (p.tipo === 'carro') {
      // Carroceria, cabine e vidros; rumo = direção da frente da vaga.
      const r = p.rumo || 0;
      const cor = CARROS[Math.floor(semente(c[0], c[1]) * CARROS.length)];
      add(retangulo(c, 1.75, 4.3, r - 90), 0.2, 0.85, cor, 'carro');
      // Cabine escura (lê como vidro): duas peças por carro em vez de três.
      add(retangulo(c, 1.55, 2.2, r - 90, 0, -0.2), 0.85, 1.38, '#3a4650', 'carro');
    } else if (p.tipo === 'poste') {
      // Nos pátios, a planta já desenha a luminária própria (cuia ou dois globos).
      // O ponto fica no chão apenas para a iluminação, sem outro poste sobreposto.
      if (p.desenhado === false) continue;
      add(circulo(c, 0.07, 6), 0, 6.5, '#5a6166', 'poste');
      add(retangulo(c, 0.35, 0.7, 0, 0, 0.3), 6.3, 6.5, '#e9e6d8', 'poste');
    } else if (p.tipo === 'banco') {
      const r = p.rumo || 0;
      add(retangulo(c, 1.8, 0.45, r + 90), 0.42, 0.5, '#8a6a4a', 'banco');
      add(retangulo(c, 0.1, 0.4, r + 90, -0.75), 0, 0.42, '#5f6467', 'banco');
      add(retangulo(c, 0.1, 0.4, r + 90, 0.75), 0, 0.42, '#5f6467', 'banco');
    } else if (p.tipo === 'guarita') {
      // Entrada norte (foto da equipe): cancela atravessando a via, cabine branca com janela e
      // faixa azul ao lado, totem azul "Campus UnB Gama" do outro lado e cerca verde na divisa.
      // Referencial local: x ao longo da via, y atravessando; rumo = direção da via.
      const r = p.rumo_via || 0;
      const meia = (p.largura_via || 6) / 2;
      const b = (larg: number, comp: number, dx: number, dy: number, base: number, topo: number, cor: string, tipo = 'guarita') => add(retangulo(c, larg, comp, r, dx, dy), base, topo, cor, tipo);
      const sinal = p.lado_cabine || -1;
      const lado = sinal * (p.afastamento_cabine_m || meia + 2.2);
      b(2.6, 2.6, 0, lado, 0, 2.8, '#f1f1ee');
      b(2.66, 2.66, 0, lado, 1.0, 1.9, '#3e5566');
      b(2.66, 2.66, 0, lado, 2.2, 2.55, '#1f4e9c');
      b(3.3, 3.3, 0, lado, 2.8, 3.0, '#e9e9e5');
      b(0.35, 0.35, 0, sinal * (meia + .4), 0, 1.0, '#e2c341', 'cancela');
      for (let i = 0; i < 6; i++) {
        const y = -meia + (i + .5) * (2 * meia) / 6;
        b(0.1, (2 * meia) / 6, 0, y, 0.9, 1.0, i % 2 ? '#ffffff' : '#c8332b', 'cancela');
      }
      const totem = sinal * (meia + 2.0);
      b(0.5, 1.3, 1.5, totem, 0, 6.5, '#1f4e9c', 'totem');
      b(0.55, 1.35, 1.5, totem, 6.5, 7.2, '#f1f1ee', 'totem');
      b(0.52, 0.25, 1.5, totem - sinal * .4, 5.2, 6.2, '#f1f1ee', 'totem');
      // Cerca verde na divisa: paralela à via, atrás da cabine, de 25 m antes a 12 m depois.
      const yc = lado + sinal * 2.5, x0 = -25, x1 = 12;
      const n = Math.round((x1 - x0) / 2.5);
      for (let i = 0; i <= n; i++) b(0.08, 0.08, x0 + (x1 - x0) * i / n, yc, 0, 1.8, '#3f8a4f', 'cerca');
      b(x1 - x0, 0.05, (x0 + x1) / 2, yc, 0.85, 0.92, '#3f8a4f', 'cerca');
      b(x1 - x0, 0.05, (x0 + x1) / 2, yc, 1.72, 1.8, '#3f8a4f', 'cerca');
    } else if (p.tipo === 'mesa_colorida') {
      // Mesa quadrada de concreto pintado com quatro bancos de cores diferentes, sobre um
      // quadrado de intertravado (vídeos: jardim entre os containers).
      const r = p.rumo || 0, cor = p.cor || '#f2c62f';
      add(retangulo(c, 2.6, 2.6, r), 0, 0.04, '#c9c4b8', 'mesa');
      add(retangulo(c, 0.18, 0.18, r), 0, 0.72, cor, 'mesa');
      add(retangulo(c, 0.9, 0.9, r), 0.66, 0.76, cor, 'mesa');
      const bancos = ['#2f6fa8', '#ef7d2b', '#f2c62f', '#c94fb0'];
      [[0, 0.85], [0.85, 0], [0, -0.85], [-0.85, 0]].forEach(([dx, dy], i) => {
        add(retangulo(c, 0.12, 0.12, r, dx, dy), 0, 0.42, bancos[i], 'mesa');
        add(retangulo(c, 0.38, 0.38, r, dx, dy), 0.38, 0.45, bancos[i], 'mesa');
      });
    } else if (p.tipo === 'totem') {
      // Totem azul da UnB (placa vertical com o nome do prédio), base cinza.
      const r = p.rumo || 0;
      add(retangulo(c, 0.9, 0.5, r), 0, 0.15, '#9aa0a3', 'totem');
      add(retangulo(c, 0.7, 0.3, r), 0.15, 3.2, '#1f4e9c', 'totem');
      add(retangulo(c, 0.72, 0.32, r), 2.7, 2.95, '#f1f1ee', 'totem');
    } else if (p.tipo === 'placa') {
      // Placa em poste: chapa da cor da placa a ~2 m, poste cinza.
      const r = p.rumo || 0, lg = p.largura_m || 0.5, hp = p.altura_placa_m || 0.6;
      add(circulo(c, 0.04, 6), 0, 1.6 + hp, '#6a6f73', 'placa');
      add(retangulo(c, lg, 0.05, r, 0, 0.05), 1.6, 1.6 + hp, p.cor || '#ffffff', 'placa');
    } else if (p.tipo === 'banco_concreto') {
      const r = p.rumo || 0;
      add(retangulo(c, p.largura_m || 1.8, p.profundidade_m || .45, r + 90),
        0, p.altura_m || .45, p.cor || '#cfcac0', 'banco');
    } else if (p.tipo === 'ponto_onibus') {
      add(retangulo(c, 4.5, 1.6), 2.4, 2.55, '#7c8a96', 'abrigo');
      add(retangulo(c, 0.12, 0.12, 0, -2.1, 0.6), 0, 2.4, '#5f6467', 'abrigo');
      add(retangulo(c, 0.12, 0.12, 0, 2.1, 0.6), 0, 2.4, '#5f6467', 'abrigo');
      add(retangulo(c, 4.4, 0.06, 0, 0, 0.75), 0.3, 2.3, '#a9c3d0', 'abrigo');
      add(retangulo(c, 3.6, 0.45, 0, 0, 0.4), 0.42, 0.5, '#8a6a4a', 'abrigo');
    }
  }
  // Pergolados solares: pilares nos cantos, vigas e módulos inclinados em faixas.
  for (const f of chao.features.filter((x) => x.properties.tipo === 'pergola_solar')) {
    if (f.properties.modelo === 'intercalado') {
      pergolaIntercalada(f, add);
      continue;
    }
    const anel = f.geometry.coordinates[0];
    for (const v of (anel as Anel).slice(0, -1)) add(circulo(v, 0.15, 6), 0, 3.2, '#6e4a36', 'pergola');
    pecas.push({type: 'Feature', properties: {base_m: 3.2, altura_m: 3.35, cor_hex: '#7a5340', tipo: 'pergola'}, geometry: f.geometry});
    pecas.push({type: 'Feature', properties: {base_m: 3.35, altura_m: 3.5, cor_hex: '#2c4262', tipo: 'pergola'}, geometry: f.geometry});
  }
  return {type: 'FeatureCollection', features: pecas};
}

