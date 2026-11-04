const $ = (id) => document.getElementById(id);
const labels = {sala_de_aula:'Sala de aula',espaco_de_estudo:'Espaço de estudo',corredor:'Corredor',area_externa:'Área externa',biblioteca:'Biblioteca',lanchonete:'Lanchonete',outro:'Outro',desconhecido:'Desconhecido',visivel:'visível',nao_verificado:'não verificado'};
let config = null, selectedFile = null, previewUrl = null, analysis = null;
let photoSource = 'gallery', currentStep = 1, currentView = 'collect';
let busy = false, saving = false, savedId = null, confirmedLocation = false;
let originalLocation = null, locationSource = 'unknown', locating = false, gpsGeneration = 0;
let map, marker, accuracyCircle, recordsMap, recordsLayer;
let buildingEdited = false, buildingLookupGeneration = 0, buildingLookupKey = null;
let preparingBuilding = false;

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
  if (message) $('error').scrollIntoView?.({block: 'center'});
}

function point() {
  if (!$('latitude').value.trim() || !$('longitude').value.trim()) return null;
  const latitude = Number($('latitude').value), longitude = Number($('longitude').value);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return locationSource === 'gps' && originalLocation
    ? {latitude: originalLocation.latitude, longitude: originalLocation.longitude}
    : {latitude, longitude};
}

function updateControls() {
  const locked = busy || saving || preparingBuilding;
  $('next-step').textContent = currentStep === 2 ? 'Confirmar localização →' : currentStep === 3 ? (analysis ? 'Revisar coleta →' : 'Preencher sem IA →') : 'Continuar →';
  $('next-step').disabled = locked || !selectedFile || (currentStep === 2 && (locating || !point())) || (currentStep === 3 && (!confirmedLocation || !point()));
  $('submit').disabled = locked || !config || !selectedFile || !confirmedLocation || !point() || !!savedId;
  $('submit').textContent = busy ? 'Analisando a foto…' : analysis ? 'Analisar novamente' : config?.simulated ? 'Testar análise simulada' : 'Analisar com Gemini';
  $('save-record').disabled = locked || locating || !selectedFile || !confirmedLocation || !point() || !!savedId;
  $('save-record').textContent = saving ? 'Salvando…' : 'Salvar coleta →';
  for (const id of ['previous-step', 'nav-collect', 'nav-records', 'new-record', 'reset-draft', 'take-photo', 'choose-photo', 'change-photo', 'image', 'camera']) $(id).disabled = locked;
  $('get-location').disabled = locked || locating;
  $('latitude').disabled = locked;
  $('longitude').disabled = locked;
  $('reset-draft').hidden = !selectedFile || !!savedId;
}

function showStep(step, focus = true) {
  currentStep = step;
  for (let index = 1; index <= 4; index++) {
    $(`step-${index}`).hidden = index !== step;
    $(`progress-${index}`).classList.toggle('current', index === step);
    $(`progress-${index}`).classList.toggle('complete', index < step);
    if (index === step) $(`progress-${index}`).setAttribute('aria-current', 'step');
    else $(`progress-${index}`).removeAttribute('aria-current');
  }
  $('step-caption').textContent = `ETAPA ${Math.min(step, 4)} DE 4`;
  $('progress-wrap').hidden = step === 5;
  $('success-panel').hidden = step !== 5;
  $('previous-step').hidden = step === 1;
  $('next-step').hidden = step >= 4;
  $('save-record').hidden = step !== 4;
  $('step-actions').hidden = currentView !== 'collect' || step === 5;
  if (step === 4) {
    const location = point();
    $('review-location').textContent = location ? `${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)} · ${locationSource === 'gps' ? 'GPS' : 'ponto manual'}` : 'Selecione uma localização.';
    $('review-analysis').textContent = analysis ? `${analysis.simulated ? 'Sugestão simulada' : 'Sugestão da IA'} · confira os campos abaixo` : 'Preenchimento manual · sem análise de IA';
  }
  if (step === 2 && map) requestAnimationFrame(() => map.invalidateSize());
  updateControls();
  if (focus) {
    window.scrollTo({top: 0, behavior: 'instant'});
    $(step === 5 ? 'success-heading' : `heading-${step}`).focus({preventScroll: true});
  }
}

async function showView(view) {
  if (busy || saving || preparingBuilding) return;
  currentView = view;
  $('collect-view').hidden = view !== 'collect';
  $('records-view').hidden = view !== 'records';
  for (const name of ['collect', 'records']) {
    $(`nav-${name}`).classList.toggle('active', name === view);
    if (name === view) $(`nav-${name}`).setAttribute('aria-current', 'page');
    else $(`nav-${name}`).removeAttribute('aria-current');
  }
  showError('');
  if (view === 'collect') showStep(currentStep);
  else {
    $('step-actions').hidden = true;
    window.scrollTo({top: 0, behavior: 'instant'});
    $('records-heading').focus({preventScroll: true});
    if (recordsMap) requestAnimationFrame(() => recordsMap.invalidateSize());
    await loadRecords();
  }
}

async function loadConfig() {
  try {
    const response = await fetch('/health');
    if (!response.ok) throw new Error();
    config = await response.json();
    $('provider').textContent = `${config.simulated ? 'Simulação' : 'Gemini'} · ${config.model}`;
    $('file-hint').textContent = `JPEG, PNG ou WebP · até ${(config.max_image_bytes / 1048576).toLocaleString('pt-BR')} MiB`;
    $('analysis-notice').textContent = config.simulated ? 'Exemplo fictício. Sua foto não será enviada a uma IA externa.' : 'Ao analisar, a foto será enviada ao Gemini. A chamada consome a cota da API.';
    initMaps();
    if (!config.simulated && !config.credentials_configured) $('analysis-notice').textContent = 'Configure a chave Gemini no backend para analisar. Você pode preencher os dados manualmente.';
  } catch {
    $('provider').textContent = 'Backend indisponível';
    showError('Não foi possível verificar o backend. Confira sua conexão e recarregue a página.');
  }
  updateControls();
}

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
  $('final-category').value = 'desconhecido';
  $('final-description').value = '';
  $('reviewed').checked = false;
  $('result').hidden = true;
  $('status').textContent = '';
  $('save-status').textContent = 'A coleta ainda não foi salva.';
  clearLocation();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  for (const id of ['preview', 'analysis-preview', 'review-preview']) $(id).src = previewUrl;
  $('filename').textContent = `${file.name} · ${(file.size / 1024).toLocaleString('pt-BR', {maximumFractionDigits: 0})} KB`;
  $('photo-picker').hidden = true;
  $('preview-wrap').hidden = false;
  showError('');
  showStep(1, false);
  if (source === 'camera' && $('auto-gps').checked) getLocation();
}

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

function getLocation() {
  if (busy || saving) return;
  if (!window.isSecureContext || !navigator.geolocation) {
    $('gps-status').textContent = 'GPS exige HTTPS no celular. Marque no mapa ou informe coordenadas manualmente.';
    return;
  }
  const generation = ++gpsGeneration;
  locating = true;
  confirmedLocation = false;
  $('gps-status').textContent = 'Obtendo uma leitura nova do GPS…';
  updateControls();
  navigator.geolocation.getCurrentPosition((position) => {
    if (generation !== gpsGeneration) return;
    locating = false;
    originalLocation = {latitude: position.coords.latitude, longitude: position.coords.longitude,
      accuracy: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
      captured_at: new Date(position.timestamp).toISOString()};
    setPoint(originalLocation.latitude, originalLocation.longitude, 'gps');
    const accuracy = originalLocation.accuracy;
    $('gps-status').textContent = `Precisão ${accuracy === null ? 'desconhecida' : `±${Math.round(accuracy)} m`} · ${new Date(position.timestamp).toLocaleTimeString('pt-BR')}. ${accuracy === null || accuracy > 30 ? 'Precisão baixa ou desconhecida: confira e corrija o ponto.' : 'Confira o ponto e confirme para continuar.'}`;
    if (map) {
      map.setView([originalLocation.latitude, originalLocation.longitude], 18);
      if (accuracyCircle) accuracyCircle.remove();
      if (accuracy !== null) accuracyCircle = L.circle([originalLocation.latitude, originalLocation.longitude], {radius: accuracy, color: '#56806a', weight: 1}).addTo(map);
    }
  }, (error) => {
    if (generation !== gpsGeneration) return;
    locating = false;
    const messages = {1: 'Permissão negada. Libere o GPS nas configurações do navegador ou marque no mapa.', 2: 'Localização indisponível. Tente em uma área aberta ou marque no mapa.', 3: 'O GPS demorou a responder. Tente novamente ou marque no mapa.'};
    $('gps-status').textContent = messages[error.code] ?? 'Não foi possível obter GPS. Marque o ponto no mapa.';
    updateControls();
  }, {enableHighAccuracy: true, timeout: 20000, maximumAge: 0});
}

function initMaps() {
  if (!window.L) {
    $('map-status').textContent = 'O mapa não carregou. Use o GPS ou informe coordenadas manualmente.';
    return;
  }
  map = L.map('map').setView([-14, -52], 3);
  recordsMap = L.map('records-map').setView([-14, -52], 3);
  const attribution = document.createElement('a');
  attribution.href = 'https://www.openstreetmap.org/copyright';
  attribution.textContent = config.map_attribution;
  for (const current of [map, recordsMap]) {
    L.tileLayer(config.map_tile_url, {maxZoom: 19, attribution: attribution.outerHTML}).addTo(current)
      .on('tileerror', () => { $('map-status').textContent = 'Mapa base indisponível. GPS e coordenadas manuais continuam funcionando.'; });
  }
  recordsLayer = L.featureGroup().addTo(recordsMap);
  map.on('click', (event) => { if (!busy && !saving && !preparingBuilding) setPoint(event.latlng.lat, event.latlng.lng, 'manual'); });
  // A configuração pode chegar depois de uma leitura de GPS já concluída.
  const location = point();
  if (location) {
    const wasConfirmed = confirmedLocation;
    setPoint(location.latitude, location.longitude, locationSource);
    confirmedLocation = wasConfirmed;
    map.setView([location.latitude, location.longitude], 18);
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

function list(id, items, empty) {
  $(id).replaceChildren(...(items.length ? items : [empty]).map((text) => { const li = document.createElement('li'); li.textContent = text; return li; }));
}

function render(data) {
  analysis = data;
  const suggestion = data.suggestion;
  $('final-category').value = suggestion.categoria_sugerida;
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
  busy = true;
  updateControls();
  $('result').setAttribute('aria-busy', 'true');
  $('status').textContent = `Analisando a foto. Aguarde até ${config.timeout_seconds ?? 90} segundos…`;
  showError('');
  const body = new FormData();
  body.append('image', selectedFile);
  // O clique explícito em Analisar é a autorização; não há checkbox adicional.
  body.append('consent', 'true');
  try {
    const response = await fetch('/api/analyze', {method: 'POST', body});
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Não foi possível analisar a imagem.');
    render(data);
    $('status').textContent = 'Análise concluída. Confira as sugestões e avance para revisar.';
  } catch (error) {
    showError(error instanceof TypeError ? 'Falha de conexão. Sua foto foi preservada. Tente novamente ou continue sem IA.' : error.message);
    $('status').textContent = analysis ? 'A análise anterior foi mantida.' : '';
  } finally {
    busy = false;
    $('result').setAttribute('aria-busy', 'false');
    updateControls();
  }
}

async function saveRecord(event) {
  event?.preventDefault();
  if (busy || saving || savedId) return;
  const name = $('place-name').value.trim(), location = point();
  if (!selectedFile) { showStep(1); showError('Escolha uma foto.'); return; }
  if (locating || !location || !confirmedLocation) { showStep(2); showError('A localização é obrigatória. Selecione e confirme o ponto.'); return; }
  if (!name) { showError('Dê um nome ao local antes de salvar.'); $('place-name').focus(); return; }
  const floor = $('floor').value === 'outro' ? $('floor-other').value.trim() : $('floor').value;
  if ($('floor').value === 'outro' && !floor) { showError('Informe o andar escolhido em Outro.'); $('floor-other').focus(); return; }
  // Uma resposta de catálogo atrasada não pode alterar os campos durante o salvamento.
  buildingLookupGeneration++;
  buildingLookupKey = null;
  const record = {name, building: $('building').value, floor, notes: $('notes').value,
    photo_source: photoSource, original_location: originalLocation, location, location_source: locationSource,
    location_confirmed: true, analysis, reviewed: $('reviewed').checked,
    final_category: $('final-category').value, final_description: $('final-description').value};
  saving = true;
  const controls = [...document.querySelectorAll('input, select, textarea')].map((element) => [element, element.disabled]);
  for (const [element] of controls) element.disabled = true;
  updateControls();
  showError('');
  $('save-status').textContent = 'Salvando foto e localização…';
  const body = new FormData(); body.append('image', selectedFile); body.append('data', JSON.stringify(record));
  try {
    const response = await fetch('/api/records', {method: 'POST', body});
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Falha ao salvar.');
    savedId = data.id;
    $('success-message').textContent = `${data.name || name} foi salvo no servidor ${data.status === 'reviewed' ? 'como revisado' : 'como pendente de revisão'}. Você já pode registrar o próximo espaço.`;
    $('save-status').textContent = 'Coleta salva no servidor.';
    showStep(5);
  } catch (error) {
    showError(`Não foi possível confirmar o salvamento: ${error.message}. Confira Coletas salvas antes de repetir para evitar duplicatas.`);
    $('save-status').textContent = 'O formulário foi preservado.';
  } finally {
    saving = false;
    for (const [element, disabled] of controls) element.disabled = disabled;
    updateControls();
  }
}

function newRecord() {
  if (busy || saving) return;
  if (selectedFile && !savedId && !confirm('Esta coleta ainda não foi salva. Descartar e recomeçar?')) return;
  selectedFile = null; savedId = null; analysis = null; photoSource = 'gallery';
  buildingEdited = false;
  clearLocation();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  for (const id of ['preview', 'analysis-preview', 'review-preview']) $(id).removeAttribute('src');
  for (const id of ['image', 'camera', 'place-name', 'notes', 'final-description', 'building']) $(id).value = '';
  $('final-category').value = 'desconhecido'; $('reviewed').checked = false;
  $('result').hidden = true; $('preview-wrap').hidden = true; $('photo-picker').hidden = false;
  $('status').textContent = ''; $('save-status').textContent = 'O andar foi mantido. Confira antes de salvar; o prédio será consultado para o novo ponto.';
  showError('');
  showStep(1);
}

async function loadRecords() {
  $('records-status').textContent = 'Carregando coletas…';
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
      const details = document.createElement('details'); const summary = document.createElement('summary'); summary.textContent = 'Ver detalhes'; const pre = document.createElement('pre'); pre.textContent = JSON.stringify(record, null, 2); details.append(summary, pre);
      const remove = document.createElement('button'); remove.className = 'secondary'; remove.textContent = 'Excluir coleta e foto';
      remove.addEventListener('click', async () => {
        if (!confirm(`Excluir definitivamente a coleta “${record.name}” e sua foto?`)) return;
        remove.disabled = true;
        try {
          const result = await fetch(`/api/records/${record.id}`, {method: 'DELETE'});
          if (!result.ok) throw new Error();
          await loadRecords();
        } catch { $('records-status').textContent = 'Não foi possível excluir. Tente novamente.'; remove.disabled = false; }
      });
      item.append(image, title, info, coordinates, details, remove); $('records-list').append(item);
      if (recordsLayer && record.location) L.marker([record.location.latitude, record.location.longitude]).bindPopup(title.cloneNode(true)).addTo(recordsLayer);
    }
    if (recordsLayer && recordsLayer.getLayers().length) recordsMap.fitBounds(recordsLayer.getBounds(), {maxZoom: 18, padding: [20, 20]});
  } catch (error) { $('records-status').textContent = `Não foi possível carregar as coletas. ${error.message}`; }
}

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
$('nav-records').addEventListener('click', () => showView('records'));
$('see-records').addEventListener('click', () => showView('records'));
$('refresh-records').addEventListener('click', loadRecords);
$('building').addEventListener('input', () => {
  buildingEdited = true;
  $('building-status').textContent = 'Nome informado por você. Confira se corresponde ao ponto no mapa.';
});
$('floor').addEventListener('change', () => {
  $('floor-other-wrap').hidden = $('floor').value !== 'outro';
  $('floor-other').required = $('floor').value === 'outro';
});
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

function invalidateBuildingSuggestion() {
  buildingLookupGeneration++;
  buildingLookupKey = null;
  if (!buildingEdited) $('building').value = '';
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
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (generation !== buildingLookupGeneration || saving || savedId) return;
    if (buildingEdited) return;
    if (data.status === 'match' && data.building) {
      $('building').value = data.building.name;
      $('building-status').textContent = `${data.message} Fonte: ${data.building.source}. Andar deve ser informado por você.`;
      $('building-progress').textContent = `Prédio sugerido pelo catálogo: ${data.building.name}. Confira na revisão.`;
    } else {
      $('building').value = '';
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

showStep(1, false);
loadConfig();
