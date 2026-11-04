const $ = (id) => document.getElementById(id);
const labels = {sala_de_aula:'Sala de aula',espaco_de_estudo:'Espaço de estudo',corredor:'Corredor',area_externa:'Área externa',biblioteca:'Biblioteca',lanchonete:'Lanchonete',outro:'Outro',desconhecido:'Desconhecido',visivel:'visível',nao_verificado:'não verificado'};
let config = null;
let previewUrl = null;
let busy = false;
let analysis = null;

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

function updateButton() {
  $('submit').disabled = busy || saving || !!savedId || !config || !$('image').files.length || !$('consent').checked;
}

async function loadConfig() {
  try {
    const response = await fetch('/health');
    if (!response.ok) throw new Error();
    config = await response.json();
    initMaps();
    $('provider').textContent = `${config.simulated ? 'Simulação' : 'Análise real'} · ${config.provider} · ${config.model}`;
    $('file-hint').textContent = `JPEG, PNG ou WebP · até ${(config.max_image_bytes / 1048576).toLocaleString('pt-BR')} MiB`;
    $('consent-label').textContent = config.simulated
      ? 'Quero testar com o provedor simulado. A imagem não será enviada a uma IA externa.'
      : `Autorizo enviar esta imagem ao ${config.provider} para análise. O envio consome a cota da API e pode gerar cobrança no nível pago.`;
    if (!config.simulated && !config.credentials_configured) showError('A chave Gemini ainda não foi configurada no backend.');
  } catch {
    $('provider').textContent = 'Backend indisponível';
    showError('Não foi possível verificar o backend. Confira se o servidor está rodando e recarregue a página.');
  }
  updateButton();
}

$('image').addEventListener('change', () => {
  analysis = null;
  savedId = null;
  $('save-record').disabled = false;
  $('final-category').value = 'desconhecido';
  $('final-description').value = '';
  $('reviewed').checked = false;
  $('save-status').textContent = 'Este registro ainda não foi salvo.';
  clearLocation();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  $('preview').removeAttribute('src');
  $('preview-wrap').hidden = true;
  $('result').hidden = true;
  $('empty').hidden = false;
  $('consent').checked = false;
  $('status').textContent = '';
  showError('');
  const file = $('image').files[0];
  if (file) {
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > (config?.max_image_bytes ?? 10485760)) {
      showError('Escolha uma foto JPEG, PNG ou WebP dentro do limite indicado.');
      $('image').value = '';
    } else {
      previewUrl = URL.createObjectURL(file);
      $('preview').src = previewUrl;
      $('filename').textContent = `${file.name} · ${(file.size / 1048576).toFixed(2)} MiB`;
      $('preview-wrap').hidden = false;
    }
  }
  updateButton();
  if (file && $('photo-source').value === 'camera' && $('auto-gps').checked) getLocation();
});
$('consent').addEventListener('change', updateButton);
// O seletor comum pode abrir uma foto antiga, mesmo depois de uma coleta pela câmera.
$('image').addEventListener('click', () => { $('photo-source').value = 'gallery'; });

function list(id, items, empty) {
  const nodes = (items.length ? items : [empty]).map((text) => {
    const li = document.createElement('li');
    li.textContent = text;
    return li;
  });
  $(id).replaceChildren(...nodes);
}

function render(data) {
  analysis = data;
  $('final-category').value = data.suggestion.categoria_sugerida;
  $('final-description').value = data.suggestion.descricao_visual;
  $('reviewed').checked = false;
  const suggestion = data.suggestion;
  $('result-meta').textContent = `${data.simulated ? 'SIMULAÇÃO' : 'Gemini'} · ${data.model}`;
  $('category').textContent = labels[suggestion.categoria_sugerida] ?? suggestion.categoria_sugerida;
  $('description').textContent = suggestion.descricao_visual;
  list('objects', suggestion.objetos.map((o) => `${o.tipo} (${labels[o.estado] ?? o.estado}) — ${o.observacao}`), 'Nenhum objeto informado.');
  list('texts', suggestion.textos_visiveis, 'Nenhum texto informado.');
  list('limitations', suggestion.limitacoes, 'Nenhuma limitação informada. A revisão humana continua necessária.');
  $('usage').textContent = data.usage ? `Tokens totais: ${data.usage.total_tokens ?? 'não informado'} · entrada: ${data.usage.input_tokens ?? '—'} · saída: ${data.usage.output_tokens ?? '—'} · raciocínio: ${data.usage.thinking_tokens ?? '—'}` : '';
  $('json').textContent = JSON.stringify(data, null, 2);
  $('empty').hidden = true;
  $('result').hidden = false;
}

$('upload-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy || saving || savedId || !config || !$('image').files.length || !$('consent').checked) return;
  busy = true;
  updateButton();
  $('image').disabled = true;
  $('consent').disabled = true;
  $('new-record').disabled = true;
  $('save-record').disabled = true;
  $('take-photo').disabled = true;
  $('result').hidden = true;
  $('empty').hidden = false;
  $('output').setAttribute('aria-busy', 'true');
  $('submit').textContent = 'Analisando…';
  $('status').textContent = `Analisando a foto. O tempo limite configurado é de ${config.timeout_seconds ?? 90} segundos. Aguarde…`;
  showError('');
  const body = new FormData();
  body.append('image', $('image').files[0]);
  body.append('consent', 'true');
  try {
    const response = await fetch('/api/analyze', {method: 'POST', body});
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Não foi possível analisar esta imagem.');
    render(data);
    $('status').textContent = 'Análise concluída. Confira as sugestões ao lado ou abaixo.';
  } catch (error) {
    showError(error instanceof TypeError ? 'Falha de conexão. Sua foto continua selecionada; confira o servidor antes de tentar novamente.' : error.message);
    $('status').textContent = '';
  } finally {
    busy = false;
    $('image').disabled = false;
    $('consent').disabled = false;
    $('new-record').disabled = false;
    $('save-record').disabled = false;
    $('take-photo').disabled = false;
    $('output').setAttribute('aria-busy', 'false');
    $('submit').textContent = 'Analisar foto →';
    updateButton();
  }
});

let originalLocation = null;
let locationSource = 'unknown';
let map, marker, accuracyCircle, recordsMap, recordsLayer;
let gpsGeneration = 0;
let locating = false;
let saving = false;
let savedId = null;

function initMaps() {
  if (!window.L) {
    $('map-status').textContent = 'O mapa não carregou. Você pode usar GPS ou preencher as coordenadas abaixo.';
    return;
  }
  // Visão genérica do Brasil; não representa um ponto oficial do campus.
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
  map.on('click', (event) => setPoint(event.latlng.lat, event.latlng.lng, 'manual'));
}

function setPoint(lat, lng, source) {
  if (source === 'manual') {
    gpsGeneration++;
    locating = false;
    $('get-location').disabled = false;
  }
  $('latitude').value = lat.toFixed(7);
  $('longitude').value = lng.toFixed(7);
  locationSource = source;
  $('confirm-location').checked = false;
  if (!map) return;
  if (!marker) {
    marker = L.marker([lat, lng], {draggable: true}).addTo(map);
    marker.on('dragend', () => {
      const p = marker.getLatLng();
      setPoint(p.lat, p.lng, 'manual');
    });
  } else marker.setLatLng([lat, lng]);
  if (source === 'manual') $('map-status').textContent = 'Ponto manual. Confirme se corresponde ao local fotografado.';
}

function clearLocation() {
  gpsGeneration++;
  locating = false;
  $('get-location').disabled = false;
  originalLocation = null;
  locationSource = 'unknown';
  $('latitude').value = '';
  $('longitude').value = '';
  $('confirm-location').checked = false;
  if (marker) { marker.remove(); marker = null; }
  if (accuracyCircle) { accuracyCircle.remove(); accuracyCircle = null; }
  $('gps-status').textContent = 'Sem coordenadas. Você pode salvar assim ou obter uma nova leitura.';
}

function getLocation() {
  if (!window.isSecureContext || !navigator.geolocation) {
    $('gps-status').textContent = 'GPS exige HTTPS no celular e um navegador compatível. Use o mapa ou coordenadas manuais.';
    return;
  }
  const generation = ++gpsGeneration;
  locating = true;
  $('confirm-location').checked = false;
  $('get-location').disabled = true;
  $('gps-status').textContent = 'Obtendo uma leitura nova do GPS…';
  navigator.geolocation.getCurrentPosition((position) => {
    if (generation !== gpsGeneration) return;
    locating = false;
    $('get-location').disabled = false;
    originalLocation = {latitude: position.coords.latitude, longitude: position.coords.longitude,
      accuracy: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
      captured_at: new Date(position.timestamp).toISOString()};
    setPoint(originalLocation.latitude, originalLocation.longitude, 'gps');
    // Preserve a leitura original com precisão completa; arredonde apenas no campo visual.
    const accuracy = originalLocation.accuracy;
    $('gps-status').textContent = `GPS: ${originalLocation.latitude.toFixed(6)}, ${originalLocation.longitude.toFixed(6)} · precisão ${accuracy === null ? 'desconhecida' : `±${Math.round(accuracy)} m`} · ${new Date(position.timestamp).toLocaleTimeString('pt-BR')}. ${accuracy === null || accuracy > 30 ? 'Precisão baixa ou desconhecida: confira e corrija o ponto.' : 'Confirme o ponto antes de salvar.'}`;
    if (map) {
      map.setView([originalLocation.latitude, originalLocation.longitude], 18);
      if (accuracyCircle) accuracyCircle.remove();
      if (accuracy !== null) accuracyCircle = L.circle([originalLocation.latitude, originalLocation.longitude], {radius: accuracy, color: '#56806a', weight: 1}).addTo(map);
    }
  }, (error) => {
    if (generation !== gpsGeneration) return;
    locating = false;
    $('get-location').disabled = false;
    const messages = {1: 'Permissão negada. Libere localização nas configurações do navegador ou marque no mapa.', 2: 'Localização indisponível. Tente em uma área aberta ou marque no mapa.', 3: 'Tempo de leitura esgotado. Tente novamente ou marque no mapa.'};
    $('gps-status').textContent = messages[error.code] ?? 'Não foi possível obter GPS. Use o mapa.';
  }, {enableHighAccuracy: true, timeout: 20000, maximumAge: 0});
}

$('get-location').addEventListener('click', getLocation);
$('take-photo').addEventListener('click', () => { $('camera').value = ''; $('camera').click(); });
$('camera').addEventListener('change', () => {
  if (!$('camera').files.length) return;
  $('image').files = $('camera').files;
  $('photo-source').value = 'camera';
  $('image').dispatchEvent(new Event('change'));
});
$('clear-location').addEventListener('click', clearLocation);
$('photo-source').addEventListener('change', clearLocation);
for (const id of ['latitude', 'longitude']) $(id).addEventListener('change', () => {
  locationSource = 'manual';
  $('confirm-location').checked = false;
  const lat = Number($('latitude').value), lng = Number($('longitude').value);
  if ($('latitude').value && $('longitude').value && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    setPoint(lat, lng, 'manual');
    if (map) map.setView([lat, lng], 18);
  }
});

$('save-record').addEventListener('click', async () => {
  if (busy || saving || savedId) return;
  const file = $('image').files[0];
  const name = $('place-name').value.trim();
  if (!file || !name) { $('save-status').textContent = 'Selecione uma foto e informe o nome do local.'; return; }
  if (locating) { $('save-status').textContent = 'Aguarde a leitura do GPS ou escolha continuar sem coordenadas.'; return; }
  const hasCoordinates = $('latitude').value !== '' || $('longitude').value !== '';
  let point = null;
  if (hasCoordinates) {
    const lat = Number($('latitude').value), lng = Number($('longitude').value);
    if (!$('latitude').value || !$('longitude').value || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || !$('confirm-location').checked) {
      $('save-status').textContent = 'Informe coordenadas válidas e confirme o ponto, ou escolha continuar sem coordenadas.'; return;
    }
    point = locationSource === 'gps' && originalLocation
      ? {latitude: originalLocation.latitude, longitude: originalLocation.longitude}
      : {latitude: lat, longitude: lng};
  }
  const record = {name, building: $('building').value, floor: $('floor').value, notes: $('notes').value,
    photo_source: $('photo-source').value, original_location: originalLocation,
    location: point, location_source: point ? locationSource : 'unknown', location_confirmed: point ? $('confirm-location').checked : false,
    analysis, reviewed: $('reviewed').checked, final_category: $('final-category').value, final_description: $('final-description').value};
  saving = true;
  const controls = [...document.querySelectorAll('input, select, textarea, button')].map((element) => [element, element.disabled]);
  for (const [element] of controls) element.disabled = true;
  $('save-status').textContent = 'Salvando foto e registro no servidor…';
  const body = new FormData(); body.append('image', file); body.append('data', JSON.stringify(record));
  try {
    const response = await fetch('/api/records', {method: 'POST', body});
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Falha ao salvar.');
    savedId = data.id;
    $('save-status').textContent = `Salvo no servidor · ${data.status === 'reviewed' ? 'revisado' : 'pendente'} · ${new Date(data.created_at).toLocaleString('pt-BR')}. Toque em Nova coleta para continuar.`;
    await loadRecords();
  } catch (error) {
    $('save-status').textContent = `Não foi possível confirmar o salvamento: ${error.message}. Confira a lista antes de repetir para evitar duplicatas. O formulário foi preservado.`;
  } finally {
    saving = false;
    for (const [element, disabled] of controls) element.disabled = disabled;
    $('save-record').disabled = !!savedId;
    updateButton();
  }
});

$('new-record').addEventListener('click', () => {
  if (busy || saving) return;
  if ($('image').files.length && !savedId && !confirm('A foto atual ainda não foi salva. Descartar esta coleta?')) return;
  $('image').value = '';
  $('image').dispatchEvent(new Event('change'));
  $('save-record').disabled = false;
  for (const id of ['place-name', 'notes']) $(id).value = '';
  $('save-status').textContent = 'Nova coleta. Prédio e andar foram mantidos; confira antes de salvar.';
  window.scrollTo({top: 0, behavior: 'smooth'});
});

async function loadRecords() {
  try {
    const response = await fetch('/api/records');
    if (!response.ok) throw new Error('Falha ao consultar registros.');
    const records = await response.json();
    $('records-list').replaceChildren();
    if (recordsLayer) recordsLayer.clearLayers();
    $('records-status').textContent = `${records.length} coleta(s) salva(s). GeoJSON inclui somente as revisadas; sem coordenadas, a geometria é nula.`;
    for (const record of records) {
      const item = document.createElement('article'); item.className = 'record';
      const image = document.createElement('img'); image.src = `/api/records/${record.id}/photo`; image.alt = `Foto: ${record.name}`; image.loading = 'lazy';
      const title = document.createElement('h3'); title.textContent = record.name;
      const info = document.createElement('p'); info.textContent = `${record.building || 'Prédio não informado'} · ${record.floor || 'Andar não informado'} · ${record.status === 'reviewed' ? 'Revisado' : 'Pendente'} · ${new Date(record.created_at).toLocaleString('pt-BR')}`;
      const coordinates = document.createElement('p'); coordinates.textContent = record.location ? `${record.location.latitude.toFixed(6)}, ${record.location.longitude.toFixed(6)} · origem: ${record.location_source}` : 'Sem coordenadas';
      const details = document.createElement('details'); const summary = document.createElement('summary'); summary.textContent = 'Ver detalhes e sugestão original'; const pre = document.createElement('pre'); pre.textContent = JSON.stringify(record, null, 2); details.append(summary, pre);
      const remove = document.createElement('button'); remove.className = 'secondary'; remove.textContent = 'Excluir coleta e foto';
      remove.addEventListener('click', async () => {
        if (!confirm(`Excluir definitivamente a coleta “${record.name}” e sua foto do servidor?`)) return;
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
  } catch { $('records-status').textContent = 'Não foi possível carregar as coletas. Confira a conexão e tente atualizar.'; }
}
$('refresh-records').addEventListener('click', loadRecords);
loadConfig().then(loadRecords);
