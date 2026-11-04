// Unit tests for collection state; no real GPS, browser, network or AI calls.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

async function setup() {
  const elements = new Map();
  const saved = [];
  const gps = [];
  const calls = [];
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '', checked: false, disabled: false, hidden: false, files: [], textContent: '',
      listeners: {}, addEventListener(event, handler) { this.listeners[event] = handler; },
      removeAttribute() {}, setAttribute() {}, replaceChildren() {},
    });
    return elements.get(id);
  }
  class FormData {
    constructor() { this.values = {}; }
    append(key, value) { this.values[key] = value; }
  }
  const context = vm.createContext({
    document: {getElementById: element, querySelectorAll: () => [...elements.values()]},
    window: {isSecureContext: true, scrollTo() {}},
    navigator: {geolocation: {getCurrentPosition(success, failure, options) { gps.push({success, failure, options}); }}},
    URL: {createObjectURL: () => 'blob:unit-test', revokeObjectURL() {}},
    FormData, console, confirm: () => true,
    fetch: async (path, options) => {
      calls.push(path);
      if (path === '/health') return {ok: true, json: async () => ({simulated: true, provider: 'mock', model: 'simulacao-v1', max_image_bytes: 10485760})};
      if (path === '/api/records' && options?.method === 'POST') {
        const record = JSON.parse(options.body.values.data); saved.push(record);
        return {ok: true, json: async () => ({id: 'test-id', created_at: '2026-11-04T15:00:00Z', status: 'pending'})};
      }
      if (path === '/api/records') return {ok: true, json: async () => []};
      throw new Error('Unexpected request');
    },
  });
  vm.runInContext(fs.readFileSync('backend/static/app.js', 'utf8'), context);
  await new Promise(setImmediate);
  element('photo-source').value = 'gallery';
  element('final-category').value = 'desconhecido';
  const trigger = async (id, event = 'click') => element(id).listeners[event]({preventDefault() {}});
  const selectPhoto = () => {
    element('image').files = [{name: 'test.jpg', type: 'image/jpeg', size: 100}];
    return trigger('image', 'change');
  };
  return {element, saved, gps, calls, context, trigger, selectPhoto};
}

test('gallery does not automatically obtain GPS even when automatic collection is enabled', async () => {
  const ui = await setup();
  ui.element('auto-gps').checked = true;
  await ui.selectPhoto();
  assert.equal(ui.gps.length, 0);
});

test('fresh camera photo requests uncached GPS and preserves original precision when saved', async () => {
  const ui = await setup();
  ui.element('photo-source').value = 'camera';
  ui.element('auto-gps').checked = true;
  await ui.selectPhoto();
  assert.equal(ui.gps.length, 1);
  assert.equal(ui.gps[0].options.maximumAge, 0);
  const latitude = -15.123456789, longitude = -47.123456789;
  ui.gps[0].success({coords: {latitude, longitude, accuracy: 12}, timestamp: Date.now()});
  ui.element('place-name').value = 'Fictional test';
  // Cannot persist an unconfirmed GPS point.
  await ui.trigger('save-record');
  assert.equal(ui.saved.length, 0);
  ui.element('confirm-location').checked = true;
  await ui.trigger('save-record');
  assert.equal(ui.saved.length, 1);
  assert.equal(ui.saved[0].location.latitude, latitude);
  assert.equal(ui.saved[0].original_location.longitude, longitude);
  assert.equal(ui.saved[0].location_source, 'gps');
  assert.equal(ui.saved[0].analysis, null);
  assert.ok(!ui.calls.includes('/api/analyze'));
});

test('late GPS callback cannot overwrite a point manually corrected during acquisition', async () => {
  const ui = await setup();
  await ui.trigger('get-location');
  vm.runInContext('setPoint(-15, -47, "manual")', ui.context);
  ui.gps[0].success({coords: {latitude: -10, longitude: -40, accuracy: 5}, timestamp: Date.now()});
  assert.equal(Number(ui.element('latitude').value), -15);
  assert.equal(Number(ui.element('longitude').value), -47);
});

test('selecting a new photo clears old location and ignores outstanding GPS response', async () => {
  const ui = await setup();
  await ui.trigger('get-location');
  await ui.selectPhoto();
  ui.gps[0].success({coords: {latitude: -10, longitude: -40, accuracy: 5}, timestamp: Date.now()});
  assert.equal(ui.element('latitude').value, '');
  assert.equal(ui.element('confirm-location').checked, false);
});
