/// <reference types="vite/client" />

declare module 'maplibre-gl/dist/maplibre-gl-csp.js' {
  const maplibregl: unknown;
  export default maplibregl;
}

// Ditado por voz (Web Speech API): Chrome e Safari ainda usam o prefixo webkit.
interface Window {
  SpeechRecognition?: new () => SpeechRecognition;
  webkitSpeechRecognition?: new () => SpeechRecognition;
  BarcodeDetector?: BarcodeDetectorClasse;
}

interface SpeechRecognition extends EventTarget {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: SpeechRecognitionEvento) => void) | null;
  onerror: ((ev: {error: string}) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

interface SpeechRecognitionEvento {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{transcript: string}> & {isFinal: boolean}>;
}

interface BarcodeDetectorClasse {
  new (opcoes?: {formats: string[]}): {detect(fonte: CanvasImageSource): Promise<{rawValue: string}[]>};
  getSupportedFormats?(): Promise<string[]>;
}

/* Globais que as partes da página do campus compartilham (e o tema.js, script comum). */
interface Window {
  temaFcte?: {aplicar(pref?: string): string; atual(): string; preferencia(): string; trocar(): string};
  climaFcte?: import('./campus/clima.ts').ControleClima | null;
  modoLeveFcte?: boolean;
  configFcte?: {abrir(): void};
  milton?: {abrir(opcoes?: {focar?: boolean}): void; fechar(): void; perguntar(texto: string): void; humor(h: string, ms?: number): void};
}
