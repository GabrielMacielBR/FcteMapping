/* Confete num <canvas> que cobre a tela: estoura de um ponto e cai com gravidade. Pedacinhos
   retangulares e bolinhas nas cores dadas; some sozinho. Com movimento reduzido, não faz nada. */
interface Pedaco {x: number; y: number; vx: number; vy: number; giro: number; vg: number; cor: string; w: number; h: number; redondo: boolean; vida: number}

export function confete(canvas: HTMLCanvasElement, origem: {x: number; y: number}, cores: string[], quantidade = 110): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pedacos: Pedaco[] = Array.from({length: quantidade}, () => {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.25, vel = 7 + Math.random() * 9;
    return {x: origem.x, y: origem.y, vx: Math.cos(ang) * vel, vy: Math.sin(ang) * vel, giro: Math.random() * 6, vg: (Math.random() - 0.5) * 0.4,
      cor: cores[Math.floor(Math.random() * cores.length)], w: 5 + Math.random() * 6, h: 3 + Math.random() * 4, redondo: Math.random() < 0.3, vida: 1};
  });
  let ultimo = performance.now();
  const quadro = (agora: number) => {
    const dt = Math.min(2, (agora - ultimo) / 16.7); ultimo = agora;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    let vivos = 0;
    for (const p of pedacos) {
      if (p.vida <= 0) continue;
      p.vy += 0.32 * dt; p.vx *= 0.985 ** dt; p.vy *= 0.99 ** dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.giro += p.vg * dt;
      if (p.y > innerHeight * 0.6) p.vida -= 0.012 * dt;
      if (p.y > innerHeight + 20) p.vida = 0;
      if (p.vida <= 0) continue;
      vivos++;
      ctx.save(); ctx.globalAlpha = Math.min(1, p.vida * 1.5); ctx.translate(p.x, p.y); ctx.rotate(p.giro); ctx.fillStyle = p.cor;
      if (p.redondo) { ctx.beginPath(); ctx.arc(0, 0, p.h * 0.7, 0, Math.PI * 2); ctx.fill(); }
      else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.giro * 1.7)) + 1);
      ctx.restore();
    }
    if (vivos) requestAnimationFrame(quadro); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  };
  requestAnimationFrame(quadro);
}

/** Estouro curto de confete em DOM (CSS .confete em ui.css), para avaliar e chegar ao destino. */
export function estourarConfete(x = innerWidth / 2, y = innerHeight / 2): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cores = ['#F3D27A', '#C0582F', '#2E6390', '#7CCDBD', '#D3827F', '#8063A5'];
  const caixa = document.createElement('div');
  caixa.className = 'confete';
  caixa.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 28; i++) {
    const p = document.createElement('i');
    const ang = Math.random() * Math.PI * 2, forca = 90 + Math.random() * 140;
    p.style.cssText = `left:${x}px;top:${y}px;background:${cores[i % cores.length]};--dx:${Math.cos(ang) * forca}px;--dy:${Math.sin(ang) * forca - 120}px;--r:${Math.random() * 720 - 360}deg;animation-delay:${Math.random() * 80}ms`;
    caixa.append(p);
  }
  document.body.append(caixa);
  setTimeout(() => caixa.remove(), 1600);
}
