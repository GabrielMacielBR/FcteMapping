/* Coletas salvas no servidor: busca, páginas, cobertura, edição com histórico,
   revisão por outra pessoa e censura manual de áreas da foto. */
import L from 'leaflet';
import {$, el, msg, type El, type Json} from '../shared/dom.ts';

/* O que a página da coleta (app.ts) entrega para esta parte. */
export interface Contexto {
  form(): {categories: {value: string; label: string}[]};
  config(): Json;
  map(): L.Map;
  layer(): L.FeatureGroup | undefined;
}

interface Regiao {x: number; y: number; width: number; height: number}

const PAGE = 20;
const STATUS_LABELS: Record<string, string> = {pending: 'Pendente', reviewed: 'Conferida por quem coletou', approved: 'Aprovada', returned: 'Devolvida para correção'};
const ACTION_LABELS: Record<string, string> = {edit: 'editou', approved: 'aprovou', returned: 'devolveu', redact: 'borrou áreas da foto'};
const FIELD_LABELS: Record<string, string> = {name: 'nome', building: 'prédio', floor: 'andar', notes: 'observações', tags: 'etiquetas', code: 'código',
                      final_category: 'categoria', final_description: 'descrição', reviewed: 'conferida'};

let ctx!: Contexto;
let offset = 0;
let total = 0;
let filters = {q: '', status: '', building: ''};
let redactTarget: {record: Json; index: number} | null = null;
let regions: Regiao[] = [];


function categoryLabel(value: string): string {
  return ctx.form().categories.find((choice) => choice.value === value)?.label || value || 'Sem categoria';
}

function query(extra: Record<string, string | number> = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({...filters, ...extra})) if (value !== '' && value !== undefined) params.set(key, String(value));
  return params.toString();
}

function status(text: string): void {
  $('records-status').textContent = text;
}

async function api(path: string, options: RequestInit = {}): Promise<{data: Json; response: Response}> {
  const response = await fetch(path, {credentials: 'same-origin', ...options,
    headers: options.body ? {'Content-Type': 'application/json'} : undefined});
  let data: Json = null;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok) {
    const detail = Array.isArray(data?.detail) ? data.detail.map((item: {msg: string}) => item.msg).join(' ') : data?.detail;
    throw new Error(detail || `O servidor respondeu ${response.status}.`);
  }
  return {data, response};
}

/* ---------- lista ---------- */

export async function load() {
  status('Carregando coletas…');
  updateExports();
  if (!navigator.onLine) {
    status('Sem internet: a lista do servidor não pode ser consultada. A fila do celular continua disponível.');
    return;
  }
  try {
    const {data: records, response} = await api(`/api/records?${query({limit: PAGE, offset})}`);
    total = Number(response.headers.get('X-Total-Count') || records.length);
    $('records-list').replaceChildren(...records.map(card));
    ctx.layer()?.clearLayers();
    for (const record of records) {
      if (ctx.layer() && record.location) {
        L.marker([record.location.latitude, record.location.longitude])
          .bindPopup(el('strong', {}, record.name)).addTo(ctx.layer()!);
      }
    }
    if (ctx.layer()?.getLayers().length) ctx.map().fitBounds(ctx.layer()!.getBounds(), {maxZoom: 18, padding: [20, 20]});
    const filtered = filters.q || filters.status || filters.building;
    status(total
      ? `${total} coleta(s)${filtered ? ' com estes filtros' : ''}. Mostrando ${offset + 1}–${offset + records.length}; o mapa mostra esta página.`
      : filtered ? 'Nenhuma coleta com estes filtros.' : 'Nenhuma coleta ainda. Registre o primeiro espaço!');
    $('records-prev').disabled = offset === 0;
    $('records-next').disabled = offset + PAGE >= total;
    $('records-pager').hidden = total <= PAGE;
    $('records-page').textContent = `Página ${Math.floor(offset / PAGE) + 1} de ${Math.max(1, Math.ceil(total / PAGE))}`;
  } catch (error) {
    status(`Não foi possível carregar as coletas. ${msg(error)}`);
  }
}

function updateExports() {
  const params = query();
  $('export-csv').href = `/api/export.csv${params ? `?${params}` : ''}`;
  $('export-xlsx').href = `/api/export.xlsx${params ? `?${params}` : ''}`;
}

function photoUrl(record: Json, index: number): string {
  return `/api/records/${record.id}/photo?index=${index}&v=${encodeURIComponent(record.updated_at || '')}`;
}

function card(record: Json): El {
  const article = el('article', {class: `record status-${record.status || 'pending'}`});
  const count = record.photo_count || 1;
  const photos = el('div', {class: 'record-photos'});
  for (let index = 0; index < count; index++) {
    photos.append(el('img', {src: photoUrl(record, index), alt: `Foto ${index + 1} de ${count}: ${record.name}`, loading: 'lazy'}));
  }
  const privacy = record.privacy;
  const privacyText = privacy
    ? `Censura: ${privacy.faces_blurred || 0} rosto(s), ${privacy.plates_blurred || 0} placa(s) automáticos${privacy.manual_regions ? `, ${privacy.manual_regions} área(s) à mão` : ''} (${privacy.engine}).`
    : 'Registro anterior à censura automática.';
  const who = record.collected_by ? ` · por ${record.collected_by}` : '';
  article.append(...[
    photos,
    el('h2', {}, record.name),
    el('p', {class: 'record-status'}, el('span', {class: `status-pill ${record.status || 'pending'}`}, STATUS_LABELS[record.status] || record.status || 'Pendente')),
    el('p', {}, `${record.building || 'Prédio não informado'} · ${record.floor || 'Andar não informado'} · ${categoryLabel(record.final_category)}${record.code ? ` · código ${record.code}` : ''}`),
    el('p', {}, `${new Date(record.created_at).toLocaleString('pt-BR')}${who}`),
    record.location ? el('p', {class: 'note'}, `${record.location.latitude.toFixed(6)}, ${record.location.longitude.toFixed(6)} · ${record.location_source}`) : null,
    record.review?.state === 'returned' ? el('p', {class: 'queue-error'}, `Devolvida por ${record.review.by || 'revisor'}: ${record.review.comment}`) : null,
    el('p', {class: 'note'}, privacyText),
  ].filter((x): x is El => Boolean(x)));
  const actions = el('div', {class: 'record-actions'});
  actions.append(el('button', {class: 'secondary', type: 'button', onclick: () => editForm(article, record)}, 'Editar'));
  const config = ctx.config();
  const isAuthor = config.individual_accounts && record.collected_by && record.collected_by === config.user;
  if (config.can_review !== false && !isAuthor && record.status !== 'approved') {
    actions.append(el('button', {class: 'primary', type: 'button', onclick: () => review(record, 'approve')}, 'Aprovar'));
  }
  if (config.can_review !== false && !isAuthor && record.status !== 'returned') {
    actions.append(el('button', {class: 'secondary', type: 'button', onclick: () => returnForm(article, record)}, 'Devolver'));
  }
  for (let index = 0; index < count; index++) {
    actions.append(el('button', {class: 'text-button', type: 'button', onclick: () => openRedact(record, index)},
      count > 1 ? `Borrar área da foto ${index + 1}` : 'Borrar área da foto'));
  }
  actions.append(el('button', {class: 'text-button danger', type: 'button', onclick: () => remove(record)}, 'Excluir'));
  article.append(actions);
  if (record.history?.length) {
    article.append(el('details', {class: 'history'}, el('summary', {}, `Histórico (${record.history.length})`),
      el('ol', {}, record.history.slice().reverse().map(historyItem))));
  }
  article.append(el('details', {}, el('summary', {}, 'Dados completos'), el('pre', {}, JSON.stringify(record, null, 2))));
  return article;
}

function historyItem(entry: Json): El {
  const when = new Date(entry.at).toLocaleString('pt-BR');
  const who = entry.by || 'alguém';
  let text = `${when} · ${who} ${ACTION_LABELS[entry.action] || entry.action}`;
  if (entry.changes) {
    text += ': ' + (Object.entries(entry.changes) as [string, [unknown, unknown]][]).map(([field, [before, after]]) =>
      `${FIELD_LABELS[field] || field} “${Array.isArray(before) ? before.join(', ') : before}” → “${Array.isArray(after) ? after.join(', ') : after}”`).join('; ');
  }
  if (entry.comment) text += ` — ${entry.comment}`;
  if (entry.review_cleared) text += ` (a ${entry.review_cleared === 'approved' ? 'aprovação' : 'devolução'} anterior deixou de valer)`;
  return el('li', {}, text);
}

/* ---------- edição ---------- */

function editForm(article: El, record: Json): void {
  if (article.querySelector('.edit-form')) return;
  const form = ctx.form();
  const field = (label: string, input: Node) => el('label', {}, label, input);
  const name = el('input', {maxlength: 160, required: true, value: record.name});
  const building = el('input', {maxlength: 100, value: record.building || '', list: 'building-options'});
  const floor = el('input', {maxlength: 50, value: record.floor || '', list: 'floor-options'});
  const category = el('select', {}, form.categories.map((choice: {value: string; label: string}) =>
    el('option', {value: choice.value, selected: choice.value === record.final_category}, choice.label)));
  const tags = el('input', {maxlength: 800, value: (record.tags || []).join(', ')});
  const code = el('input', {maxlength: 100, value: record.code || ''});
  const description = el('textarea', {maxlength: 2000, rows: 3});
  description.value = record.final_description || '';
  const notes = el('textarea', {maxlength: 3000, rows: 2});
  notes.value = record.notes || '';
  const reviewed = el('input', {type: 'checkbox', checked: Boolean(record.reviewed)});
  const message = el('p', {class: 'status', role: 'status'});
  const save = el('button', {class: 'primary', type: 'submit'}, 'Salvar correção');
  const node = el('form', {class: 'edit-form'},
    el('h3', {}, 'Corrigir coleta'),
    el('p', {class: 'note'}, 'Cada mudança fica no histórico com seu nome. Se a coleta estava aprovada ou devolvida, volta para revisão.'),
    field('Nome', name), field('Prédio', building), field('Andar', floor), field('Categoria', category),
    field('Etiquetas (separadas por vírgula)', tags), field('Código ou patrimônio', code),
    field('Descrição', description), field('Observações', notes),
    el('label', {class: 'check-row'}, reviewed, el('span', {}, 'Conferi os dados desta coleta.')),
    el('div', {class: 'record-actions'}, save, el('button', {class: 'text-button', type: 'button', onclick: () => node.remove()}, 'Cancelar')),
    message);
  node.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    message.textContent = 'Salvando…';
    try {
      await api(`/api/records/${record.id}`, {method: 'PATCH', body: JSON.stringify({
        name: name.value.trim(), building: building.value.trim(), floor: floor.value.trim(), final_category: category.value,
        tags: tags.value.split(',').map((tag: string) => tag.trim()).filter(Boolean), code: code.value.trim(),
        final_description: description.value, notes: notes.value, reviewed: reviewed.checked,
      })});
      await load();
    } catch (error) {
      message.textContent = `Não foi possível salvar: ${msg(error)}`;
      save.disabled = false;
    }
  });
  article.querySelector('.record-actions')!.after(node);
  name.focus();
}

/* ---------- revisão ---------- */

function returnForm(article: El, record: Json): void {
  if (article.querySelector('.return-form')) return;
  const comment = el('textarea', {maxlength: 1000, rows: 2, required: true, placeholder: 'O que precisa ser corrigido?'});
  const message = el('p', {class: 'status', role: 'status'});
  const node = el('form', {class: 'return-form'},
    el('label', {}, 'Motivo da devolução', comment),
    el('div', {class: 'record-actions'}, el('button', {class: 'primary', type: 'submit'}, 'Devolver para correção'),
      el('button', {class: 'text-button', type: 'button', onclick: () => node.remove()}, 'Cancelar')),
    message);
  node.addEventListener('submit', async (event) => {
    event.preventDefault();
    try { await review(record, 'return', comment.value.trim()); } catch (error) { message.textContent = msg(error); }
  });
  article.querySelector('.record-actions')!.after(node);
  comment.focus();
}

async function review(record: Json, decision: string, comment = ''): Promise<void> {
  try {
    await api(`/api/records/${record.id}/review`, {method: 'POST', body: JSON.stringify({decision, comment})});
    await load();
  } catch (error) {
    status(`Revisão não registrada: ${msg(error)}`);
    throw error;
  }
}

async function remove(record: Json): Promise<void> {
  if (!confirm(`Excluir definitivamente a coleta “${record.name}” e suas fotos?`)) return;
  try {
    await api(`/api/records/${record.id}`, {method: 'DELETE'});
    if (offset && offset >= total - 1) offset = Math.max(0, offset - PAGE);
    await load();
  } catch (error) { status(`Não foi possível excluir: ${msg(error)}`); }
}

/* ---------- censura manual ---------- */

function openRedact(record: Json, index: number): void {
  redactTarget = {record, index};
  regions = [];
  $('redact-image').src = photoUrl(record, index);
  $('redact-image').alt = `Foto ${index + 1}: ${record.name}`;
  paintRegions();
  $('redact-status').textContent = 'Arraste o dedo sobre cada rosto, placa ou documento que precisa sumir.';
  $('redact-dialog').showModal();
}

function paintRegions() {
  $('redact-boxes').replaceChildren(...regions.map((region) => {
    const box = el('div', {class: 'redact-box'});
    Object.assign(box.style, {left: `${region.x * 100}%`, top: `${region.y * 100}%`, width: `${region.width * 100}%`, height: `${region.height * 100}%`});
    return box;
  }));
  $('redact-apply').disabled = !regions.length;
  $('redact-undo').disabled = !regions.length;
}

function wireRedact() {
  const stage = $('redact-stage');
  let start: {x: number; y: number} | null = null, preview: El | null = null;
  const fraction = (event: PointerEvent) => {
    const rect = $('redact-image').getBoundingClientRect();
    return {x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
            y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))};
  };
  const box = (a: {x: number; y: number}, b: {x: number; y: number}): Regiao => ({x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y)});
  stage.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    stage.setPointerCapture(event.pointerId);
    start = fraction(event);
    preview = el('div', {class: 'redact-box drawing'});
    $('redact-boxes').append(preview);
  });
  stage.addEventListener('pointermove', (event) => {
    if (!start) return;
    const region = box(start, fraction(event));
    Object.assign(preview!.style, {left: `${region.x * 100}%`, top: `${region.y * 100}%`, width: `${region.width * 100}%`, height: `${region.height * 100}%`});
  });
  const finish = (event: PointerEvent) => {
    if (!start) return;
    const region = box(start, fraction(event));
    start = null;
    if (region.width > 0.01 && region.height > 0.01) regions.push(region);
    paintRegions();
  };
  stage.addEventListener('pointerup', finish);
  stage.addEventListener('pointercancel', () => { start = null; paintRegions(); });
  $('redact-undo').addEventListener('click', () => { regions.pop(); paintRegions(); });
  $('redact-cancel').addEventListener('click', () => $('redact-dialog').close());
  $('redact-apply').addEventListener('click', async () => {
    if (!redactTarget || !regions.length) return;
    $('redact-apply').disabled = true;
    $('redact-status').textContent = 'Aplicando…';
    try {
      await api(`/api/records/${redactTarget.record.id}/redact`, {method: 'POST', body: JSON.stringify({index: redactTarget.index, regions})});
      $('redact-dialog').close();
      await load();
      status('Áreas borradas. A versão anterior da foto foi apagada do servidor.');
    } catch (error) {
      $('redact-status').textContent = `Não foi possível borrar: ${msg(error)}`;
      $('redact-apply').disabled = false;
    }
  });
}

/* ---------- cobertura ---------- */

async function loadCoverage() {
  const target = $('coverage');
  target.textContent = 'Carregando…';
  try {
    const {data} = await api('/api/coverage');
    if (!data.buildings.length) { target.textContent = 'Nenhuma coleta e nenhum prédio no catálogo ainda.'; return; }
    const rows: El[] = [];
    for (const building of data.buildings) {
      if (!building.floors.length) {
        rows.push(el('tr', {class: 'empty'}, el('th', {scope: 'row'}, building.name), el('td', {}, '—'), el('td', {}, '0'), el('td', {}, '0')));
      }
      building.floors.forEach((floor: Json, index: number) => rows.push(el('tr', {},
        index === 0 ? el('th', {scope: 'row', rowspan: building.floors.length}, building.name) : null,
        el('td', {}, floor.floor), el('td', {}, String(floor.total)), el('td', {}, String(floor.approved)))));
    }
    target.replaceChildren(
      el('p', {class: 'note'}, `${data.total} coleta(s) no total. ${data.empty_buildings ? `${data.empty_buildings} prédio(s) do catálogo ainda sem nenhuma coleta.` : 'Todos os prédios do catálogo têm ao menos uma coleta.'}`),
      el('div', {class: 'table-wrap'}, el('table', {class: 'coverage-table'},
        el('thead', {}, el('tr', {}, el('th', {scope: 'col'}, 'Prédio'), el('th', {scope: 'col'}, 'Andar'),
          el('th', {scope: 'col'}, 'Coletas'), el('th', {scope: 'col'}, 'Aprovadas'))),
        el('tbody', {}, rows))));
  } catch (error) {
    target.textContent = `Não foi possível carregar a cobertura. ${msg(error)}`;
  }
}

/* ---------- ligação ---------- */

export function init(context: Contexto): void {
  ctx = context;
  $('records-filter').addEventListener('submit', (event) => {
    event.preventDefault();
    filters = {q: $('filter-q').value.trim(), status: $('filter-status').value, building: $('filter-building').value.trim()};
    offset = 0;
    load();
  });
  $('filter-clear').addEventListener('click', () => {
    $('records-filter').reset();
    filters = {q: '', status: '', building: ''};
    offset = 0;
    load();
  });
  $('records-prev').addEventListener('click', () => { offset = Math.max(0, offset - PAGE); load(); window.scrollTo({top: 0}); });
  $('records-next').addEventListener('click', () => { offset += PAGE; load(); window.scrollTo({top: 0}); });
  $('coverage-panel').addEventListener('toggle', () => { if ($('coverage-panel').open) loadCoverage(); });
  wireRedact();
}
