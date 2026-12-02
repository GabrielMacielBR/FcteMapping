/* Índice leve de salas e prédios com planta (nome, código, prédio, andar), para quem não é o
   mapa: a grade (escolher a sala da aula), o cartaz de evento (local) e o Milton. Busca uma vez
   /api/plantas e cada planta; o navegador guarda as respostas. */
export interface SalaIndice {predio: string; predioNome: string; codigo: string; nome: string; andar: string; categoria: string}

let pronto: Promise<SalaIndice[]> | null = null;
const semAcento = (t: string) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function carregarSalas(): Promise<SalaIndice[]> {
  pronto ||= (async () => {
    const lista = await fetch('/api/plantas').then((r) => (r.ok ? r.json() : [])).catch(() => []) as {id: string; nome: string; ambientes: number}[];
    const docs = await Promise.all(lista.filter((p) => p.ambientes > 0).map(async (p) => {
      try {
        const doc = await fetch(`/api/plantas/${encodeURIComponent(p.id)}`).then((r) => r.json()) as {features: {properties: Record<string, unknown>}[]; properties: {andares: {nivel: number; nome: string}[]}};
        const andar = (n: number) => doc.properties.andares.find((a) => a.nivel === n)?.nome || (n === 0 ? 'Térreo' : `${n}º andar`);
        return doc.features.filter((f) => f.properties.tipo === 'ambiente' && f.properties.nomeado).map((f) => ({
          predio: p.id, predioNome: p.nome, codigo: String(f.properties.id), nome: String(f.properties.nome), andar: andar(Number(f.properties.andar)), categoria: String(f.properties.categoria || ''),
        }));
      } catch { return []; }
    }));
    return docs.flat();
  })();
  return pronto;
}

export async function procurarSalas(q: string, limite = 8): Promise<SalaIndice[]> {
  const t = semAcento(q).trim();
  if (t.length < 1) return [];
  const partes = t.split(/\s+/);
  const todas = await carregarSalas();
  const nota = (s: SalaIndice) => {
    const n = semAcento(s.nome);
    return (n === t ? 0 : n.startsWith(t) ? 1 : 2) + (/sala|aula|lab/.test(s.categoria) ? 0 : .5);
  };
  return todas.filter((s) => {
    const chave = semAcento(`${s.nome} ${s.codigo} ${s.predioNome} ${s.predio}`);
    return partes.every((p) => chave.includes(p));
  }).sort((a, b) => nota(a) - nota(b) || a.nome.length - b.nome.length).slice(0, limite);
}
