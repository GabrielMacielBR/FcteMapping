/* Ditado por voz e leitura de QR/código de barras, quando o navegador oferece.
   Sem suporte, os botões ficam escondidos e o campo continua digitável. */

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export const canDictate = Boolean(Recognition);
export const canScan = 'BarcodeDetector' in window && Boolean(navigator.mediaDevices?.getUserMedia);

let active: SpeechRecognition | null = null;

/* Liga o ditado num campo de texto. Toca de novo para parar. */
export function dictate(field: HTMLInputElement | HTMLTextAreaElement, button: HTMLElement, onStatus: (texto: string) => void = () => {}): void {
  if (!Recognition) return;
  if (active) { active.stop(); return; }
  const recognition = new Recognition();
  recognition.lang = 'pt-BR';
  recognition.interimResults = true;
  recognition.continuous = true;
  const base = field.value ? `${field.value.trimEnd()} ` : '';
  let finalText = '';
  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const piece = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalText += piece;
      else interim += piece;
    }
    field.value = (base + finalText + interim).slice(0, Number(field.maxLength) > 0 ? field.maxLength : 3000);
    field.dispatchEvent(new Event('input', {bubbles: true}));
  };
  recognition.onerror = (event) => {
    onStatus(event.error === 'not-allowed' ? 'Microfone bloqueado. Libere nas configurações do navegador.'
      : event.error === 'network' ? 'O ditado precisa de internet neste navegador.' : 'O ditado parou. Toque de novo para continuar.');
  };
  recognition.onend = () => {
    active = null;
    button.setAttribute('aria-pressed', 'false');
    button.textContent = '🎤 Ditar';
  };
  try {
    recognition.start();
    active = recognition;
    button.setAttribute('aria-pressed', 'true');
    button.textContent = '■ Parar ditado';
    onStatus('Ouvindo… fale normalmente. Toque em “Parar ditado” ao terminar.');
  } catch {
    onStatus('Não foi possível iniciar o ditado.');
  }
}

/* Abre a câmera num diálogo e devolve o primeiro código lido, ou null. */
export async function scan(dialog: HTMLDialogElement, video: HTMLVideoElement, status: HTMLElement): Promise<string | null> {
  if (!canScan) return null;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}, audio: false});
  } catch {
    status.textContent = 'Câmera indisponível ou bloqueada. Digite o código.';
    return null;
  }
  const Detector = window.BarcodeDetector!;
  const formats = await Detector.getSupportedFormats?.().catch(() => undefined);
  const detector = new Detector(formats?.length ? {formats} : undefined);
  video.srcObject = stream;
  dialog.showModal();
  status.textContent = 'Aponte para o QR code ou código de barras.';
  try { await video.play(); } catch { /* alguns navegadores tocam sozinhos */ }
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: string | null) => {
      if (done) return;
      done = true;
      for (const track of stream.getTracks()) track.stop();
      video.srcObject = null;
      if (dialog.open) dialog.close();
      resolve(value);
    };
    dialog.addEventListener('close', () => finish(null), {once: true});
    const tick = async () => {
      if (done) return;
      try {
        const codes = await detector.detect(video);
        if (codes.length) { finish(codes[0].rawValue.trim().slice(0, 100)); return; }
      } catch { /* quadro ainda não pronto */ }
      setTimeout(tick, 250);
    };
    tick();
  });
}
