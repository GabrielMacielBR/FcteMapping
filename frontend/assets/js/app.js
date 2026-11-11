import * as db from './db.js';
import * as sync from './sync.js';

const $ = (id) => document.getElementById(id);
const labels = {sala_de_aula: 'Sala de aula', espaco_de_estudo: 'Espaço de estudo', corredor: 'Corredor', area_externa: 'Área externa', biblioteca: 'Biblioteca', lanchonete: 'Lanchonete', outro: 'Outro', desconhecido: 'Desconhecido', visivel: 'visível', nao_verificado: 'não verificado'};
const CATEGORIES = ['sala_de_aula', 'espaco_de_estudo', 'corredor', 'area_externa', 'biblioteca', 'lanchonete', 'outro', 'desconhecido'];
const FLOORS = ['Subsolo', 'Térreo', '1º andar', '2º andar', '3º andar', '4º andar', '5º andar', '6º andar', '7º andar', '8º andar', '9º andar', '10º andar', 'outro'];
const QUICK_TAGS = ['Com tomadas', 'Sem tomada', 'Ar-condicionado', 'Ventilador', 'Projetor', 'Quadro branco', 'Mesas coletivas', 'Lotado', 'Vazio', 'Pouca luz', 'Barulhento', 'Rampa de acesso', 'Sem acessibilidade', 'Wi-Fi fraco'];
const DEFAULT_CONFIG = {simulated: true, model: 'simulacao-v1', max_image_bytes: 10485760, timeout_seconds: 90,
  map_tile_url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', map_attribution: '© OpenStreetMap contributors',
  faces: {available: false, engine: 'desconhecido', mode: 'auto', message: ''}, offline: true};

let config = null, selectedFile = null, previewUrl = null, analysis = null;
let photoSource = 'gallery', currentStep = 1, currentView = 'collect';
let busy = false, saving = false, savedId = null, confirmedLocation = false;
let originalLocation = null, locationSource = 'unknown', locating = false, gpsGeneration = 0;
let map, marker, accuracyCircle, recordsMap, recordsLayer;
let buildingEdited = false, buildingLookupGeneration = 0, buildingLookupKey = null;
let preparingBuilding = false, quickMode = false, watchId = null;
let selectedTags = new Set(), context = {building: '', floor: '', category: 'desconhecido'};
let queueObjectUrls = [];

function showError(message) {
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
  return locationSource === 'gps' && originalLocation
    ? {latitude: originalLocation.latitude, longitude: originalLocation.longitude}
    : {latitude, longitude};
}

/* ---------- chips: tocar em vez de digitar ---------- */

function renderChips(container, values, {selected, multiple = false, onPick, labelFor = (v) => v}) {
  container.replaceChildren(...values.map((value) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.dataset.value = value;
    chip.textContent = labelFor(value);
    const active = multiple ? selected.has(value) : selected === value;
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

function setCategory(value) {
  $('final-category').value = value;
  context.category = value;
  paintChipGroups();
  autoName();
}

function setFloor(value) {
  $('floor').value = value;
  $('floor-other-wrap').hidden = value !== 'outro';
  if (value === 'outro') $('floor-other').focus();
  context.floor = value;
  paintChipGroups();
  autoName();
}

function toggleTag(value) {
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
  const parts = [currentBuilding(), currentFloor(), labels[$('final-category').value] || ''].filter(Boolean);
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
  $('next-step').textContent = currentStep === 2 ? 'Confirmar localização →' : currentStep === 3 ? (analysis ? 'Revisar coleta →' : 'Preencher sem IA →') : 'Continuar →';
  $('next-step').disabled = locked || !selectedFile || (currentStep === 2 && (locating || !point())) || (currentStep === 3 && (!confirmedLocation || !point()));
  $('submit').disabled = locked || !config || !selectedFile || !confirmedLocation || !point() || !!savedId || !online();
  $('submit').textContent = busy ? 'Analisando a foto…' : !online() ? 'Análise indisponível sem internet' : analysis ? 'Analisar novamente' : config?.simulated ? 'Testar análise simulada' : 'Analisar com Gemini';
  $('save-record').disabled = locked || locating || !selectedFile || !point() || !!savedId;
  $('save-record').textContent = saving ? 'Guardando…' : 'Salvar coleta →';
  for (const id of ['previous-step', 'nav-collect', 'nav-queue', 'nav-records', 'new-record', 'reset-draft', 'take-photo', 'choose-photo', 'change-photo', 'image', 'camera', 'quick-mode']) $(id).disabled = locked;
  $('get-location').disabled = locked || locating;
  $('latitude').disabled = locked;
  $('longitude').disabled = locked;
  $('reset-draft').hidden = !selectedFile || !!savedId;
  for (const id of ['quick-save', 'quick-save-next']) $(id).disabled = locked || saving || !selectedFile || !point();
}

function showStep(step, focus = true) {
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
  $('step-actions').hidden = currentView !== 'collect' || step === 5 || quickActive;
  if (step === 4) {
    const location = point();
    $('review-location').textContent = location ? `${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)} · ${locationSource === 'gps' ? 'GPS' : 'ponto manual'}` : 'Selecione uma localização.';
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

async function showView(view) {
  if (busy || saving || preparingBuilding) return;
  currentView = view;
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

function applyConfig(data, fromCache) {
  config = data;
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

function fillDatalist(id, values) {
  $(id).replaceChildren(...values.map((value) => {
    const option = document.createElement('option');
    option.value = value;
    return option;
  }));
}

async function loadSuggestions() {
  const cached = await db.setting('suggestions').catch(() => null);
  if (cached) {
    fillDatalist('building-options', cached.buildings || []);
    fillDatalist('name-options', cached.names || []);
  }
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

function choosePhoto(file, source) {
  if (!file || busy || saving || preparingBuilding) return;
  const types = {'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg'};
  const extensions = {jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', webp: 'image/webp'};
  const reportedType = file.type.toLowerCase();
  const mime = types[reportedType] || (reportedType && reportedType !== 'application/octet-stream' ? reportedType : extensions[file.name.split('.').pop().toLowerCase()]);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime) || file.size > (config?.max_image_bytes ?? 10485760)) {
    showError('Escolha uma foto JPEG, PNG ou WebP dentro do limite indicado.');
    return;
  }
  selectedFile = file.type === mime ? file : new File([file], file.name, {type: mime, lastModified: file.lastModified});
  photoSource = source;
  savedId = null;
  analysis = null;
  $('result').hidden = true;
  $('status').textContent = '';
  $('save-status').textContent = 'A coleta ainda não foi salva.';
  clearLocation();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(selectedFile);
  for (const id of ['preview', 'analysis-preview', 'review-preview', 'quick-preview']) $(id).src = previewUrl;
  $('filename').textContent = `${file.name} · ${(file.size / 1024).toLocaleString('pt-BR', {maximumFractionDigits: 0})} KB`;
  $('photo-picker').hidden = true;
  $('preview-wrap').hidden = false;
  showError('');
  showStep(1, quickMode);
  if (quickMode || (source === 'camera' && $('auto-gps').checked)) getLocation();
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

function setPoint(lat, lng, source) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
  if (source === 'manual') { gpsGeneration++; locating = false; }
  $('latitude').value = lat.toFixed(7);
  $('longitude').value = lng.toFixed(7);
  locationSource = source;
  confirmedLocation = false;
  invalidateBuildingSuggestion();
  $('point-summary').textContent = `${lat.toFixed(6)}, ${lng.toFixed(6)} · ${source === 'gps' ? 'GPS' : 'Ponto manual'}`;
  if (map) {
    if (!marker) {
      marker = L.marker([lat, lng], {draggable: true}).addTo(map);
      marker.on('dragend', () => { const p = marker.getLatLng(); setPoint(p.lat, p.lng, 'manual'); });
    } else marker.setLatLng([lat, lng]);
  }
  updateControls();
}

function describeFix(position) {
  const accuracy = Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null;
  return `Precisão ${accuracy === null ? 'desconhecida' : `±${Math.round(accuracy)} m`} · ${new Date(position.timestamp).toLocaleTimeString('pt-BR')}.`;
}

function acceptFix(position) {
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
    if (accuracy !== null) accuracyCircle = L.circle([originalLocation.latitude, originalLocation.longitude], {radius: accuracy, color: '#56806a', weight: 1}).addTo(map);
  }
  // No modo rápido não existe etapa de confirmação: o ponto vale assim que chega.
  if (quickMode) { confirmedLocation = true; suggestBuilding(); }
}

const GPS_ERRORS = {1: 'Permissão negada. Libere o GPS nas configurações do navegador ou marque no mapa.', 2: 'Localização indisponível. Tente em uma área aberta ou marque no mapa.', 3: 'O GPS demorou a responder. Tente novamente ou marque no mapa.'};

function getLocation() {
  if (busy || saving) return;
  if (!window.isSecureContext || !navigator.geolocation) {
    $('gps-status').textContent = 'GPS exige HTTPS no celular. Marque no mapa ou informe coordenadas manualmente.';
    $('quick-gps').textContent = 'GPS exige HTTPS. Marque o ponto no mapa pelo formulário completo.';
    return;
  }
  const generation = ++gpsGeneration;
  locating = true;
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
function setWatch(enabled) {
  if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  if (!enabled || !window.isSecureContext || !navigator.geolocation) return;
  watchId = navigator.geolocation.watchPosition((position) => {
    if (locating || saving) return;
    // Só assume sozinho quando ainda não há ponto ou quando a leitura é melhor.
    const better = !originalLocation || (position.coords.accuracy ?? 1e9) < (originalLocation.accuracy ?? 1e9);
    if (locationSource !== 'manual' && better) { gpsGeneration++; acceptFix(position); }
  }, () => {}, {enableHighAccuracy: true, maximumAge: 15000, timeout: 30000});
}

function initMaps() {
  if (!window.L) {
    $('map-status').textContent = 'O mapa não carregou. Use o GPS ou informe coordenadas manualmente.';
    return;
  }
  if (map) return;
  map = L.map('map').setView([-14, -52], 3);
  recordsMap = L.map('records-map').setView([-14, -52], 3);
  const attribution = document.createElement('a');
  attribution.href = 'https://www.openstreetmap.org/copyright';
  attribution.textContent = config.map_attribution;
  for (const current of [map, recordsMap]) {
    L.tileLayer(config.map_tile_url, {maxZoom: 19, attribution: attribution.outerHTML}).addTo(current)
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

function tileUrls(bounds, zoom) {
  const template = config?.map_tile_url || DEFAULT_CONFIG.map_tile_url;
  const toTile = (lat, lng) => {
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

function list(id, items, empty) {
  $(id).replaceChildren(...(items.length ? items : [empty]).map((text) => { const li = document.createElement('li'); li.textContent = text; return li; }));
}

function render(data) {
  analysis = data;
  const suggestion = data.suggestion;
  setCategory(suggestion.categoria_sugerida);
  $('final-description').value = suggestion.descricao_visual;
  $('reviewed').checked = false;
  $('result-meta').textContent = `${data.simulated ? 'SIMULAÇÃO' : 'Gemini'} · ${data.model}`;
  $('category').textContent = labels[suggestion.categoria_sugerida] ?? suggestion.categoria_sugerida;
  $('description').textContent = suggestion.descricao_visual;
  list('objects', suggestion.objetos.map((o) => `${o.tipo} (${labels[o.estado] ?? o.estado}) — ${o.observacao}`), 'Nenhum objeto informado.');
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
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Não foi possível analisar a imagem.');
    render(data);
    $('status').textContent = 'Análise concluída. Confira as sugestões e avance para revisar.';
  } catch (error) {
    showError(error instanceof TypeError ? 'Falha de conexão. Sua foto foi preservada. Marque “analisar ao enviar” ou continue sem IA.' : error.message);
    $('status').textContent = analysis ? 'A análise anterior foi mantida.' : '';
  } finally {
    busy = false;
    $('result').setAttribute('aria-busy', 'false');
    updateControls();
  }
}

/* ---------- salvar na fila ---------- */

function buildRecord(name) {
  const location = point();
  return {
    client_id: crypto.randomUUID(),
    queued_at: new Date().toISOString(),
    name,
    building: currentBuilding(),
    floor: currentFloor(),
    notes: $('notes').value,
    tags: [...selectedTags],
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

async function enqueueRecord(name) {
  const record = buildRecord(name);
  await db.enqueue({
    client_id: record.client_id,
    record,
    photo: selectedFile,
    photoName: selectedFile.name || 'coleta.jpg',
    analyzeOnSync: $('analyze-on-sync').checked && !analysis,
    state: db.STATES.pending,
    attempts: 0,
    createdAt: record.queued_at,
    lastError: '',
  });
  await refreshQueueBadge();
  sync.flush();
  sync.registerBackgroundSync();
  return record;
}

function validateBeforeSave() {
  if (!selectedFile) { showError('Escolha uma foto.'); return false; }
  if (locating || !point()) { showError('A localização é obrigatória. Use o GPS ou marque no mapa.'); return false; }
  if (locationSource === 'gps' && !originalLocation) { showError('Leitura de GPS incompleta. Tente obter a localização de novo.'); return false; }
  if ($('floor').value === 'outro' && !currentFloor()) { showError('Informe o andar escolhido em Outro.'); $('floor-other').focus(); return false; }
  return true;
}

function rememberContext() {
  if (!$('keep-context').checked) { context = {building: '', floor: '', category: 'desconhecido'}; return; }
  context = {building: currentBuilding(), floor: $('floor').value, category: $('final-category').value};
}

async function saveRecord(event) {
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
    const record = await enqueueRecord(name);
    savedId = record.client_id;
    rememberContext();
    $('success-message').textContent = online()
      ? `${name} entrou na fila e está sendo enviada. O servidor borra os rostos e salva tudo.`
      : `${name} ficou guardada no celular. Envie quando houver internet: a fila mantém tudo.`;
    $('save-status').textContent = 'Coleta na fila do celular.';
    showStep(5);
  } catch (error) {
    showError(`Não foi possível guardar a coleta no celular: ${error.message}. Confira o espaço livre do aparelho.`);
    $('save-status').textContent = 'O formulário foi preservado.';
  } finally {
    saving = false;
    updateControls();
  }
}

async function quickSave(takeNext) {
  if (saving || busy) return;
  if (!validateBeforeSave()) return;
  const name = $('quick-name').value.trim() || suggestedName();
  saving = true;
  updateControls();
  $('quick-status').textContent = 'Guardando…';
  try {
    await enqueueRecord(name);
    context = {building: $('quick-building').value.trim(), floor: $('floor').value, category: $('final-category').value};
    $('quick-status').textContent = online() ? `“${name}” na fila e a caminho do servidor.` : `“${name}” guardada no celular.`;
    resetDraft(true);
    if (takeNext) { $('camera').value = ''; $('camera').click(); }
  } catch (error) {
    $('quick-status').textContent = `Não foi possível guardar: ${error.message}`;
  } finally {
    saving = false;
    updateControls();
  }
}

function resetDraft(keepContext) {
  selectedFile = null; savedId = null; analysis = null; photoSource = 'gallery';
  buildingEdited = false;
  clearLocation();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  for (const id of ['preview', 'analysis-preview', 'review-preview', 'quick-preview']) $(id).removeAttribute('src');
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

/* ---------- fila ---------- */

const QUEUE_LABELS = {pending: 'Na fila', sending: 'Enviando', failed: 'Falhou', done: 'Enviada'};

async function refreshQueueBadge() {
  const counts = await db.counts().catch(() => null);
  if (!counts) return;
  $('queue-badge').textContent = String(counts.waiting);
  $('queue-badge').hidden = counts.waiting === 0;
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
    const privacy = item.privacy ? ` · ${item.privacy.faces_blurred || 0} rosto(s) borrado(s)` : '';
    info.textContent = `${QUEUE_LABELS[item.state] || item.state} · ${item.record.building || 'sem prédio'} · ${item.record.floor || 'sem andar'} · ${new Date(item.createdAt).toLocaleString('pt-BR')}${privacy}`;
    article.append(title, info);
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

/* ---------- coletas salvas ---------- */

async function loadRecords() {
  $('records-status').textContent = 'Carregando coletas…';
  if (!online()) {
    $('records-status').textContent = 'Sem internet: a lista do servidor não pode ser consultada. A fila do celular continua disponível.';
    return;
  }
  try {
    const response = await fetch('/api/records');
    const records = await response.json();
    if (!response.ok) throw new Error(typeof records.detail === 'string' ? records.detail : 'Falha ao consultar registros.');
    $('records-list').replaceChildren();
    if (recordsLayer) recordsLayer.clearLayers();
    $('records-status').textContent = records.length ? `${records.length} coleta(s) salva(s). O GeoJSON inclui as revisadas.` : 'Nenhuma coleta ainda. Registre o primeiro espaço!';
    for (const record of records) {
      const item = document.createElement('article'); item.className = 'record';
      const image = document.createElement('img'); image.src = `/api/records/${record.id}/photo`; image.alt = `Foto: ${record.name}`; image.loading = 'lazy';
      const title = document.createElement('h2'); title.textContent = record.name;
      const info = document.createElement('p'); info.textContent = `${record.building || 'Prédio não informado'} · ${record.floor || 'Andar não informado'} · ${record.status === 'reviewed' ? 'Revisado' : 'Pendente'} · ${new Date(record.created_at).toLocaleString('pt-BR')}`;
      const coordinates = document.createElement('p'); coordinates.textContent = record.location ? `${record.location.latitude.toFixed(6)}, ${record.location.longitude.toFixed(6)} · ${record.location_source}` : 'Registro antigo sem coordenadas';
      const privacy = document.createElement('p'); privacy.className = 'note';
      privacy.textContent = record.privacy
        ? `Censura automática: ${record.privacy.faces_blurred || 0} rosto(s) borrado(s) (${record.privacy.engine}).`
        : 'Registro anterior à censura automática de rostos.';
      const details = document.createElement('details'); const summary = document.createElement('summary'); summary.textContent = 'Ver detalhes'; const pre = document.createElement('pre'); pre.textContent = JSON.stringify(record, null, 2); details.append(summary, pre);
      const remove = document.createElement('button'); remove.className = 'secondary'; remove.textContent = 'Excluir coleta e foto';
      remove.addEventListener('click', async () => {
        if (!confirm(`Excluir definitivamente a coleta “${record.name}” e sua foto?`)) return;
        remove.disabled = true;
        try {
          const result = await fetch(`/api/records/${record.id}`, {method: 'DELETE', credentials: 'same-origin'});
          if (!result.ok) throw new Error();
          await loadRecords();
        } catch { $('records-status').textContent = 'Não foi possível excluir. Tente novamente.'; remove.disabled = false; }
      });
      item.append(image, title, info, coordinates, privacy, details, remove); $('records-list').append(item);
      if (recordsLayer && record.location) L.marker([record.location.latitude, record.location.longitude]).bindPopup(title.cloneNode(true)).addTo(recordsLayer);
    }
    if (recordsLayer && recordsLayer.getLayers().length) recordsMap.fitBounds(recordsLayer.getBounds(), {maxZoom: 18, padding: [20, 20]});
  } catch (error) { $('records-status').textContent = `Não foi possível carregar as coletas. ${error.message}`; }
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
  if (!online()) {
    $('building-status').textContent = 'Sem internet: o catálogo não foi consultado. Informe o prédio ou deixe em branco.';
    $('building-progress').textContent = 'Consulta ao catálogo adiada: você está offline.';
    return;
  }
  const accuracy = locationSource === 'gps' ? originalLocation?.accuracy ?? null : null;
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
    if (data.status === 'match' && data.building) {
      $('building').value = data.building.name;
      $('quick-building').value = data.building.name;
      $('building-status').textContent = `${data.message} Fonte: ${data.building.source}. Andar deve ser informado por você.`;
      $('building-progress').textContent = `Prédio sugerido pelo catálogo: ${data.building.name}. Confira na revisão.`;
      autoName();
    } else {
      $('building').value = '';
      $('quick-building').value = '';
      $('building-status').textContent = data.message || 'Prédio não identificado. Preencha o nome manualmente.';
      $('building-progress').textContent = 'Sem sugestão no catálogo. Informe o prédio na revisão.';
    }
  } catch {
    if (generation !== buildingLookupGeneration || saving || savedId || buildingEdited) return;
    buildingLookupKey = null;
    $('building-status').textContent = 'Não foi possível consultar o catálogo. Informe o nome do prédio manualmente.';
    $('building-progress').textContent = 'Catálogo indisponível. Informe o prédio na revisão.';
  }
}

async function goNext() {
  if (busy || saving || preparingBuilding || !selectedFile) return;
  showError('');
  if (currentStep === 2) {
    if (locating || !point()) { showError('Selecione uma localização válida para continuar.'); return; }
    confirmedLocation = true;
    preparingBuilding = true;
    updateControls();
    try { await suggestBuilding(); }
    finally {
      preparingBuilding = false;
      updateControls();
    }
    if (!confirmedLocation || !point()) return;
  }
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

function setQuickMode(enabled) {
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
$('image').addEventListener('change', () => choosePhoto($('image').files[0], 'gallery'));
$('camera').addEventListener('change', () => choosePhoto($('camera').files[0], 'camera'));
$('get-location').addEventListener('click', getLocation);
$('next-step').addEventListener('click', goNext);
$('previous-step').addEventListener('click', () => { if (!busy && !saving && !preparingBuilding) { showError(''); showStep(Math.max(1, currentStep - 1)); } });
$('submit').addEventListener('click', analyzePhoto);
$('details-form').addEventListener('submit', saveRecord);
$('new-record').addEventListener('click', newRecord);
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
  await loadSuggestions();
  await refreshQueueBadge();
  const savedQuick = await db.setting('quickMode').catch(() => false);
  if (savedQuick) { $('quick-mode').checked = true; setQuickMode(true); }
  autoName();
  sync.start();
}

start();
