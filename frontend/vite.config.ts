import {resolve} from 'node:path';
import {defineConfig, type Plugin} from 'vite';
import react from '@vitejs/plugin-react';
import {VitePWA} from 'vite-plugin-pwa';

// Mesmas rotas que o FastAPI entrega (backend/web.py), para o `npm run dev` abrir igual.
const PAGINAS: Record<string, string> = {
  '/entrar': '/entrar.html',
  '/coleta': '/coleta.html',
  '/planta': '/planta.html',
  '/planta/editar': '/editor.html',
  '/ru': '/ru.html',
};

function rotasDasPaginas(): Plugin {
  return {
    name: 'rotas-das-paginas',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const [caminho, busca] = (req.url || '').split('?');
        if (PAGINAS[caminho]) req.url = PAGINAS[caminho] + (busca ? `?${busca}` : '');
        next();
      });
    },
  };
}

const BACKEND = process.env.BACKEND_URL || 'http://127.0.0.1:8000';

export default defineConfig({
  plugins: [
    react(),
    rotasDasPaginas(),
    // Só injeta a lista de arquivos do build no service worker (src/sw.ts); o resto é nosso.
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectRegister: false,
      manifest: false,
      injectManifest: {
        // Só o que passa pelo Vite; os arquivos de public/ estão em PUBLICOS, no próprio sw.ts.
        globPatterns: ['static/**/*.{js,css,png,svg,woff2}'],
        // O leitor de PDF só serve ao editor, que já exige internet para salvar.
        globIgnores: ['static/pdf*'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
      },
      devOptions: {enabled: false},
    }),
  ],
  build: {
    outDir: 'dist',
    // "assets/" fica para os dados e ícones (public/assets), servidos sem hash.
    assetsDir: 'static',
    target: 'es2022',
    sourcemap: true,
    // MapLibre sozinho tem ~800 kB; o aviso padrão (500 kB) não ajuda aqui.
    chunkSizeWarningLimit: 1000,
    // Bibliotecas grandes em arquivos próprios: mudam pouco e ficam no cache entre deploys.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {name: 'maplibre', test: /node_modules[\\/]maplibre-gl/},
            {name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/},
            {name: 'leaflet', test: /node_modules[\\/]leaflet/},
            // Prato 3D do RU (/ru): só baixa quando a tela pede.
            {name: 'three', test: /node_modules[\\/]three[\\/]/},
          ],
        },
      },
      input: {
        campus: resolve(import.meta.dirname, 'index.html'),
        coleta: resolve(import.meta.dirname, 'coleta.html'),
        entrar: resolve(import.meta.dirname, 'entrar.html'),
        planta: resolve(import.meta.dirname, 'planta.html'),
        editor: resolve(import.meta.dirname, 'editor.html'),
        ru: resolve(import.meta.dirname, 'ru.html'),
      },
    },
  },
  worker: {format: 'es'},
  server: {
    port: 5173,
    // changeOrigin: false mantém o Host do Vite; o backend compara Origin com Host e recusava o
    // POST do chat (403) quando o proxy trocava o Host pelo do backend.
    proxy: Object.fromEntries(['/api', '/health', '/tiles', '/ping', '/perguntar'].map((p) => [p, {target: BACKEND, changeOrigin: false}])),
  },
});
