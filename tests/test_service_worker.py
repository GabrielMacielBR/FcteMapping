"""Service worker (frontend/sw.js) rodado no Node com cache e rede simulados.

O problema que motivou: arquivos velhos ficavam no cache e só uma aba anônima
mostrava o deploy novo. Aqui a regra é: rede primeiro, cópia só sem rede.
"""
from pathlib import Path
import json
import shutil
import subprocess

import pytest

SW = Path(__file__).resolve().parents[1] / 'frontend' / 'sw.js'
node = shutil.which('node')
pytestmark = pytest.mark.skipif(node is None, reason='Node não instalado')

HARNESS = r'''
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const ORIGIN = 'https://app.test';
const source = readFileSync(process.argv[2], 'utf8').replace('__APP_VERSION__', 'v1');

function makeCaches() {
  const stores = new Map();
  const key = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;
  const strip = (u) => u.split('?')[0];
  const store = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      async match(r, opts = {}) {
        const k = key(r);
        for (const [stored, resp] of m) {
          if (stored === k || (opts.ignoreSearch && strip(stored) === strip(k))) return resp.clone();
        }
        return undefined;
      },
      async put(r, resp) { m.set(key(r), resp.clone()); },
      async keys() { return [...m.keys()].map((u) => new Request(u)); },
      async delete(r) { return m.delete(key(r)); },
    };
  };
  return {stores, open: async (n) => store(n), keys: async () => [...stores.keys()],
          delete: async (n) => stores.delete(n), store};
}

const net = {online: true, delay: 0, files: {}, hits: []};
async function fakeFetch(input) {
  const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
  net.hits.push(url.pathname + url.search);
  if (net.delay) await new Promise((r) => setTimeout(r, net.delay));
  if (!net.online) throw new TypeError('Failed to fetch');
  const body = net.files[url.pathname];
  if (body === undefined) return new Response('nao achou', {status: 404});
  if (typeof body === 'number') return new Response('erro', {status: body});
  return new Response(body, {status: 200});
}

const handlers = {};
const caches = makeCaches();
const self = {
  location: new URL(ORIGIN + '/sw.js'),
  addEventListener: (t, f) => { handlers[t] = f; },
  skipWaiting: async () => {}, clients: {claim: async () => {}, matchAll: async () => []},
};
const ctx = vm.createContext({self, caches, fetch: fakeFetch, Request, Response, Headers, URL, setTimeout,
                              clearTimeout, Promise, JSON, console, Set, Math, Date, indexedDB: undefined});
vm.runInContext(source, ctx);

// Response.type é 'default' no Node; no navegador a mesma origem é 'basic'.
Object.defineProperty(Response.prototype, 'type', {get() { return 'basic'; }});

async function dispatch(path, {mode = 'cors', destination = '', origin = ORIGIN} = {}) {
  const request = new Request(origin + path);
  Object.defineProperty(request, 'mode', {value: mode});
  Object.defineProperty(request, 'destination', {value: destination});
  let responded = null; const waits = [];
  handlers.fetch({request, respondWith: (p) => { responded = Promise.resolve(p); }, waitUntil: (p) => waits.push(p)});
  if (!responded) return {intercepted: false};
  const response = await responded;
  await Promise.all(waits);
  return {intercepted: true, status: response.status, location: response.headers.get('location'),
          text: response.status < 300 ? await response.text() : ''};
}

async function install() {
  const waits = [];
  handlers.install({waitUntil: (p) => waits.push(p)});
  await Promise.all(waits);
  const act = [];
  handlers.activate({waitUntil: (p) => act.push(p)});
  await Promise.all(act);
}

const out = {};
net.files = {'/': 'campus-v1', '/coleta': 'coleta-v1', '/assets/js/campus.js': 'js-v1',
             '/assets/js/rotas.js': 'rotas-v1', '/assets/data/chao.geojson': '{"v":1}'};
await caches.open('coleta-shell-velho');  // cache de uma versão anterior
await install();
out.cachesDepois = await caches.keys();
out.precache = [...caches.stores.get('coleta-shell-v1').keys()].map((u) => new URL(u).pathname);

net.files['/assets/js/campus.js'] = 'js-v2';
net.files['/'] = 'campus-v2';
out.jsNovo = (await dispatch('/assets/js/campus.js')).text;
out.paginaNova = (await dispatch('/', {mode: 'navigate'})).text;
out.paginaComPredio = (await dispatch('/planta?predio=ued', {mode: 'navigate'}));
net.files['/planta'] = 'planta-v1';
out.paginaComPredio2 = (await dispatch('/planta?predio=ued', {mode: 'navigate'})).text;

net.online = false;
out.jsOffline = (await dispatch('/assets/js/campus.js')).text;
out.paginaOffline = (await dispatch('/', {mode: 'navigate'})).text;
out.plantaOffline = (await dispatch('/planta?predio=uac', {mode: 'navigate'})).text;
out.semCopiaOffline = (await dispatch('/assets/js/inexistente.js')).status;
out.linkAntigoOffline = await dispatch('/?predio=ued&sala=T-001', {mode: 'navigate'});
out.previaClimaOffline = (await dispatch('/?clima=chuva', {mode: 'navigate'})).text;
net.online = true;

net.files['/'] = 503;  // servidor acordando
out.servidorDormindo = (await dispatch('/', {mode: 'navigate'})).text;
net.files['/'] = 'campus-v3';

out.docs = (await dispatch('/docs', {mode: 'navigate'})).intercepted;
out.exportacao = (await dispatch('/api/export.csv', {mode: 'navigate'})).intercepted;
out.api = (await dispatch('/api/records')).intercepted;
out.clima = (await dispatch('/v1/forecast?latitude=-16', {origin: 'https://api.open-meteo.com'})).intercepted;

net.delay = 50;
out.rotas = (await dispatch('/assets/js/rotas.js')).text;
console.log(JSON.stringify(out));
'''


def test_service_worker_rede_primeiro_e_offline(tmp_path):
    script = tmp_path / 'harness.mjs'
    script.write_text(HARNESS)
    result = subprocess.run([node, str(script), str(SW)], capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stderr
    out = json.loads(result.stdout)
    # Instalação: caches de versões antigas apagados; arquivos essenciais guardados.
    assert 'coleta-shell-velho' not in out['cachesDepois']
    assert {'/', '/coleta', '/assets/js/campus.js', '/assets/js/rotas.js', '/assets/data/chao.geojson'} <= set(out['precache'])
    # Com rede, o deploy novo aparece na hora (antes vinha a cópia velha).
    assert out['jsNovo'] == 'js-v2' and out['paginaNova'] == 'campus-v2'
    assert out['paginaComPredio2'] == 'planta-v1'
    # Sem rede: a última cópia, inclusive da página aberta com ?predio=.
    assert out['jsOffline'] == 'js-v2' and out['paginaOffline'] == 'campus-v2'
    assert out['plantaOffline'] == 'planta-v1'
    assert out['semCopiaOffline'] == 503
    assert out['linkAntigoOffline']['status'] == 302
    assert out['linkAntigoOffline']['location'].endswith('/coleta?predio=ued&sala=T-001')
    # Erro 5xx com cópia guardada: mostra a cópia em vez da página de erro.
    # /?clima=chuva é o mapa do campus (prévia do tempo), não o link antigo da coleta.
    assert out['previaClimaOffline'] == 'campus-v2'
    assert out['servidorDormindo'] == 'campus-v2'
    # Fora do cache: documentação, downloads, API e APIs de terceiros.
    assert out['docs'] is False and out['exportacao'] is False
    assert out['api'] is False and out['clima'] is False
    assert out['rotas'] == 'rotas-v1'


def test_tudo_que_as_paginas_carregam_esta_no_cache_offline():
    """Módulo novo esquecido na lista = página quebrada sem rede (o import falha inteiro)."""
    import re
    texto = SW.read_text(encoding='utf-8')
    lista = set(re.findall(r"'(/[^']*)'", texto.split('const SHELL_FILES = [')[1].split('];')[0]))
    frontend = SW.parent
    faltando, vistos = [], set()

    def modulo(caminho):
        if caminho in vistos:
            return
        vistos.add(caminho)
        if caminho not in lista:
            faltando.append(caminho)
        arquivo = frontend / caminho.lstrip('/')
        if caminho.endswith('.js') and arquivo.exists():
            for importado in re.findall(r"^\s*import\b[^'\"]*['\"](\./[^'\"]+)['\"]", arquivo.read_text(encoding='utf-8'), re.M):
                modulo('/assets/js/' + importado[2:])

    for pagina in ('campus.html', 'index.html', 'planta.html', 'editor.html'):
        html = (frontend / pagina).read_text(encoding='utf-8')
        for recurso in re.findall(r'(?:src|href)="(/assets/[^"]+\.(?:js|css))"', html):
            modulo(recurso)
    assert not faltando, f'Fora do SHELL_FILES do sw.js: {faltando}'
