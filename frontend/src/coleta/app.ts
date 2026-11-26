import * as db from './db.ts';
import * as sync from './sync.ts';
import * as errors from '../shared/errors.ts';
import * as geo from './geo.ts';
import * as records from './records.ts';
import * as tools from './tools.ts';
import {readGps} from './exif.ts';
import L from 'leaflet';
import {$, msg, type El, type Json} from '../shared/dom.ts';

interface Choice {value: string; label: string}
interface Form {categories: Choice[]; floors: string[]; tags: string[]}
import '../shared/leaflet-icones.ts';

// Centro do campus FCTE (Gama), [lat, lon] como o Leaflet pede.
const CAMPUS: [number, number] = [-15.9892, -48.0444];

const labels: Record<string, string> = {visivel: 'visível', nao_verificado: 'não verificado', desconhecido: 'desconhecido'};
// Formulário padrão; o servidor manda o atual em /api/form (config/form.json).
const DEFAULT_FORM: Form = {
  categories: [['sala_de_aula', 'Sala de aula'], ['espaco_de_estudo', 'Espaço de estudo'], ['corredor', 'Corredor'],
    ['area_externa', 'Área externa'], ['biblioteca', 'Biblioteca'], ['lanchonete', 'Lanchonete'], ['outro', 'Outro'],
    ['desconhecido', 'Desconhecido']].map(([value, label]) => ({value, label})),
  floors: ['Subsolo', 'Térreo', '1º andar', '2º andar', '3º andar', '4º andar', '5º andar', '6º andar', '7º andar', '8º andar', '9º andar', '10º andar'],
  tags: ['Com tomadas', 'Sem tomada', 'Ar-condicionado', 'Ventilador', 'Projetor', 'Quadro branco', 'Mesas coletivas', 'Lotado', 'Vazio', 'Pouca luz', 'Barulhento', 'Rampa de acesso', 'Sem acessibilidade', 'Wi-Fi fraco'],
};
let form: Form = DEFAULT_FORM;
let CATEGORIES: string[] = [], FLOORS: string[] = [], QUICK_TAGS: string[] = [];
let consent: Json = null, consentOk = false, catalog: Json = null;
let extraFiles: File[] = [], extraUrls: string[] = [], burstPoint: Json = null, lastFields: Json = null, nearbyGeneration = 0;

function applyForm(next: Json) {
  form = next?.categories?.length ? next : DEFAULT_FORM;
  CATEGORIES = form.categories.map((choice) => choice.value);
  if (!CATEGORIES.includes('desconhecido')) CATEGORIES.push('desconhecido');
  for (const choice of form.categories) labels[choice.value] = choice.label;
  labels.desconhecido = labels.desconhecido || 'Desconhecido';
  FLOORS = [...form.floors, 'outro'];
  QUICK_TAGS = form.tags;
}
applyForm(DEFAULT_FORM);
const DEFAULT_CONFIG: Json = {simulated: true, model: 'simulacao-v1', max_image_bytes: 10485760, timeout_seconds: 90,
  map_tile_url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', map_attribution: '© OpenStreetMap contributors',
  faces: {available: false, engine: 'desconhecido', mode: 'auto', message: ''}, offline: true};

let config: Json = null, selectedFile: File | null = null, previewUrl: string | null = null, analysis: Json = null;
let photoSource = 'gallery', currentStep = 1, currentView = 'collect';
let busy = false, saving = false, savedId: string | null = null, confirmedLocation = false;
let originalLocation: Json = null, locationSource = 'unknown', locating = false, gpsGeneration = 0;
let map!: L.Map, marker: L.Marker | null | undefined, accuracyCircle: L.Circle | null | undefined, recordsMap!: L.Map, recordsLayer: L.FeatureGroup | undefined;
let buildingEdited = false, buildingLookupGeneration = 0, buildingLookupKey: string | null = null;
let preparingBuilding = false, quickMode = false, watchId: number | null = null, locateStartedAt = 0, lastWatchFix: Json = null;
let selectedTags = new Set<string>(), context = {building: '', floor: '', category: 'desconhecido'};
let queueObjectUrls: string[] = [];
// Mantém IDs, fotos e progresso de um envio direto até a confirmação do servidor.
let tentativaSalvamento: db.QueueItem | null = null;
// Sala escolhida no mapa interno (/planta): preenche prédio, andar, nome, código e ponto.
let sala: Json = null;

function showError(message: string): void {
  $('error').textContent = message;
  $('error').hidden = !message;
  if (message) $('error').scrollIntoView?.({block: 'center'});
}

function online() {
  return navigator.onLine;
}

function point() {
  if (!$('latitude').value.trim() || !$('longitude').value.trim()) return null;
  const latitude = Number($('latitude').value), longitude = Number($('longitude').value);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return (locationSource === 'gps' || locationSource === 'exif') && originalLocation
    ? {latitude: originalLocation.latitude, longitude: originalLocation.longitude}
    : {latitude, longitude};
}

/* ---------- chips: tocar em vez de digitar ---------- */

function renderChips(container: El, values: string[], {selected, multiple = false, onPick, labelFor = (v: string) => v}:
  {selected: string | Set<string>; multiple?: boolean; onPick: (v: string) => void; labelFor?: (v: string) => string}): void {
  container.replaceChildren(...values.map((value) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.dataset.value = value;
    chip.textContent = labelFor(value);
    const active = multiple ? (selected as Set<string>).has(value) : selected === value;
    chip.classList.toggle('selected', active);
    chip.setAttribute('role', multiple ? 'checkbox' : 'radio');
    chip.setAttribute(multiple ? 'aria-checked' : 'aria-checked', String(active));
    chip.addEventListener('click', () => onPick(value));
    return chip;
  }));
}

function paintChipGroups() {
  const category = $('final-category').value || 'desconhecido';
  const floor = $('floor').value;
  for (const id of ['category-chips', 'quick-category-chips']) {
    renderChips($(id), CATEGORIES, {selected: category, labelFor: (value) => labels[value], onPick: setCategory});
  }
  for (const id of ['floor-chips', 'quick-floor-chips']) {
    renderChips($(id), FLOORS, {selected: floor, labelFor: (value) => (value === 'outro' ? 'Outro…' : value), onPick: setFloor});
  }
  for (const id of ['tag-chips', 'quick-tag-chips']) {
    renderChips($(id), QUICK_TAGS, {selected: selectedTags, multiple: true, onPick: toggleTag});
  }
}

function setCategory(value: string): void {
  $('final-category').value = value;
  context.category = value;
  paintChipGroups();
  autoName();
}

function setFloor(value: string): void {
  $('floor').value = value;
  $('floor-other-wrap').hidden = value !== 'outro';
  if (value === 'outro') $('floor-other').focus();
  context.floor = value;
  paintChipGroups();
  autoName();
}

function toggleTag(value: string): void {
  if (selectedTags.has(value)) selectedTags.delete(value);
  else selectedTags.add(value);
  paintChipGroups();
}

function currentFloor() {
  return $('floor').value === 'outro' ? $('floor-other').value.trim() : $('floor').value;
}

function currentBuilding() {
  return (quickMode ? $('quick-building').value : $('building').value).trim();
}

/* Nome automático: ninguém precisa digitar para salvar. */
function suggestedName() {
  const category = $('final-category').value;
  const parts = [currentBuilding(), currentFloor(), category === 'desconhecido' ? '' : labels[category] || ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Espaço sem identificação';
}

function autoName() {
  for (const id of ['place-name', 'quick-name']) {
    const field = $(id);
    if (!field.dataset.edited) field.value = suggestedName();
  }
}

/* ---------- controles e navegação ---------- */

function updateControls() {
  const locked = busy || saving || preparingBuilding;
  for (const id of ['take-photo', 'choose-photo']) $(id).title = consentOk ? '' : 'Aceite o termo antes de coletar.';
  $('next-step').textContent = currentStep === 2 ? 'Confirmar localização →' : currentStep === 3 ? (analysis ? 'Revisar coleta →' : 'Preencher sem IA →') : 'Continuar →';
  $('next-step').disabled = locked || !selectedFile || (currentStep === 2 && (locating || !point())) || (currentStep === 3 && (!confirmedLocation || !point()));
  $('submit').disabled = locked || !config || !selectedFile || !confirmedLocation || !point() || !!savedId || !online();
  $('submit').textContent = busy ? 'Analisando a foto…' : !online() ? 'Análise indisponível sem internet' : analysis ? 'Analisar novamente' : config?.simulated ? 'Testar análise simulada' : 'Analisar com Gemini';
  $('save-record').disabled = locked || locating || !selectedFile || !point() || !!savedId;
  $('save-record').textContent = saving ? 'Guardando…' : 'Salvar coleta →';
  for (const id of ['previous-step', 'nav-collect', 'nav-queue', 'nav-records', 'new-record', 'reset-draft', 'change-photo', 'image', 'camera', 'quick-mode', 'duplicate-record']) $(id).disabled = locked;
  for (const id of ['take-photo', 'choose-photo']) $(id).disabled = locked || !consentOk;
  const maxExtra = Math.max(0, (config?.max_photos_total ?? 500) - 1);
  for (const id of ['add-photo', 'quick-add-photo']) $(id).disabled = locked || !selectedFile || extraFiles.length >= maxExtra;
  $('get-location').disabled = locked || locating;
  $('latitude').disabled = locked;
  $('longitude').disabled = locked;
  $('reset-draft').hidden = !selectedFile || !!savedId;
  for (const id of ['quick-save', 'quick-save-next']) $(id).disabled = locked || saving || !selectedFile || !point();
}

function showStep(step: number, focus = true): void {
  currentStep = step;
  for (let index = 1; index <= 4; index++) {
    $(`step-${index}`).hidden = index !== step || quickMode;
    $(`progress-${index}`).classList.toggle('current', index === step);
    $(`progress-${index}`).classList.toggle('complete', index < step);
    if (index === step) $(`progress-${index}`).setAttribute('aria-current', 'step');
    else $(`progress-${index}`).removeAttribute('aria-current');
  }
  const quickActive = quickMode && Boolean(selectedFile) && step !== 5;
  $('quick-panel').hidden = !quickActive;
  if (quickActive) $('step-1').hidden = true;
  else if (quickMode && step !== 5) $('step-1').hidden = false;
  $('step-caption').textContent = `ETAPA ${Math.min(step, 4)} DE 4`;
  $('progress-wrap').hidden = step === 5 || quickMode;
  $('success-panel').hidden = step !== 5;
  $('previous-step').hidden = step === 1 || quickMode;
  $('next-step').hidden = step >= 4 || quickActive;
  $('save-record').hidden = step !== 4 || quickMode;
  $('step-actions').hidden = currentView !== 'collect' || step === 5 || quickMode;
  if (step === 4) {
    const location = point();
    $('review-location').textContent = location ? `${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)} · ${locationSource === 'gps' ? 'GPS' : locationSource === 'exif' ? 'GPS gravado na foto' : 'ponto manual'}` : 'Selecione uma localização.';
    $('review-analysis').textContent = analysis ? `${analysis.simulated ? 'Sugestão simulada' : 'Sugestão da IA'} · confira os campos abaixo` : 'Preenchimento manual · sem análise de IA';
  }
  if (step === 2 && map) requestAnimationFrame(() => map.invalidateSize());
  updateControls();
  if (focus) {
    window.scrollTo({top: 0, behavior: 'instant'});
    const target = quickActive ? 'quick-heading' : step === 5 ? 'success-heading' : `heading-${step}`;
    $(target)?.focus({preventScroll: true});
  }
}

async function showView(view: string): Promise<void> {
  if (busy || saving || preparingBuilding) return;
  currentView = view;
  if (view !== 'queue') {
    $('queue-list').replaceChildren();
    for (const url of queueObjectUrls) URL.revokeObjectURL(url);
    queueObjectUrls = [];
  }
  $('collect-view').hidden = view !== 'collect';
  $('queue-view').hidden = view !== 'queue';
  $('records-view').hidden = view !== 'records';
  for (const name of ['collect', 'queue', 'records']) {
    $(`nav-${name}`).classList.toggle('active', name === view);
    if (name === view) $(`nav-${name}`).setAttribute('aria-current', 'page');
    else $(`nav-${name}`).removeAttribute('aria-current');
  }
  showError('');
  if (view === 'collect') { showStep(currentStep); return; }
  $('step-actions').hidden = true;
  window.scrollTo({top: 0, behavior: 'instant'});
  if (view === 'queue') {
    $('queue-heading').focus({preventScroll: true});
    await renderQueue();
  } else {
    $('records-heading').focus({preventScroll: true});
    if (recordsMap) requestAnimationFrame(() => recordsMap.invalidateSize());
    await loadRecords();
  }
}

/* ---------- configuração e sugestões ---------- */

function applyConfig(data: Json, fromCache: boolean): void {
  config = data;
  if (config.app_version) document.documentElement.dataset.version = config.app_version;
  $('extra-limit').textContent = 'quantas quiser';
  $('provider').textContent = `${config.simulated ? 'Simulação' : 'Gemini'} · ${config.model}${fromCache ? ' · cópia local' : ''}`;
  $('file-hint').textContent = `JPEG, PNG ou WebP · até ${(config.max_image_bytes / 1048576).toLocaleString('pt-BR')} MiB`;
  const faces = config.faces || {};
  const notice = config.simulated ? 'Exemplo fictício. Sua foto não será enviada a uma IA externa.' : 'Ao analisar, a foto será enviada ao Gemini. A chamada consome a cota da API.';
  $('analysis-notice').textContent = `${notice} ${faces.message || ''}`.trim();
  if (!config.simulated && !config.credentials_configured) $('analysis-notice').textContent = 'Configure a chave Gemini no backend para analisar. Você pode preencher os dados manualmente.';
}

async function loadConfig() {
  try {
    const response = await fetch('/health');
    if (!response.ok) throw new Error();
    const data = await response.json();
    applyConfig(data, response.headers.get('X-Offline-Cache') === 'true');
    await db.setting('config', data);
  } catch {
    const cached = await db.setting('config').catch(() => null);
    applyConfig(cached || DEFAULT_CONFIG, true);
    $('provider').textContent = cached ? `${cached.simulated ? 'Simulação' : 'Gemini'} · cópia local` : 'Sem conexão com o servidor';
    if (!cached) showError('Primeiro acesso sem internet: o app abre, mas confira as configurações quando conectar.');
  }
  initMaps();
  updateControls();
}

function fillDatalist(id: string, values: string[]): void {
  $(id).replaceChildren(...values.map((value) => {
    const option = document.createElement('option');
    option.value = value;
    return option;
  }));
}

/* Busca do servidor e guarda no celular; sem rede, usa a última cópia. */
async function cachedJson(path: string, key: string): Promise<Json> {
  if (online()) {
    try {
      const response = await fetch(path, {credentials: 'same-origin'});
      if (response.ok) {
        const data = await response.json();
        await db.setting(key, data).catch(() => {});
        return data;
      }
    } catch { /* cai para a cópia local */ }
  }
  return db.setting(key).catch(() => null);
}

async function loadForm() {
  applyForm(await cachedJson('/api/form', 'form'));
  paintChipGroups();
  fillDatalist('floor-options', form.floors);
}

/* ---------- termo de finalidade e orientações ---------- */

async function loadConsent() {
  consent = await cachedJson('/api/consent', 'consent');
  const accepted = await db.setting('consentAccepted').catch(() => null);
  const version = consent?.version || config?.consent_version || '1';
  consentOk = accepted === version;
  if (!consentOk) {
    $('consent-purpose').textContent = consent?.purpose || 'Levantamento acadêmico dos espaços do campus.';
    $('consent-legal').textContent = consent?.legal_basis || 'a definir com a universidade.';
    $('consent-items').replaceChildren(...(consent?.items || []).map((text: string) => { const li = document.createElement('li'); li.textContent = text; return li; }));
    $('consent-contact').textContent = consent?.contact || '';
    $('consent-dialog').showModal();
  }
  updateControls();
}

async function acceptConsent() {
  const version = consent?.version || config?.consent_version || '1';
  await db.setting('consentAccepted', version).catch(() => {});
  consentOk = true;
  $('consent-dialog').close();
  updateControls();
  if (!(await db.setting('guideSeen').catch(() => false))) openGuide();
}

function openGuide() {
  $('guide-dialog').showModal();
  db.setting('guideSeen', true).catch(() => {});
}

async function setSun(enabled: boolean): Promise<void> {
  document.documentElement.classList.toggle('sun', enabled);
  $('toggle-sun').setAttribute('aria-pressed', String(enabled));
  await db.setting('sun', enabled).catch(() => {});
}

async function loadSuggestions() {
  const cached = await db.setting('suggestions').catch(() => null);
  if (cached) {
    fillDatalist('building-options', cached.buildings || []);
    fillDatalist('name-options', cached.names || []);
  }
  catalog = await cachedJson('/api/buildings/catalog', 'catalog');
  if (!online()) return;
  try {
    const [catalog, used] = await Promise.all([
      fetch('/api/buildings').then((response) => response.json()).catch(() => ({names: []})),
      fetch('/api/suggestions').then((response) => response.json()).catch(() => ({})),
    ]);
    const merged = {
      buildings: [...new Set([...(used.buildings || []), ...(catalog.names || [])])],
      names: used.names || [],
    };
    fillDatalist('building-options', merged.buildings);
    fillDatalist('name-options', merged.names);
    await db.setting('suggestions', merged);
  } catch { /* o cache já preencheu o que dava */ }
}

/* ---------- foto ---------- */

function choosePhoto(file: File | null | undefined, source: string): void {
  if (!file || busy || saving || preparingBuilding) return;
  const types: Record<string, string> = {'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg'};
  const extensions: Record<string, string> = {jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', webp: 'image/webp'};
  const reportedType = file.type.toLowerCase();
  const mime = types[reportedType] || (reportedType && reportedType !== 'application/octet-stream' ? reportedType : extensions[(file.name.split('.').pop() || '').toLowerCase()]);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime) || file.size > (config?.max_image_bytes ?? 10485760)) {
    showError('Escolha uma foto JPEG, PNG ou WebP dentro do limite indicado.');
    return;
  }
  selectedFile = file.type === mime ? file : new File([file], file.name, {type: mime, lastModified: file.lastModified});
  tentativaSalvamento = null;
  photoSource = source;
  savedId = null;
  analysis = null;
  $('result').hidden = true;
  $('status').textContent = '';
  $('save-status').textContent = 'A coleta ainda não foi salva.';
  clearLocation();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(selectedFile!);
  for (const id of ['preview', 'analysis-preview', 'review-preview', 'quick-preview']) $(id).src = previewUrl;
  $('filename').textContent = `${file.name} · ${(file.size / 1024).toLocaleString('pt-BR', {maximumFractionDigits: 0})} KB`;
  $('photo-picker').hidden = true;
  $('preview-wrap').hidden = false;
  showError('');
  showStep(1, quickMode);
  $('exif-note').hidden = true;
  if (sala) { usarPontoDaSala(); return; }
  if (quickMode && $('same-point').checked && burstPoint) { restorePoint(burstPoint); return; }
  if (source === 'gallery') { useExif(selectedFile); return; }
  if (quickMode || (source === 'camera' && $('auto-gps').checked)) getLocation();
}

/* Foto da galeria com GPS gravado pela câmera: o ponto é o de onde ela foi tirada. */
async function useExif(file: File): Promise<void> {
  const fix = await readGps(file);
  if (file !== selectedFile) return;
  if (!fix) {
    if (quickMode) getLocation();
    return;
  }
  if (locationSource === 'manual') return;
  gpsGeneration++;
  locating = false;
  originalLocation = fix;
  setPoint(fix.latitude, fix.longitude, 'exif');
  const when = new Date(fix.captured_at).toLocaleString('pt-BR');
  const accuracy = fix.accuracy === null ? 'precisão desconhecida' : `±${Math.round(fix.accuracy)} m`;
  $('exif-note').textContent = `Ponto lido da própria foto (${accuracy}, ${when}). Confira no mapa; arraste para corrigir.`;
  $('exif-note').hidden = false;
  $('gps-status').textContent = 'Localização gravada na foto pela câmera.';
  $('quick-gps').textContent = `Ponto da foto · ${accuracy}.`;
  if (map) map.setView([fix.latitude, fix.longitude], 18);
  if (quickMode) { confirmedLocation = true; suggestBuilding(); checkNearby(); }
}

/* Rajada: repete o ponto da coleta anterior sem esperar o GPS. */
function restorePoint(saved: Json): void {
  gpsGeneration++;
  locating = false;
  originalLocation = saved.originalLocation;
  setPoint(saved.latitude, saved.longitude, saved.source);
  confirmedLocation = true;
  $('quick-gps').textContent = 'Mesmo ponto da coleta anterior (rajada).';
  suggestBuilding();
}

/* ---------- fotos adicionais ---------- */

function addExtraPhoto(file: File): void {
  if (!file) return;
  const max = Math.max(0, (config?.max_photos_total ?? 500) - 1);
  const type = (file.type || '').toLowerCase();
  if (!/^image\/(jpe?g|pjpeg|png|webp)$/.test(type) && !/\.(jpe?g|jfif|png|webp)$/i.test(file.name)) { showError('Use uma foto JPEG, PNG ou WebP.'); return; }
  if (file.size > (config?.max_image_bytes ?? 10485760)) { showError('Foto adicional maior que o limite.'); return; }
  if (extraFiles.length >= max) { showError(`No máximo ${max} fotos além da principal.`); return; }
  extraFiles.push(file);
  paintExtras();
}

function paintExtras() {
  for (const url of extraUrls) URL.revokeObjectURL(url);
  extraUrls = extraFiles.map((file) => URL.createObjectURL(file));
  for (const id of ['extra-list', 'quick-extra-list']) {
    $(id).replaceChildren(...extraFiles.map((_file, index) => {
      const item = document.createElement('figure');
      item.className = 'extra-item';
      const image = document.createElement('img');
      image.src = extraUrls[index];
      image.alt = `Foto adicional ${index + 1}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'text-button';
      remove.textContent = 'Remover';
      remove.setAttribute('aria-label', `Remover foto adicional ${index + 1}`);
      remove.addEventListener('click', () => { extraFiles.splice(index, 1); paintExtras(); });
      item.append(image, remove);
      return item;
    }));
  }
  updateControls();
}

function pickExtra(useCamera: boolean): void {
  const input = $('extra-camera');
  // Câmera: uma por vez. Galeria: várias de uma vez.
  if (useCamera) { input.setAttribute('capture', 'environment'); input.removeAttribute('multiple'); }
  else { input.removeAttribute('capture'); input.setAttribute('multiple', ''); }
  input.value = '';
  input.click();
}

/* ---------- coleta guiada pela planta da UED ---------- */

const CATEGORIA_DA_PLANTA: Record<string, string> = {laboratorio: 'laboratorio', banheiro: 'banheiro', circulacao: 'corredor', rampa: 'corredor',
  jardim: 'area_externa', patio: 'area_externa', convivencia: 'lanchonete'};

function andarDaPlanta(nivel: number): string {
  return nivel === 0 ? 'Térreo' : `${nivel}º andar`;
}

async function carregarSala() {
  const params = new URLSearchParams(location.search);
  const id = params.get('sala');
  const predioId = params.get('predio') || 'ued';
  if (!id) return;
  try {
    const resposta = await fetch(`/api/plantas/${encodeURIComponent(predioId)}`, {credentials: 'same-origin'});
    if (!resposta.ok) throw new Error('prédio não encontrado');
    const dados = await resposta.json();
    const f = dados.features.find((item: Json) => item.properties.tipo === 'ambiente' && item.properties.id === id);
    if (!f) throw new Error('ambiente não encontrado');
    const p = f.properties;
    const [lng, lat] = typeof p.rotulo === 'string' ? JSON.parse(p.rotulo) : p.rotulo;
    const andar = (dados.properties?.andares || []).find((a: Json) => a.nivel === p.andar)?.nome || andarDaPlanta(p.andar);
    sala = {id: p.id, nome: p.nome, nivel: p.andar, andar, categoria: p.categoria, lat, lng,
      predioId, predio: dados.properties?.nome || predioId.toUpperCase()};
  } catch {
    showError('Não foi possível abrir a sala escolhida no mapa. Abra o mapa interno de novo ou colete sem a planta.');
    return;
  }
  $('room-name').textContent = sala.nome;
  $('room-info').textContent = `${sala.predio} · ${sala.andar} · código ${sala.id}`;
  const volta = `/planta?predio=${encodeURIComponent(predioId)}#${encodeURIComponent(sala.id)}`;
  $('room-change').href = volta;
  $('next-room').href = volta;
  $('room-banner').querySelector('.eyebrow')!.textContent = `COLETANDO PELO MAPA INTERNO · ${sala.predio}`;
  $('room-banner').hidden = false;
  $('next-room').hidden = false;
  aplicarSala();
}

/* Campos da coleta a partir da sala. Chamado de novo a cada coleta nova da mesma sala. */
function aplicarSala() {
  if (!sala) return;
  buildingEdited = true;
  $('building').value = sala.predio;
  $('quick-building').value = sala.predio;
  setFloor(andarDaPlanta(sala.nivel));
  $('code').value = sala.id;
  for (const id of ['place-name', 'quick-name']) { $(id).value = sala.nome; $(id).dataset.edited = 'true'; }
  if (CATEGORIA_DA_PLANTA[sala.categoria]) setCategory(CATEGORIA_DA_PLANTA[sala.categoria]);
}

/* O ponto é o centro da sala na planta: dentro do prédio o GPS erra mais do que isso. */
function usarPontoDaSala() {
  gpsGeneration++;
  locating = false;
  originalLocation = null;
  setPoint(sala.lat, sala.lng, 'manual');
  confirmedLocation = true;
  $('gps-status').textContent = `Ponto da sala ${sala.nome} no mapa interno (${sala.predio}, aproximado). Arraste no mapa se precisar.`;
  $('quick-gps').textContent = `Ponto da planta: ${sala.nome}.`;
  if (map) map.setView([sala.lat, sala.lng], 19);
  checkNearby();
}

function sairDaSala() {
  sala = null;
  $('room-banner').hidden = true;
  $('next-room').hidden = true;
  buildingEdited = false;
  $('code').value = '';
  for (const id of ['place-name', 'quick-name']) { $(id).value = ''; delete $(id).dataset.edited; }
  history.replaceState(null, '', location.pathname);
  autoName();
  if (selectedFile && !savedId) {
    clearLocation();
    if (photoSource === 'camera' && $('auto-gps').checked) getLocation();
  }
}

/* ---------- localização ---------- */

function clearLocation() {
  gpsGeneration++;
  locating = false;
  originalLocation = null;
  locationSource = 'unknown';
  confirmedLocation = false;
  invalidateBuildingSuggestion();
  $('latitude').value = '';
  $('longitude').value = '';
  if (marker) { marker.remove(); marker = null; }
  if (accuracyCircle) { accuracyCircle.remove(); accuracyCircle = null; }
  $('gps-status').textContent = 'Use o GPS ou marque no mapa para continuar.';
  $('point-summary').textContent = 'Nenhum ponto selecionado';
  $('quick-gps').textContent = 'GPS aguardando.';
  updateControls();
}

function setPoint(lat: number, lng: number, source: string): void {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
  if (source === 'manual') { gpsGeneration++; locating = false; }
  $('latitude').value = lat.toFixed(7);
  $('longitude').value = lng.toFixed(7);
  locationSource = source;
  confirmedLocation = false;
  invalidateBuildingSuggestion();
  $('point-summary').textContent = `${lat.toFixed(6)}, ${lng.toFixed(6)} · ${source === 'gps' ? 'GPS' : source === 'exif' ? 'GPS da foto' : 'Ponto manual'}`;
  if (map) {
    if (!marker) {
      marker = L.marker([lat, lng], {draggable: true}).addTo(map);
      marker.on('dragend', () => { const p = marker!.getLatLng(); setPoint(p.lat, p.lng, 'manual'); });
    } else marker.setLatLng([lat, lng]);
  }
  updateControls();
}

function describeFix(position: GeolocationPosition): string {
  const accuracy = Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null;
  return `Precisão ${accuracy === null ? 'desconhecida' : `±${Math.round(accuracy)} m`} · ${new Date(position.timestamp).toLocaleTimeString('pt-BR')}.`;
}

function acceptFix(position: GeolocationPosition): void {
  originalLocation = {latitude: position.coords.latitude, longitude: position.coords.longitude,
    accuracy: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
    captured_at: new Date(position.timestamp).toISOString()};
  setPoint(originalLocation.latitude, originalLocation.longitude, 'gps');
  const accuracy = originalLocation.accuracy;
  const warning = accuracy === null || accuracy > 30 ? ' Precisão baixa ou desconhecida: confira e corrija o ponto.' : '';
  $('gps-status').textContent = `${describeFix(position)}${warning || ' Confira o ponto e confirme para continuar.'}`;
  $('quick-gps').textContent = `Ponto pronto · ${describeFix(position)}${warning}`;
  if (map) {
    map.setView([originalLocation.latitude, originalLocation.longitude], 18);
    if (accuracyCircle) accuracyCircle.remove();
    if (accuracy !== null) accuracyCircle = L.circle([originalLocation.latitude, originalLocation.longitude], {radius: accuracy, color: '#0a4f93', weight: 1}).addTo(map);
  }
  // No modo rápido não existe etapa de confirmação: o ponto vale assim que chega.
  if (quickMode && selectedFile) { confirmedLocation = true; suggestBuilding(); checkNearby(); }
}

const GPS_ERRORS: Record<number, string> = {1: 'Permissão negada. Libere o GPS nas configurações do navegador ou marque no mapa.', 2: 'Localização indisponível. Tente em uma área aberta ou marque no mapa.', 3: 'O GPS demorou a responder. Tente novamente ou marque no mapa.'};

function getLocation() {
  if (busy || saving) return;
  if (!window.isSecureContext || !navigator.geolocation) {
    $('gps-status').textContent = 'GPS exige HTTPS no celular. Marque no mapa ou informe coordenadas manualmente.';
    $('quick-gps').textContent = 'GPS exige HTTPS. Marque o ponto no mapa pelo formulário completo.';
    return;
  }
  // GPS contínuo com leitura recente: usa na hora, sem pedir outra.
  if (watchId !== null && lastWatchFix && Date.now() - lastWatchFix.timestamp < 15000) {
    gpsGeneration++;
    locating = false;
    acceptFix(lastWatchFix);
    return;
  }
  const generation = ++gpsGeneration;
  locating = true;
  locateStartedAt = Date.now();
  confirmedLocation = false;
  $('gps-status').textContent = 'Obtendo uma leitura nova do GPS…';
  $('quick-gps').textContent = 'Obtendo o ponto…';
  updateControls();
  navigator.geolocation.getCurrentPosition((position) => {
    if (generation !== gpsGeneration) return;
    locating = false;
    acceptFix(position);
  }, (error) => {
    if (generation !== gpsGeneration) return;
    locating = false;
    $('gps-status').textContent = GPS_ERRORS[error.code] ?? 'Não foi possível obter GPS. Marque o ponto no mapa.';
    $('quick-gps').textContent = GPS_ERRORS[error.code] ?? 'Sem GPS. Use o formulário completo.';
    updateControls();
  }, {enableHighAccuracy: true, timeout: 20000, maximumAge: 0});
}

/* GPS contínuo: o ponto já está pronto quando a foto é tirada. */
function setWatch(enabled: boolean): void {
  if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; lastWatchFix = null; }
  if (!enabled || !window.isSecureContext || !navigator.geolocation) return;
  watchId = navigator.geolocation.watchPosition((position) => {
    lastWatchFix = position;
    if (saving) return;
    if (locating) {
      // Leitura contínua feita depois do pedido também é nova: não espera o pedido avulso.
      if (position.timestamp >= locateStartedAt - 1000 && locationSource !== 'manual' && locationSource !== 'exif') {
        gpsGeneration++;
        locating = false;
        acceptFix(position);
      }
      return;
    }
    // Só assume sozinho quando ainda não há ponto ou quando a leitura é melhor.
    const better = !originalLocation || (position.coords.accuracy ?? 1e9) < (originalLocation.accuracy ?? 1e9);
    if (locationSource !== 'manual' && locationSource !== 'exif' && !(quickMode && $('same-point').checked && burstPoint) && better) { gpsGeneration++; acceptFix(position); }
  }, () => {}, {enableHighAccuracy: true, maximumAge: 15000, timeout: 30000});
}

function initMaps() {
  if (map) return;
  // Abre no campus: o servidor só busca mosaicos a partir de TILE_MIN_ZOOM (12). Abrir no
  // Brasil inteiro (zoom 3) pedia mosaicos recusados e acendia o aviso de mapa indisponível.
  map = L.map('map').setView(CAMPUS, 16);
  recordsMap = L.map('records-map').setView(CAMPUS, 16);
  const attribution = document.createElement('a');
  attribution.href = 'https://www.openstreetmap.org/copyright';
  attribution.textContent = config.map_attribution;
  for (const current of [map, recordsMap]) {
    L.tileLayer(config.map_tile_url, {maxZoom: config.map_max_zoom || 19, minZoom: config.map_min_zoom || 0,
      attribution: attribution.outerHTML}).addTo(current)
      .on('tileerror', () => { $('map-status').textContent = 'Mapa base indisponível ou fora da área baixada. GPS e coordenadas manuais continuam funcionando.'; });
  }
  recordsLayer = L.featureGroup().addTo(recordsMap);
  map.on('click', (event) => { if (!busy && !saving && !preparingBuilding) setPoint(event.latlng.lat, event.latlng.lng, 'manual'); });
  const location = point();
  if (location) {
    const wasConfirmed = confirmedLocation;
    setPoint(location.latitude, location.longitude, locationSource);
    confirmedLocation = wasConfirmed;
    map.setView([location.latitude, location.longitude], 18);
  }
}

/* ---------- mapa offline ---------- */

function tileUrls(bounds: L.LatLngBounds, zoom: number): string[] {
  const template = config?.map_tile_url || DEFAULT_CONFIG.map_tile_url;
  const toTile = (lat: number, lng: number) => {
    const n = 2 ** zoom;
    const x = Math.floor((lng + 180) / 360 * n);
    const radians = lat * Math.PI / 180;
    const y = Math.floor((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2 * n);
    return {x: Math.max(0, Math.min(n - 1, x)), y: Math.max(0, Math.min(n - 1, y))};
  };
  const first = toTile(bounds.getNorth(), bounds.getWest());
  const last = toTile(bounds.getSouth(), bounds.getEast());
  const urls = [];
  for (let x = Math.min(first.x, last.x); x <= Math.max(first.x, last.x); x++) {
    for (let y = Math.min(first.y, last.y); y <= Math.max(first.y, last.y); y++) {
      urls.push(template.replace('{z}', zoom).replace('{x}', x).replace('{y}', y).replace('{s}', 'a').replace('{r}', ''));
    }
  }
  return urls;
}

async function saveTiles() {
  if (!map || !navigator.serviceWorker?.controller) {
    $('tiles-status').textContent = 'O mapa offline precisa que o app esteja instalado e online ao menos uma vez.';
    return;
  }
  const bounds = map.getBounds();
  const zoom = Math.max(14, Math.min(18, map.getZoom()));
  const urls = [...tileUrls(bounds, zoom), ...tileUrls(bounds, Math.min(19, zoom + 1))];
  const budget = config?.offline_tile_budget ?? 400;
  if (urls.length > budget) {
    $('tiles-status').textContent = `Área grande demais (${urls.length} mosaicos, limite ${budget}). Aproxime o mapa e tente de novo.`;
    return;
  }
  $('tiles-status').textContent = `Baixando ${urls.length} mosaicos desta área…`;
  navigator.serviceWorker.controller.postMessage({type: 'prefetch-tiles', urls});
}

function wireServiceWorkerMessages() {
  navigator.serviceWorker?.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type === 'tiles-progress') $('tiles-status').textContent = `Baixando mapa offline: ${data.done} de ${data.total}…`;
    if (data.type === 'tiles-done') $('tiles-status').textContent = `Mapa offline pronto: ${data.saved} novos mosaicos (${data.done} verificados).`;
    if (data.type === 'tiles-cleared') $('tiles-status').textContent = 'Mapas offline apagados.';
    if (data.type === 'tile-count') $('tiles-status').textContent = data.count ? `${data.count} mosaicos guardados para uso offline.` : 'Nenhum pedaço do mapa guardado ainda.';
  });
}

/* ---------- análise ---------- */

function list(id: string, items: string[], empty: string): void {
  $(id).replaceChildren(...(items.length ? items : [empty]).map((text) => { const li = document.createElement('li'); li.textContent = text; return li; }));
}

function render(data: Json): void {
  analysis = data;
  const suggestion = data.suggestion;
  setCategory(suggestion.categoria_sugerida);
  $('final-description').value = suggestion.descricao_visual;
  $('reviewed').checked = false;
  $('result-meta').textContent = `${data.simulated ? 'SIMULAÇÃO' : 'Gemini'} · ${data.model}`;
  $('category').textContent = labels[suggestion.categoria_sugerida] ?? suggestion.categoria_sugerida;
  $('description').textContent = suggestion.descricao_visual;
  list('objects', suggestion.objetos.map((o: Json) => `${o.tipo} (${labels[o.estado] ?? o.estado}) — ${o.observacao}`), 'Nenhum objeto informado.');
  list('texts', suggestion.textos_visiveis, 'Nenhum texto informado.');
  list('limitations', suggestion.limitacoes, 'A revisão humana continua necessária.');
  $('usage').textContent = data.usage ? `Tokens totais: ${data.usage.total_tokens ?? '—'} · entrada: ${data.usage.input_tokens ?? '—'} · saída: ${data.usage.output_tokens ?? '—'}` : '';
  $('json').textContent = JSON.stringify(data, null, 2);
  $('result').hidden = false;
}

async function analyzePhoto() {
  if (busy || saving || savedId || !config || !selectedFile || !point() || !confirmedLocation) return;
  if (!online()) { showError('Sem internet. Marque “analisar ao enviar” e siga coletando.'); return; }
  busy = true;
  updateControls();
  $('result').setAttribute('aria-busy', 'true');
  $('status').textContent = `Analisando a foto. Aguarde até ${config.timeout_seconds ?? 90} segundos…`;
  showError('');
  const body = new FormData();
  body.append('image', selectedFile);
  body.append('consent', 'true');
  try {
    const response = await fetch('/api/analyze', {method: 'POST', body, credentials: 'same-origin'});
    if (!response.ok && !response.headers.get('content-type')?.includes('application/json')) {
      throw new Error(`O servidor da coleta não concluiu o pedido (HTTP ${response.status}). Sua foto continua selecionada.`);
    }
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Não foi possível analisar a imagem.');
    render(data);
    $('status').textContent = 'Análise concluída. Confira as sugestões e avance para revisar.';
  } catch (error) {
    showError(error instanceof TypeError ? 'Falha de conexão. Sua foto foi preservada. Marque “analisar ao enviar” ou continue sem IA.' : msg(error));
    $('status').textContent = analysis ? 'A análise anterior foi mantida.' : '';
  } finally {
    busy = false;
    $('result').setAttribute('aria-busy', 'false');
    updateControls();
  }
}

/* ---------- salvar na fila ---------- */

function buildRecord(name: string): Json {
  const location = point();
  return {
    client_id: crypto.randomUUID(),
    queued_at: new Date().toISOString(),
    name,
    building: currentBuilding(),
    floor: currentFloor(),
    notes: $('notes').value,
    tags: [...selectedTags],
    code: $('code').value.trim(),
    consent_version: consent?.version || config?.consent_version || null,
    photo_source: photoSource,
    original_location: originalLocation,
    location,
    location_source: locationSource,
    location_confirmed: true,
    analysis,
    reviewed: $('reviewed').checked,
    final_category: $('final-category').value,
    final_description: $('final-description').value,
  };
}

/* Recusa antes de perder a foto: avisa quando o espaço do navegador está acabando. */
async function checkSpace() {
  const space = await db.storage();
  if (!space) return;
  const needed = (selectedFile?.size || 0) + extraFiles.reduce((sum, file) => sum + file.size, 0);
  if (space.free < needed * 2) {
    throw new Error('o espaço do navegador acabou. Envie a fila ou salve uma cópia dela antes de continuar');
  }
}

async function saveCollection(name: string): Promise<{record: Json; direct: boolean; analysisError?: string}> {
  const record = tentativaSalvamento?.record || buildRecord(name);
  const item: db.QueueItem = tentativaSalvamento || {
    client_id: record.client_id,
    record,
    photo: selectedFile!,
    extraPhotos: [...extraFiles],
    // Até este número de fotos vai junto com a coleta; as outras seguem uma a uma (sync.js).
    maxPerRequest: config?.max_photos_per_record ?? 4,
    photoKeys: extraFiles.map(() => crypto.randomUUID()),
    photoName: selectedFile!.name || 'coleta.jpg',
    analyzeOnSync: $('analyze-on-sync').checked && !analysis,
    state: db.STATES.pending,
    attempts: 0,
    createdAt: record.queued_at,
    lastError: '',
  };
  let direct = false;
  try {
    await checkSpace();
    await db.enqueue(item);
  } catch (localError) {
    tentativaSalvamento = item;
    errors.report({message: `Fila local indisponível: ${localError instanceof Error ? localError.name : 'erro sem causa'}`, source: 'coleta/fila-local'});
    if (!online()) throw new Error(`${db.storageError(localError)} Sem internet, não foi possível enviar diretamente. Mantenha esta tela aberta e tente salvar quando conectar.`);
    const progresso = (texto: string) => {
      $('save-status').textContent = texto;
      $('quick-status').textContent = texto;
    };
    progresso('O armazenamento local falhou. Enviando diretamente ao servidor; mantenha esta tela aberta…');
    try { await sync.sendDirect(item, progresso); }
    catch (error) {
      throw new Error(`O armazenamento local falhou e o envio direto não terminou. ${msg(error)} As fotos e os dados continuam nesta tela. Toque em salvar para retomar a mesma coleta, sem duplicá-la. Não feche a página.`);
    }
    direct = true;
  }
  tentativaSalvamento = null;
  await refreshQueueBadge().catch(() => {});
  lastFields = {name, nameEdited: Boolean($('place-name').dataset.edited || $('quick-name').dataset.edited),
    building: currentBuilding(), floor: $('floor').value, floorOther: $('floor-other').value,
    category: $('final-category').value, tags: [...selectedTags], notes: $('notes').value,
    description: $('final-description').value, code: $('code').value};
  const location = point();
  burstPoint = location ? {...location, source: locationSource, originalLocation} : null;
  if (!direct) {
    sync.flush();
    sync.registerBackgroundSync();
    warnSpace();
  }
  return {record, direct, analysisError: item.analysisError};
}

async function warnSpace() {
  const space = await db.storage();
  if (space && space.ratio > 0.8) {
    showError(`O espaço do navegador está ${Math.round(space.ratio * 100)}% cheio. Envie a fila ou salve uma cópia dela em “Fila”.`);
  }
}

function validateBeforeSave() {
  if (!selectedFile) { showError('Escolha uma foto.'); return false; }
  if (locating || !point()) { showError('A localização é obrigatória. Use o GPS ou marque no mapa.'); return false; }
  if ((locationSource === 'gps' || locationSource === 'exif') && !originalLocation) { showError('Leitura de GPS incompleta. Tente obter a localização de novo.'); return false; }
  if ($('floor').value === 'outro' && !currentFloor()) { showError('Informe o andar escolhido em Outro.'); $('floor-other').focus(); return false; }
  return true;
}

function rememberContext() {
  if (!$('keep-context').checked) { context = {building: '', floor: '', category: 'desconhecido'}; return; }
  context = {building: currentBuilding(), floor: $('floor').value, category: $('final-category').value};
}

async function saveRecord(event?: Event): Promise<void> {
  event?.preventDefault();
  if (busy || saving || savedId) return;
  if (currentStep !== 4 && !quickMode) return;
  if (!validateBeforeSave()) { if (!point()) showStep(2); return; }
  const name = ($('place-name').value.trim() || suggestedName());
  buildingLookupGeneration++;
  buildingLookupKey = null;
  saving = true;
  updateControls();
  showError('');
  $('save-status').textContent = 'Guardando no celular…';
  try {
    const {record, direct, analysisError} = await saveCollection(name);
    savedId = record.client_id;
    releasePhotos();
    rememberContext();
    $('success-heading').textContent = direct ? 'Coleta salva!' : 'Coleta na fila!';
    $('success-message').textContent = direct
      ? `${record.name} foi salva no servidor com todas as fotos. O armazenamento local do celular estava indisponível, então o envio foi direto.${analysisError ? ` A coleta foi salva, mas a análise da IA falhou: ${analysisError}` : ''}`
      : online()
      ? `${name} entrou na fila e está sendo enviada. O servidor borra os rostos e salva tudo.`
      : `${name} ficou guardada no celular. Envie quando houver internet: a fila mantém tudo.`;
    $('save-status').textContent = direct ? 'Salvamento confirmado pelo servidor.' : 'Coleta na fila do celular.';
    showStep(5);
  } catch (error) {
    errors.report({message: `Falha ao guardar coleta: ${error instanceof Error ? error.name : 'erro sem causa'}`, source: 'coleta/guardar'});
    showError(`Não foi possível guardar a coleta no celular. ${db.storageError(error)}`);
    $('save-status').textContent = 'O formulário foi preservado.';
  } finally {
    saving = false;
    updateControls();
  }
}

async function quickSave(takeNext: boolean): Promise<void> {
  if (saving || busy) return;
  if (!validateBeforeSave()) return;
  const name = $('quick-name').value.trim() || suggestedName();
  saving = true;
  updateControls();
  $('quick-status').textContent = 'Guardando…';
  try {
    const {direct, analysisError} = await saveCollection(name);
    context = {building: $('quick-building').value.trim(), floor: $('floor').value, category: $('final-category').value};
    $('quick-status').textContent = direct
      ? `“${name}” salva no servidor por envio direto.${analysisError ? ' A análise da IA falhou; confira o registro.' : ''}`
      : online() ? `“${name}” na fila e a caminho do servidor.` : `“${name}” guardada no celular.`;
    resetDraft(true);
    if (takeNext) { $('camera').value = ''; $('camera').click(); }
  } catch (error) {
    errors.report({message: `Falha ao guardar coleta: ${error instanceof Error ? error.name : 'erro sem causa'}`, source: 'coleta/guardar-rapido'});
    $('quick-status').textContent = `Não foi possível guardar. ${db.storageError(error)}`;
  } finally {
    saving = false;
    updateControls();
  }
}

/* O IndexedDB já confirmou a gravação: não reter imagens decodificadas na tela de sucesso. */
function releasePhotos(): void {
  selectedFile = null;
  extraFiles = [];
  paintExtras();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  for (const id of ['preview', 'analysis-preview', 'review-preview', 'quick-preview']) $(id).removeAttribute('src');
  for (const id of ['image', 'camera', 'extra-camera']) $(id).value = '';
}

function resetDraft(keepContext: boolean): void {
  tentativaSalvamento = null;
  releasePhotos();
  savedId = null; analysis = null; photoSource = 'gallery';
  buildingEdited = false;
  $('code').value = '';
  $('exif-note').hidden = true;
  $('nearby-warning').hidden = true;
  clearLocation();
  for (const id of ['image', 'camera', 'notes', 'final-description']) $(id).value = '';
  $('reviewed').checked = false;
  $('result').hidden = true; $('preview-wrap').hidden = true; $('photo-picker').hidden = false;
  $('status').textContent = '';
  for (const id of ['place-name', 'quick-name']) { $(id).value = ''; delete $(id).dataset.edited; }
  if (keepContext) {
    $('building').value = context.building;
    $('quick-building').value = context.building;
    $('floor').value = context.floor;
    $('floor-other-wrap').hidden = context.floor !== 'outro';
    $('final-category').value = context.category;
    buildingEdited = Boolean(context.building);
    $('save-status').textContent = 'Prédio, andar e categoria foram mantidos. Confira antes de salvar.';
  } else {
    selectedTags = new Set();
    $('building').value = ''; $('quick-building').value = '';
    $('floor').value = ''; $('floor-other-wrap').hidden = true;
    $('final-category').value = 'desconhecido';
    $('save-status').textContent = 'A coleta ainda não foi salva.';
  }
  aplicarSala();
  paintChipGroups();
  autoName();
  showError('');
  showStep(1);
}

function newRecord() {
  if (busy || saving) return;
  if (selectedFile && !savedId && !confirm('Esta coleta ainda não foi salva. Descartar e recomeçar?')) return;
  resetDraft($('keep-context').checked);
}

/* Duplicar: mesmos dados da coleta anterior, só falta a foto nova (VEL-07). */
function duplicateRecord() {
  if (busy || saving || !lastFields) return;
  const fields = lastFields;
  resetDraft(false);
  $('building').value = fields.building;
  $('quick-building').value = fields.building;
  buildingEdited = Boolean(fields.building);
  $('floor').value = fields.floor;
  $('floor-other').value = fields.floorOther;
  $('floor-other-wrap').hidden = fields.floor !== 'outro';
  $('final-category').value = fields.category;
  selectedTags = new Set(fields.tags);
  $('notes').value = fields.notes;
  $('final-description').value = fields.description;
  $('code').value = fields.code;
  for (const id of ['place-name', 'quick-name']) {
    $(id).value = fields.name;
    if (fields.nameEdited) $(id).dataset.edited = 'true';
  }
  paintChipGroups();
  if (!fields.nameEdited) autoName();
  $('save-status').textContent = 'Dados copiados da coleta anterior. Tire a foto nova e confira nome e código.';
  $('camera').value = '';
  $('camera').click();
}

/* ---------- fila ---------- */

const QUEUE_LABELS = {pending: 'Na fila', sending: 'Enviando', failed: 'Falhou', done: 'Enviada'};

async function refreshQueueBadge() {
  const counts = await db.counts().catch(() => null);
  if (!counts) return;
  $('queue-badge').textContent = String(counts.waiting);
  $('queue-badge').hidden = counts.waiting === 0;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toLocaleString('pt-BR', {maximumFractionDigits: 1})} GB`;
  return `${Math.round(bytes / 1048576).toLocaleString('pt-BR')} MB`;
}

async function paintQueueInfo() {
  const [lastSync, lastCheck, space] = await Promise.all([
    db.setting('lastSync').catch(() => null), db.setting('lastCheck').catch(() => null), db.storage()]);
  const parts = [lastSync ? `Último envio: ${new Date(lastSync).toLocaleString('pt-BR')}.` : 'Nenhum envio feito deste celular ainda.'];
  if (lastCheck) parts.push(`Última conferência com o servidor: ${new Date(lastCheck).toLocaleString('pt-BR')}.`);
  $('sync-info').textContent = parts.join(' ');
  const storage = $('storage-status');
  if (!space) { storage.textContent = 'O navegador não informa o espaço livre. Salve uma cópia da fila ao fim do dia.'; return; }
  const percent = Math.round(space.ratio * 100);
  storage.textContent = `Espaço do navegador: ${formatBytes(space.usage)} usados de ${formatBytes(space.quota)} (${percent}%).`
    + (space.persisted ? ' Protegido contra limpeza automática.' : ' O navegador pode apagar a fila se o celular ficar sem espaço: salve uma cópia.');
  storage.classList.toggle('queue-error', space.ratio > 0.8);
}

async function checkServer() {
  if (!online()) { $('queue-status').textContent = 'Sem internet: não dá para conferir com o servidor agora.'; return; }
  $('check-server').disabled = true;
  $('queue-status').textContent = 'Conferindo com o servidor…';
  try {
    const result = await sync.checkServer();
    await renderQueue();
    $('queue-status').textContent = `Conferidas ${result.checked}: ${result.confirmed + result.recovered} estão no servidor`
      + (result.recovered ? ` (${result.recovered} chegaram sem o celular saber)` : '')
      + (result.missing ? `, ${result.missing} enviada(s) não estão mais lá` : '') + '.';
  } catch (error) {
    $('queue-status').textContent = `Não foi possível conferir: ${msg(error)}`;
  } finally {
    $('check-server').disabled = false;
  }
}

async function exportQueue() {
  try {
    const {blob, count} = await db.exportQueue();
    if (!count) { $('queue-status').textContent = 'Nada para copiar: não há coletas esperando envio.'; return; }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `fila-coleta-fcte-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    $('queue-status').textContent = `Cópia com ${count} coleta(s) salva em Downloads. Guarde fora do navegador (Drive, computador).`;
  } catch (error) {
    $('queue-status').textContent = `Não foi possível salvar a cópia: ${msg(error)}`;
  }
}

async function importQueue(file: File | undefined): Promise<void> {
  if (!file) return;
  try {
    const {added, skipped} = await db.importQueue(file);
    await refreshQueueBadge();
    await renderQueue();
    $('queue-status').textContent = `${added} coleta(s) restaurada(s) na fila${skipped ? `, ${skipped} já estavam aqui ou inválidas` : ''}.`;
    if (added) sync.flush();
  } catch (error) {
    $('queue-status').textContent = `Não foi possível restaurar: ${msg(error)}`;
  }
}

async function renderQueue() {
  for (const url of queueObjectUrls) URL.revokeObjectURL(url);
  queueObjectUrls = [];
  let items = [];
  try { items = await db.all(); } catch { $('queue-status').textContent = 'Não foi possível ler a fila local.'; return; }
  const counts = await db.counts();
  $('queue-status').textContent = items.length
    ? `${counts.waiting} aguardando envio · ${counts.done} já enviada(s).`
    : 'A fila está vazia. Tudo que você coletou já foi enviado.';
  paintQueueInfo();
  $('queue-list').replaceChildren(...items.slice().reverse().map((item) => {
    const article = document.createElement('article');
    article.className = `record queue-item state-${item.state}`;
    if (item.photo) {
      const url = URL.createObjectURL(item.photo);
      queueObjectUrls.push(url);
      const image = document.createElement('img');
      image.src = url; image.alt = `Foto: ${item.record.name}`; image.loading = 'lazy';
      article.append(image);
    }
    const title = document.createElement('h2');
    title.textContent = item.record.name;
    const info = document.createElement('p');
    const privacy = item.privacy ? ` · ${(item.privacy as Json).faces_blurred || 0} rosto(s) e ${(item.privacy as Json).plates_blurred || 0} placa(s) borrados` : '';
    const extras = item.extraPhotos?.length ? ` · +${item.extraPhotos.length} foto(s)` : '';
    info.textContent = `${QUEUE_LABELS[item.state] || item.state} · ${item.record.building || 'sem prédio'} · ${item.record.floor || 'sem andar'} · ${new Date(item.createdAt).toLocaleString('pt-BR')}${extras}${privacy}`;
    article.append(title, info);
    if (item.serverMissing) {
      const note = document.createElement('p');
      note.className = 'queue-error';
      note.textContent = 'Foi enviada, mas não está mais no servidor (excluída ou apagada pelo prazo de guarda).';
      article.append(note);
    } else if (item.serverChecked && item.state === db.STATES.done) {
      const note = document.createElement('p');
      note.className = 'note';
      note.textContent = `Confirmada no servidor em ${new Date(item.serverChecked).toLocaleString('pt-BR')}.`;
      article.append(note);
    }
    if (item.duplicate) {
      const note = document.createElement('p');
      note.className = 'note';
      note.textContent = 'Já estava salva no servidor: o reenvio não criou duplicata.';
      article.append(note);
    }
    if (item.analysisError) {
      const note = document.createElement('p');
      note.className = 'note';
      note.textContent = `Salva, mas a análise falhou: ${item.analysisError}`;
      article.append(note);
    }
    if (item.lastError) {
      const error = document.createElement('p');
      error.className = 'queue-error';
      error.textContent = item.lastError;
      article.append(error);
    }
    if (item.state !== db.STATES.done) {
      const actions = document.createElement('div');
      actions.className = 'records-toolbar';
      const retry = document.createElement('button');
      retry.className = 'secondary';
      retry.textContent = 'Tentar enviar agora';
      retry.addEventListener('click', async () => { retry.disabled = true; await sync.retry(item.client_id); await renderQueue(); });
      const drop = document.createElement('button');
      drop.className = 'text-button';
      drop.textContent = 'Descartar';
      drop.addEventListener('click', async () => {
        if (!confirm(`Descartar “${item.record.name}”? A foto será apagada do celular e nada será enviado.`)) return;
        await db.remove(item.client_id);
        await refreshQueueBadge();
        await renderQueue();
      });
      actions.append(retry, drop);
      article.append(actions);
    }
    return article;
  }));
}

/* ---------- coletas salvas: ver records.js ---------- */

function loadRecords() {
  return records.load();
}

/* ---------- catálogo de prédios ---------- */

function invalidateBuildingSuggestion() {
  buildingLookupGeneration++;
  buildingLookupKey = null;
  if (!buildingEdited) { $('building').value = ''; $('quick-building').value = ''; }
  $('building-status').textContent = 'O prédio será consultado no catálogo após confirmar a localização. O GPS não informa o andar.';
  $('building-progress').textContent = '';
}

async function suggestBuilding() {
  const location = point();
  if (!location || !confirmedLocation) return;
  if (buildingEdited) {
    $('building-progress').textContent = 'O nome informado por você foi mantido. Confira se corresponde ao novo ponto.';
    return;
  }
  const accuracy = locationSource === 'gps' || locationSource === 'exif' ? originalLocation?.accuracy ?? null : null;
  if (!online()) {
    applyBuildingSuggestion(geo.suggest(catalog, {...location, accuracy}), true);
    return;
  }
  const key = JSON.stringify({...location, accuracy});
  if (key === buildingLookupKey) return;
  buildingLookupKey = key;
  const generation = ++buildingLookupGeneration;
  $('building-status').textContent = 'Consultando o catálogo de prédios da equipe…';
  $('building-progress').textContent = 'Consultando o catálogo local…';
  try {
    const response = await fetch('/api/buildings/suggest', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: key,
      credentials: 'same-origin', signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (generation !== buildingLookupGeneration || saving || savedId) return;
    if (buildingEdited) return;
    applyBuildingSuggestion(data, false);
  } catch {
    if (generation !== buildingLookupGeneration || saving || savedId || buildingEdited) return;
    buildingLookupKey = null;
    // Servidor fora do ar: usa o catálogo guardado no celular.
    applyBuildingSuggestion(geo.suggest(catalog, {...location, accuracy}), true);
  }
}

function applyBuildingSuggestion(data: Json, local: boolean): void {
  if (buildingEdited) return;
  const where = local ? 'catálogo guardado no celular' : 'catálogo';
  if (data.status === 'match' && data.building) {
    $('building').value = data.building.name;
    $('quick-building').value = data.building.name;
    $('building-status').textContent = `${data.message} Fonte: ${data.building.source || 'catálogo da equipe'}. Andar deve ser informado por você.`;
    $('building-progress').textContent = `Prédio sugerido pelo ${where}: ${data.building.name}. Confira na revisão.`;
    autoName();
  } else {
    $('building').value = '';
    $('quick-building').value = '';
    $('building-status').textContent = data.message || 'Prédio não identificado. Preencha o nome manualmente.';
    $('building-progress').textContent = `Sem sugestão no ${where}. Informe o prédio na revisão.`;
  }
}

/* ---------- possível duplicata ---------- */

async function checkNearby() {
  const location = point();
  const box = $('nearby-warning');
  if (!location || !online()) { box.hidden = true; return; }
  const generation = ++nearbyGeneration;
  try {
    const params = new URLSearchParams({latitude: location.latitude, longitude: location.longitude, floor: currentFloor()});
    const response = await fetch(`/api/records/nearby?${params}`, {credentials: 'same-origin', signal: AbortSignal.timeout(8000)});
    if (!response.ok || generation !== nearbyGeneration) return;
    const data = await response.json();
    if (!data.records.length) { box.hidden = true; return; }
    const title = document.createElement('strong');
    title.textContent = `Já há ${data.records.length} coleta(s) a menos de ${Math.round(data.radius_m)} m daqui. Não é o mesmo espaço?`;
    const list = document.createElement('ul');
    for (const record of data.records.slice(0, 5)) {
      const item = document.createElement('li');
      item.textContent = `${record.name} · ${record.floor || 'sem andar'} · ${record.distance_m} m${record.collected_by ? ` · ${record.collected_by}` : ''}`;
      list.append(item);
    }
    box.replaceChildren(title, list);
    box.hidden = false;
  } catch { box.hidden = true; }
}

async function goNext() {
  if (busy || saving || preparingBuilding || !selectedFile) return;
  showError('');
  if (currentStep === 2) {
    if (locating || !point()) { showError('Selecione uma localização válida para continuar.'); return; }
    confirmedLocation = true;
    preparingBuilding = true;
    updateControls();
    checkNearby();
    try { await suggestBuilding(); }
    finally {
      preparingBuilding = false;
      updateControls();
    }
    if (!confirmedLocation || !point()) return;
  }
  if (currentStep === 1 && sala && point()) { confirmedLocation = true; showStep(3); return; }
  if (currentStep === 3 && (!point() || !confirmedLocation)) { showStep(2); showError('Confirme a localização antes de continuar.'); return; }
  if (currentStep < 4) showStep(currentStep + 1);
}

/* ---------- estado de rede e modo rápido ---------- */

function paintNetState() {
  const pill = $('net-state');
  pill.textContent = online() ? 'ONLINE' : 'OFFLINE';
  pill.classList.toggle('offline', !online());
  updateControls();
}

function setQuickMode(enabled: boolean): void {
  quickMode = enabled;
  document.body.classList.toggle('quick', enabled);
  if (enabled) {
    confirmedLocation = true;
    $('watch-gps').checked = true;
    setWatch(true);
    if (!selectedFile) { $('camera').value = ''; }
  }
  db.setting('quickMode', enabled).catch(() => {});
  showStep(selectedFile ? Math.max(currentStep, 1) : 1, false);
}

/* ---------- ligações ---------- */

$('choose-photo').addEventListener('click', () => { $('image').value = ''; $('image').click(); });
$('change-photo').addEventListener('click', () => { $('image').value = ''; $('image').click(); });
$('take-photo').addEventListener('click', () => { $('camera').value = ''; $('camera').click(); });
$('image').addEventListener('change', () => choosePhoto($('image').files?.[0], 'gallery'));
$('camera').addEventListener('change', () => choosePhoto($('camera').files?.[0], 'camera'));
$('get-location').addEventListener('click', getLocation);
$('next-step').addEventListener('click', goNext);
$('previous-step').addEventListener('click', () => { if (!busy && !saving && !preparingBuilding) { showError(''); showStep(Math.max(1, currentStep - 1)); } });
$('submit').addEventListener('click', analyzePhoto);
$('details-form').addEventListener('submit', saveRecord);
$('new-record').addEventListener('click', newRecord);
$('room-exit').addEventListener('click', () => { if (!busy && !saving) sairDaSala(); });
$('reset-draft').addEventListener('click', newRecord);
$('nav-collect').addEventListener('click', () => showView('collect'));
$('nav-queue').addEventListener('click', () => showView('queue'));
$('nav-records').addEventListener('click', () => showView('records'));
$('see-records').addEventListener('click', () => showView('records'));
$('see-queue').addEventListener('click', () => showView('queue'));
$('refresh-records').addEventListener('click', loadRecords);
$('flush-queue').addEventListener('click', async () => { await sync.flush({force: true}); await renderQueue(); });
$('clear-sent').addEventListener('click', async () => { await db.clearDone(); await refreshQueueBadge(); await renderQueue(); });
$('quick-mode').addEventListener('change', () => setQuickMode($('quick-mode').checked));
$('quick-save').addEventListener('click', () => quickSave(false));
$('quick-save-next').addEventListener('click', () => quickSave(true));
$('quick-detail').addEventListener('click', () => { $('quick-mode').checked = false; setQuickMode(false); showStep(4); });
$('suggest-name').addEventListener('click', () => { delete $('place-name').dataset.edited; autoName(); });
$('save-tiles').addEventListener('click', saveTiles);
$('clear-tiles').addEventListener('click', () => navigator.serviceWorker?.controller?.postMessage({type: 'clear-tiles'}));
$('watch-gps').addEventListener('change', () => setWatch($('watch-gps').checked));
$('duplicate-record').addEventListener('click', duplicateRecord);
$('add-photo').addEventListener('click', () => pickExtra(false));
$('quick-add-photo').addEventListener('click', () => pickExtra(true));
$('extra-camera').addEventListener('change', () => { for (const file of $('extra-camera').files || []) addExtraPhoto(file); });
$('same-point').addEventListener('change', () => { if (!$('same-point').checked) burstPoint = null; db.setting('samePoint', $('same-point').checked).catch(() => {}); });
$('check-server').addEventListener('click', checkServer);
$('export-queue').addEventListener('click', exportQueue);
$('import-queue').addEventListener('click', () => { $('import-file').value = ''; $('import-file').click(); });
$('import-file').addEventListener('change', () => importQueue($('import-file').files?.[0]));
$('consent-accept').addEventListener('click', acceptConsent);
$('consent-dialog').addEventListener('cancel', (event) => event.preventDefault());  // não fecha com Esc
$('open-guide').addEventListener('click', openGuide);
$('guide-close').addEventListener('click', () => $('guide-dialog').close());
$('toggle-sun').addEventListener('click', () => setSun(!document.documentElement.classList.contains('sun')));
$('scan-cancel').addEventListener('click', () => $('scan-dialog').close());
$('scan-code').hidden = !tools.canScan;
$('scan-code').addEventListener('click', async () => {
  const code = await tools.scan($('scan-dialog'), $('scan-video'), $('scan-status'));
  if (code) { $('code').value = code; $('dictate-status').textContent = `Código lido: ${code}`; }
});
for (const button of document.querySelectorAll<HTMLElement>('.dictate')) {
  button.hidden = !tools.canDictate;
  button.addEventListener('click', () => tools.dictate($(button.dataset.target!), button, (text) => { $('dictate-status').textContent = text; }));
}
for (const id of ['place-name', 'quick-name']) {
  $(id).addEventListener('input', () => { $(id).dataset.edited = 'true'; });
}
for (const id of ['building', 'quick-building']) {
  $(id).addEventListener('input', () => {
    buildingEdited = true;
    const other = id === 'building' ? 'quick-building' : 'building';
    $(other).value = $(id).value;
    $('building-status').textContent = 'Nome informado por você. Confira se corresponde ao ponto no mapa.';
    autoName();
  });
}
$('floor-other').addEventListener('input', autoName);
for (const id of ['latitude', 'longitude']) {
  $(id).addEventListener('input', () => {
    gpsGeneration++; locating = false; locationSource = 'manual'; confirmedLocation = false;
    invalidateBuildingSuggestion();
    $('point-summary').textContent = 'Coordenadas alteradas. Confira o ponto para continuar.';
    updateControls();
  });
  $(id).addEventListener('change', () => {
    const location = point();
    if (location) { setPoint(location.latitude, location.longitude, 'manual'); if (map) map.setView([location.latitude, location.longitude], 18); }
  });
}
window.addEventListener('online', paintNetState);
window.addEventListener('offline', paintNetState);
window.addEventListener('beforeunload', (event) => {
  if (selectedFile && !savedId) { event.preventDefault(); event.returnValue = ''; }
});

sync.onChange(async (state) => {
  const bar = $('sync-bar');
  bar.hidden = !state.message;
  bar.textContent = state.message;
  bar.className = `sync-bar ${state.state}`;
  await refreshQueueBadge();
  if (currentView === 'queue' && ['done', 'partial', 'blocked'].includes(state.state)) await renderQueue();
});

async function start() {
  errors.start();
  records.init({config: () => config || DEFAULT_CONFIG, form: () => form, map: () => recordsMap, layer: () => recordsLayer});
  if (await db.setting('sun').catch(() => false)) setSun(true);
  $('same-point').checked = Boolean(await db.setting('samePoint').catch(() => false));
  paintChipGroups();
  paintNetState();
  showStep(1, false);
  if ('serviceWorker' in navigator) {
    try { await navigator.serviceWorker.register('/sw.js', {scope: '/'}); } catch { /* o app funciona, só não offline */ }
    wireServiceWorkerMessages();
    navigator.serviceWorker.ready.then(() => navigator.serviceWorker.controller?.postMessage({type: 'tile-count'}));
  }
  if (!(await db.available())) {
    showError('O armazenamento local do navegador está bloqueado. Sem ele não é possível coletar offline: saia da navegação privativa.');
  }
  await loadConfig();
  await loadForm();
  await loadConsent();
  await loadSuggestions();
  await carregarSala();
  db.persist();
  await refreshQueueBadge();
  const savedQuick = await db.setting('quickMode').catch(() => false);
  if (savedQuick) { $('quick-mode').checked = true; setQuickMode(true); }
  autoName();
  sync.start();
}

start();
