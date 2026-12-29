import { useEffect, useRef } from 'react';

const COLORS = ['#7c3aed', '#3b82f6', '#ec4899', '#22c55e', '#e2b714'];
const PARTICLE_COUNT_DESKTOP = 24;
const PARTICLE_COUNT_MOBILE = 12;
const TARGET_FPS = 30;
const FRAME_MS = 1000 / TARGET_FPS;
const MOBILE_QUERY = '(max-width: 768px)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

interface FallingParticle {
  /** Horizontal start as a fraction of the viewport width. */
  xFraction: number;
  size: number;
  colorIndex: number;
  speed: number;
  drift: number;
  period: number;
  opacity: number;
  phase: number;
}

/** Pre-rendered blurred tile sprites, keyed by color index. Created once per session. */
const spriteCache = new Map<number, HTMLCanvasElement>();
const SPRITE_SIZE = 160;
const SPRITE_PAD = 24;

function createTileSprite(colorIndex: number): HTMLCanvasElement {
  const size = SPRITE_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = size + SPRITE_PAD * 2;
  canvas.height = size + SPRITE_PAD * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.translate(SPRITE_PAD, SPRITE_PAD);
  // Bake the blur once so the live canvas needs no per-frame CSS or canvas filter.
  // Sprite pixels scale down to ~50-80px tiles, so blur proportionally more here.
  if ('filter' in ctx) {
    try {
      const blurPx = (4 * size) / 65;
      ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
    } catch {
      // Older browsers may expose the property without supporting canvas filters.
    }
  }
  ctx.fillStyle = COLORS[colorIndex] ?? COLORS[0];
  const r = size * 0.15;
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(size - r, 0);
  ctx.quadraticCurveTo(size, 0, size, r);
  ctx.lineTo(size, size - r);
  ctx.quadraticCurveTo(size, size, size - r, size);
  ctx.lineTo(r, size);
  ctx.quadraticCurveTo(0, size, 0, size - r);
  ctx.lineTo(0, r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.closePath();
  ctx.fill();
  return canvas;
}

function getSprite(colorIndex: number): HTMLCanvasElement {
  let sprite = spriteCache.get(colorIndex);
  if (!sprite) {
    sprite = createTileSprite(colorIndex);
    spriteCache.set(colorIndex, sprite);
  }
  return sprite;
}

function buildParticles(count: number): FallingParticle[] {
  const particles: FallingParticle[] = [];
  for (let i = 0; i < count; i++) {
    const hash = i * 0.381966011250105;
    const xFraction = hash % 1;
    const speed = 25 + ((hash * 30) % 35);
    const drift = ((hash * 200) % 40) - 20;
    const period = ((hash * 20) % 10) + 8;
    particles.push({
      xFraction,
      size: 50 + ((hash * 20) % 30),
      colorIndex: Math.floor((hash * 100) % COLORS.length) % COLORS.length,
      speed,
      drift,
      period,
      opacity: 0.6,
      phase: i * 1.7,
    });
  }
  return particles;
}

interface FallingTilesProps {
  /** Pause the decorative animation while a modal is covering the menu. */
  paused?: boolean;
}

export function FallingTiles({ paused = false }: FallingTilesProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const elapsedRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let rafId = 0;
    let lastTimestamp = 0;
    let lastDraw = 0;
    let running = false;

    const mobileQuery = window.matchMedia(MOBILE_QUERY);
    const reducedMotionQuery = window.matchMedia(REDUCED_MOTION_QUERY);
    const particleCount = mobileQuery.matches ? PARTICLE_COUNT_MOBILE : PARTICLE_COUNT_DESKTOP;
    const particles = buildParticles(particleCount);
    const sprites = COLORS.map((_, index) => getSprite(index));

    const drawFrame = (elapsed: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const wrapHeight = height + 160;
      for (const p of particles) {
        const wrappedY = ((elapsed * p.speed) % wrapHeight) - 80;
        const xPos = p.xFraction * width + p.drift * Math.sin(elapsed * 2 * Math.PI / p.period);
        const angle = elapsed * 0.3 + p.phase;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const half = p.size / 2;
        // drawImage with a rotation matrix does not need save/restore or path building.
        ctx.setTransform(cos, sin, -sin, cos, xPos, wrappedY);
        ctx.globalAlpha = p.opacity;
        ctx.drawImage(sprites[p.colorIndex], -half, -half, p.size, p.size);
      }
      ctx.globalAlpha = 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    const drawStatic = () => {
      // A calm, evenly scattered frame for reduced-motion users.
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const row = Math.floor(i / 6);
        const col = i % 6;
        const xPos = ((col + 0.5 + (row % 2) * 0.35) / 6) * width;
        const yPos = ((row + 0.5) / Math.ceil(particles.length / 6)) * height;
        const angle = p.phase * 0.6;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const half = p.size / 2;
        ctx.setTransform(cos, sin, -sin, cos, xPos, yPos);
        ctx.globalAlpha = p.opacity;
        ctx.drawImage(sprites[p.colorIndex], -half, -half, p.size, p.size);
      }
      ctx.globalAlpha = 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    const stop = () => {
      running = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const animate = (now: number) => {
      if (!running) return;
      if (pausedRef.current) {
        stop();
        return;
      }
      rafId = requestAnimationFrame(animate);
      if (lastTimestamp === 0) {
        lastTimestamp = now;
        lastDraw = now;
      }
      const delta = Math.min(100, now - lastTimestamp);
      lastTimestamp = now;
      if (now - lastDraw < FRAME_MS - 1) return;
      lastDraw = now;
      elapsedRef.current += delta / 1000;
      drawFrame(elapsedRef.current);
    };

    const start = () => {
      if (running || pausedRef.current || document.hidden || reducedMotionQuery.matches) return;
      running = true;
      lastTimestamp = 0;
      lastDraw = 0;
      rafId = requestAnimationFrame(animate);
    };

    const resize = () => {
      width = Math.max(1, window.innerWidth);
      height = Math.max(1, window.innerHeight);
      // Decorative, blurred layer at 18% opacity: cap DPR at 1 so retina screens
      // don't pay 4x the pixels for no visible benefit.
      canvas.width = width;
      canvas.height = height;
      if (reducedMotionQuery.matches || pausedRef.current || document.hidden) {
        if (reducedMotionQuery.matches) drawStatic();
      } else {
        drawFrame(elapsedRef.current);
        start();
      }
    };

    let resizeTimer = 0;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(resize, 120);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        stop();
      } else if (reducedMotionQuery.matches) {
        drawStatic();
      } else {
        start();
      }
    };

    const onMotionChange = () => {
      stop();
      if (reducedMotionQuery.matches) {
        drawStatic();
      } else {
        start();
      }
    };

    resize();
    if (reducedMotionQuery.matches) drawStatic();

    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibilityChange);
    reducedMotionQuery.addEventListener?.('change', onMotionChange);

    return () => {
      stop();
      window.clearTimeout(resizeTimer);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reducedMotionQuery.removeEventListener?.('change', onMotionChange);
    };
  }, []);

  // React to the paused prop without re-creating particles/sprites.
  useEffect(() => {
    if (paused) return;
    // Triggering a visibility event is not appropriate here; instead dispatch a
    // synthetic resize so the running effect restarts the loop when unpaused.
    window.dispatchEvent(new Event('resize'));
  }, [paused]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        opacity: 0.18,
        pointerEvents: 'none',
        contain: 'strict',
      }}
    />
  );
}
