/* Canteiro ilustrativo em peças simples: mureta, sinalização, equipe e máquinas.
   Coordenadas e dimensões ficam em config/campus_obras.json. Sem modelos externos. */
import type {Anel, Feicao, LngLat} from '../shared/tipos.ts';

export function pecasDeObra(f: Feicao): Feicao[] {
  const p=f.properties, pecas: Feicao[]=[];
  const origem=(f.geometry.type==='Point' ? f.geometry.coordinates : f.geometry.coordinates[0]) as LngLat;
  const kx=111320*Math.cos(origem[1]*Math.PI/180), ky=110574;
  const ponto=(x: number,y: number): LngLat=>[origem[0]+x/kx,origem[1]+y/ky];
  const add=(anel: Anel,base: number,topo: number,cor: string)=>pecas.push({type:'Feature',
    properties:{tipo:p.tipo,obra_id:p.obra_id,base_m:base,altura_m:topo,cor_hex:cor},
    geometry:{type:'Polygon',coordinates:[anel]}});
  const r=(p.rumo || 0)*Math.PI/180;
  const local=(x: number,y: number): LngLat=>ponto(x*Math.cos(r)-y*Math.sin(r),x*Math.sin(r)+y*Math.cos(r));
  const bloco=(x: number,y: number,w: number,d: number,base: number,topo: number,cor: string)=>{
    const a: Anel=[local(x-w/2,y-d/2),local(x+w/2,y-d/2),local(x+w/2,y+d/2),local(x-w/2,y+d/2)];
    add([...a,a[0]],base,topo,cor);
  };
  const redondo=(x: number,y: number,raio: number,base: number,topo: number,cor: string)=>{
    const a: Anel=[];
    for(let i=0;i<=10;i++)a.push(local(x+raio*Math.cos(i*2*Math.PI/10),y+raio*Math.sin(i*2*Math.PI/10)));
    add(a,base,topo,cor);
  };
  const amarelo='#edb92d', laranja='#ed792e', metal='#40484b', concreto='#cbc4b4';
  if(p.tipo==='mureta_obra') {
    const coords=f.geometry.coordinates as LngLat[], h=p.altura_m || 1.1, esp=p.espessura_m || .28;
    for(let i=1;i<coords.length;i++) {
      const a=coords[i-1], b=coords[i], dx=(b[0]-a[0])*kx,dy=(b[1]-a[1])*ky,L=Math.hypot(dx,dy);
      if(L<.01)continue;
      const nx=-dy/L*esp/2,ny=dx/L*esp/2;
      const ring: Anel=[[a[0]+nx/kx,a[1]+ny/ky],[b[0]+nx/kx,b[1]+ny/ky],
        [b[0]-nx/kx,b[1]-ny/ky],[a[0]-nx/kx,a[1]-ny/ky],[a[0]+nx/kx,a[1]+ny/ky]];
      add(ring,0,h,concreto);add(ring,h,h+.08,'#dfb75b');
      // Pilaretes reforçam os cantos e tornam o muro legível de longe.
      const n=Math.max(1,Math.ceil(L/5));
      for(let j=0;j<n;j++) {
        const x=(a[0]-origem[0])*kx+dx*j/n,y=(a[1]-origem[1])*ky+dy*j/n;
        const anel: Anel=[ponto(x-.22,y-.22),ponto(x+.22,y-.22),ponto(x+.22,y+.22),ponto(x-.22,y+.22),ponto(x-.22,y-.22)];
        add(anel,0,h+.16,'#b4ad9d');
      }
    }
  } else if(p.tipo==='trabalhador_obra') {
    for(const x of [-.12,.12]) {
      bloco(x,.04,.17,.32,0,.16,'#292b2c');bloco(x,0,.15,.19,.16,.86,'#334f63');
    }
    bloco(0,0,.44,.28,.83,1.4,laranja);
    for(const x of [-.14,.14])bloco(x,.151,.045,.02,.9,1.38,'#e8e8b7');
    bloco(0,.152,.44,.02,1.08,1.14,'#e8e8b7');
    for(const x of [-.29,.29]) {
      bloco(x,0,.14,.22,.94,1.34,laranja);redondo(x,.02,.073,.84,.98,'#b98464');
    }
    redondo(0,0,.145,1.4,1.64,'#b98464');
    redondo(0,0,.205,1.61,1.66,amarelo);redondo(0,0,.17,1.66,1.79,amarelo);
  } else if(p.tipo==='escavadeira_obra') {
    for(const y of [-1.03,1.03]) {
      bloco(0,y,3.9,.56,.15,.68,'#303638');
      for(const x of [-1.4,-.7,0,.7,1.4])bloco(x,y, .25,.59,.61,.7,'#606465');
    }
    bloco(0,0,3.3,1.9,.65,1.25,amarelo);
    bloco(-.7,.42,1.35,1.2,1.25,2.7,'#334e57');bloco(-.7,.42,1.48,1.3,2.7,2.86,amarelo);
    bloco(-1.05,-.55,1.65,.8,1.25,1.85,amarelo);
    redondo(.5,-.15,.42,1.15,1.52,metal);
    // Braço inclinado em segmentos curtos: uma única lança, sem pilares até o chão.
    const braco=(a: number[],b: number[],w: number)=>{
      const n=12;
      for(let i=0;i<n;i++) {
        const t=(i+.5)/n,x=a[0]+(b[0]-a[0])*t,z=a[1]+(b[1]-a[1])*t;
        bloco(x,-.18,Math.abs(b[0]-a[0])/n+.06,w,z-.16,z+.16,amarelo);
      }
    };
    braco([.5,1.6],[2,3.5],.35);braco([2,3.5],[3.5,.65],.27);
    bloco(3.65,-.18,.85,.95,.08,.64,'#4d4b43');
    for(const y of [-.48,-.18,.12])bloco(4,y,.4,.13,.03,.2,metal);
  } else if(p.tipo==='caminhao_obra') {
    bloco(0,0,6.4,2.3,.55,.95,metal);
    for(const x of [-2.1,1.2,2.05])for(const y of [-1.15,1.15])bloco(x,y,.8,.35,.15,.85,'#292f32');
    bloco(-2,0,1.65,2.25,.95,2.45,'#f0e4c7');bloco(-2.15,0,1.1,2.31,1.6,2.18,'#455e68');
    bloco(-2,0,1.75,2.35,2.42,2.57,'#f0e4c7');
    bloco(1,0,4,2.35,.95,1.25,amarelo);
    for(const y of [-1.09,1.09])bloco(1,y,4,.18,1.25,2.15,amarelo);
    bloco(2.9,0,.2,2.35,1.25,2.15,amarelo);bloco(1,0,3.6,1.9,1.25,1.8,'#9c7654');
  } else if(p.tipo==='pilha_obra') {
    const raio=p.raio_m || 2;
    for(let i=0;i<4;i++)redondo(0,0,raio*(1-i*.22),i*.28,(i+1)*.28,i%2?'#b49c78':'#9b805e');
  } else if(p.tipo==='cone_obra') {
    bloco(0,0,.65,.65,0,.09,'#353c3d');
    for(let i=0;i<4;i++)redondo(0,0,.25-i*.05,.09+i*.17,.26+i*.17,i===2?'#f2eee0':laranja);
  } else if(p.tipo==='barreira_obra') {
    for(const x of [-1.1,1.1]) {
      bloco(x,0,.18,.18,0,1.24,metal);bloco(x,0,.55,.9,0,.13,metal);
    }
    for(let i=0;i<10;i++)bloco(-1.35+i*.3,0,.3,.15,.65,1.22,i%2?metal:amarelo);
  } else if(p.tipo==='placa_obra') {
    for(const x of [-1.2,1.2])bloco(x,0,.1,.1,0,2.8,metal);
    bloco(0,0,3.35,.16,1.65,2.8,amarelo);
    // Letras geométricas nas duas faces, legíveis sem textura, rede ou fonte externa.
    const letras: Record<string,string[]>={
      E:['111','100','110','100','111'],M:['10001','11011','10101','10001','10001'],
      O:['111','101','101','101','111'],B:['110','101','110','101','110'],
      R:['110','101','110','101','101'],A:['010','101','111','101','101'],S:['111','100','111','001','111'],
    };
    const palavra='EM OBRAS', passo=.082;let x=-1.35;
    for(const letra of palavra) {
      if(letra===' '){x+=passo*2;continue;}
      const desenho=letras[letra];
      desenho.forEach((linha,j)=>[...linha].forEach((v,i)=>{
        if(v==='1')for(const y of [-.09,.09])bloco((x+i*passo)*(y>0?1:-1),y,passo*.9,.025,2.18+(4-j)*passo,2.18+(5-j)*passo,metal);
      }));
      x+=(desenho[0].length+1)*passo;
    }
    for(let i=0;i<12;i++)bloco(-1.52+i*.275,0,.22,.18,1.73,1.91,i%2?metal:laranja);
  }
  return pecas;
}
