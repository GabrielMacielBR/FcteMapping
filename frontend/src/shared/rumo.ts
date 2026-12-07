/* Rotas determinísticas do RUmo (Grupo 04) pela ponte do backend (/api/rumo/*, backend/rumo.py).
   Sem LLM e sem guardar nada no servidor: grafo curricular, oferta de turmas, cartão proativo,
   semana com alertas, aviso de privacidade e saúde. O token do RUmo fica só no servidor. */

export class ErroRumo extends Error {
  readonly status: number;
  constructor(mensagem: string, status = 0) { super(mensagem); this.status = status; }
}

const PRAZO_MS = 20000;

async function chamar<T>(caminho: string, init: RequestInit = {}): Promise<T> {
  const controle = new AbortController();
  const prazo = setTimeout(() => controle.abort(), PRAZO_MS);
  let r: Response;
  try {
    r = await fetch(`/api/rumo/${caminho}`, {credentials: 'same-origin', ...init, signal: init.signal || controle.signal});
  } catch (e) {
    throw new ErroRumo((e as Error).name === 'AbortError' ? 'O RUmo demorou a responder.' : 'Sem conexão com o servidor.');
  } finally { clearTimeout(prazo); }
  const dados = await r.json().catch(() => null) as T & {detail?: unknown} | null;
  if (!r.ok || !dados) {
    const detalhe = typeof dados?.detail === 'string' ? dados.detail : '';
    throw new ErroRumo(r.status === 429 ? 'Muitas consultas seguidas. Espere uns segundos.' : detalhe || 'O RUmo não respondeu agora.', r.status);
  }
  return dados;
}

export const rumoGet = <T>(rota: string, params: Record<string, string | undefined> = {}) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
  return chamar<T>(`${rota}${q.size ? `?${q}` : ''}`);
};

export const rumoPost = <T>(rota: string, corpo: unknown, sinal?: AbortSignal) =>
  chamar<T>(rota, {method: 'POST', body: JSON.stringify(corpo), headers: {'Content-Type': 'application/json'}, signal: sinal});

/* ---------- contratos ---------- */

export interface FonteRumo {doc_id?: string; titulo?: string; orgao?: string; pagina?: number | null; url?: string}

export interface CurriculoResumo {
  curriculo_id: string; curso_slug: string; curso: string;
  vigencia: {inicio: string; fim: string | null; ativa: boolean; descricao: string};
  total_creditos: number; nos: number; doc_id: string;
}

export interface NoGrafo {
  codigo: string; nome: string; creditos: number; semestre: number | null; tipo?: string;
  [k: string]: unknown;
}
export interface ArestaGrafo {origem: string; destino: string; tipo?: string; confirmada?: boolean; grupo_ou?: string | number | null; [k: string]: unknown}

export interface GrafoCompleto {
  curriculo_id: string; curso: string; vigencia: CurriculoResumo['vigencia'];
  nos: NoGrafo[]; arestas: ArestaGrafo[];
  gargalos: (NoGrafo & {grau_saida: number})[];
  caminho_critico: NoGrafo[];
  fonte?: FonteRumo;
  [k: string]: unknown;
}

export interface Progresso {
  aprovadas: NoGrafo[]; cursando: NoGrafo[];
  liberadas_confirmadas: NoGrafo[]; liberadas_incertas: NoGrafo[]; destrava_com_cursando: NoGrafo[];
  resumo: {total_disciplinas_matriz: number; concluidas: number; cursando: number; percentual_disciplinas: number;
    creditos_concluidos: number; creditos_matriz: number; percentual_creditos: number};
  nao_reconhecidas: string[];
}

export interface TurmaOferta {
  codigo: string; nome: string; turma: string; horario?: string; local?: string; salas: string[];
  aulas: {dia: string; inicio?: string; fim?: string; [k: string]: unknown}[];
  [k: string]: unknown;
}

export interface CartaoProativo {
  tipo: string; chave_dispensa: string; dispensavel: boolean; prioridade: string;
  titulo: string; mensagem: string; acao_sugerida?: {rotulo: string; rota: string} | null; fontes: FonteRumo[];
}
