// Roda o motor de rotas (frontend/src/campus/rotas.ts) no Node, sem navegador: a grade é
// pintada pelo rasterizador próprio do motor. Lê os mesmos arquivos que o servidor entrega.
// Uso: node tests/rotas_node.mjs '<casos JSON>'  -> imprime o resultado de cada caso em JSON.
import {readFileSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ler = (p) => JSON.parse(readFileSync(path.join(RAIZ, p), 'utf8'));
const {criarMotor} = await import(pathToFileURL(path.join(RAIZ, 'frontend/src/campus/rotas.ts')).href);

const campus = ler('frontend/public/assets/data/campus.geojson');
const chao = ler('frontend/public/assets/data/chao.geojson');
const plantas = new Map();
for (const item of ler('config/plantas/predios.json').predios) {
  if (!item.geojson) continue;
  const doc = ler(item.geojson);
  const predio = campus.features.find((f) => ['predio', 'quadra'].includes(f.properties.tipo) && f.properties.predio === item.id);
  if (!predio) continue;
  doc.features = doc.features.filter((f) => ['ambiente', 'piso', 'porta', 'parede', 'degrau', 'rampa_trecho', 'elemento_3d'].includes(f.properties.tipo));
  plantas.set(item.id, {id: item.id, nome: item.nome, doc, andares: doc.properties.andares, andar: 0, predio});
}
const motor = criarMotor(campus, plantas, chao);
const resolver = (x) => (x.predio && !x.id ? {tipo: 'predio', feicao: campus.features.find((f) => f.properties.predio === x.predio)} : x);

const saida = [];
for (const c of JSON.parse(process.argv[2])) {
  const r = motor.rota(resolver(c.de), resolver(c.para), {acessivel: !!c.acessivel});
  saida.push({erro: r.erro || null, metros: r.metros, minutos: r.minutos, passos: (r.passos || []).map((p) => p.texto),
    icones: (r.passos || []).map((p) => p.icone), linhas: (r.linhas || []).map((l) => ({...l.properties, n: l.geometry.coordinates.length}))});
}
console.log(JSON.stringify(saida));
