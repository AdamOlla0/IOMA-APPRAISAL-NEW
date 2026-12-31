import React, { useEffect, useRef, useState } from 'react';

type Star = { x: number; y: number; vx: number; vy: number; size: number; tone: number; ray: boolean; phase: number };

const random = (min: number, max: number) => min + Math.random() * (max - min);

function makeStars(width: number, height: number): Star[] {
  const count = width < 700 ? 72 : 135;
  return Array.from({ length: count }, () => ({
    x: Math.random() * width,
    y: Math.random() * height,
    vx: random(-0.018, 0.018),
    vy: random(-0.012, 0.012),
    size: random(0.55, 1.55),
    tone: Math.random(),
    ray: Math.random() < 0.055,
    phase: Math.random() * Math.PI * 2,
  }));
}

function makeSecretTargets(width: number, height: number): { x: number; y: number }[] {
  const off = document.createElement('canvas');
  off.width = 420;
  off.height = 130;
  const ctx = off.getContext('2d');
  if (!ctx) return [];
  ctx.fillStyle = '#fff';
  ctx.font = '900 116px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('2027', 210, 66);
  const pixels = ctx.getImageData(0, 0, off.width, off.height).data;
  const targets: { x: number; y: number }[] = [];
  for (let y = 0; y < off.height; y += 5) {
    for (let x = 0; x < off.width; x += 5) {
      if (pixels[(y * off.width + x) * 4 + 3] > 80) targets.push({ x: width / 2 + x - 210, y: height / 2 + y - 65 });
    }
  }
  return targets;
}

export function NightSky({ onSecretChange }: { onSecretChange: (active: boolean) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointerRef = useRef({ x: -9999, y: -9999, active: false });
  const secretRef = useRef(false);
  const holdTimerRef = useRef<number | null>(null);
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(mq.matches);
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let width = 0;
    let height = 0;
    let stars: Star[] = [];
    let targets: { x: number; y: number }[] = [];
    let raf = 0;
    let visible = !document.hidden;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      stars = makeStars(width, height);
      targets = makeSecretTargets(width, height);
      if (reduced) drawScene();
    };

    const burst = (x: number, y: number, all = false) => {
      for (const star of stars) {
        const dx = star.x - x;
        const dy = star.y - y;
        const distance = Math.hypot(dx, dy) || 1;
        if (all || distance < 210) {
          const speed = all ? random(1.3, 4.2) : random(.7, 2.3);
          star.vx += (dx / distance) * speed;
          star.vy += (dy / distance) * speed;
        }
      }
    };

    const drawMilkyWay = () => {
      ctx.save();
      ctx.translate(width * .52, height * .42);
      ctx.rotate(-.38);
      const grad = ctx.createLinearGradient(-width * .7, 0, width * .7, 0);
      grad.addColorStop(0, 'rgba(90,115,205,0)');
      grad.addColorStop(.35, 'rgba(120,145,225,.035)');
      grad.addColorStop(.5, 'rgba(205,215,255,.065)');
      grad.addColorStop(.65, 'rgba(120,145,225,.035)');
      grad.addColorStop(1, 'rgba(90,115,205,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(0, 0, width * .72, height * .075, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const drawScene = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#070a1c';
      ctx.fillRect(0, 0, width, height);
      drawMilkyWay();
      const pointer = pointerRef.current;

      if (pointer.active && !secretRef.current) {
        ctx.strokeStyle = 'rgba(145,180,255,.14)';
        ctx.lineWidth = .55;
        const near = stars.filter(star => Math.hypot(star.x - pointer.x, star.y - pointer.y) < 115);
        for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {
          const a = near[i], b = near[j];
          const distance = Math.hypot(a.x - b.x, a.y - b.y);
          if (distance < 82) {
            ctx.globalAlpha = 1 - distance / 82;
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
      }

      for (let i = 0; i < stars.length; i++) {
        const star = stars[i];
        if (!reduced && visible) {
          if (secretRef.current && targets.length) {
            const target = targets[i % targets.length];
            star.vx += (target.x - star.x) * .009;
            star.vy += (target.y - star.y) * .009;
          } else if (pointer.active) {
            const dx = pointer.x - star.x;
            const dy = pointer.y - star.y;
            const distance = Math.hypot(dx, dy) || 1;
            if (distance < 150) {
              const force = (150 - distance) * .0008;
              star.vx += dx / distance * force;
              star.vy += dy / distance * force;
            }
          }
          star.x += star.vx;
          star.y += star.vy;
          star.vx *= secretRef.current ? .9 : .985;
          star.vy *= secretRef.current ? .9 : .985;
          if (star.x < -5) star.x = width + 5;
          if (star.x > width + 5) star.x = -5;
          if (star.y < -5) star.y = height + 5;
          if (star.y > height + 5) star.y = -5;
        }

        const twinkle = reduced ? .9 : .76 + Math.sin(performance.now() * .001 + star.phase) * .14;
        const color = star.tone < .7 ? `rgba(245,248,255,${twinkle})` : star.tone < .88 ? `rgba(172,205,255,${twinkle})` : `rgba(255,224,184,${twinkle})`;
        ctx.fillStyle = color;
        ctx.fillRect(star.x, star.y, star.size, star.size);
        if (star.ray) {
          ctx.strokeStyle = color;
          ctx.lineWidth = .45;
          ctx.beginPath(); ctx.moveTo(star.x - 3.2, star.y + .5); ctx.lineTo(star.x + 3.2, star.y + .5); ctx.moveTo(star.x + .5, star.y - 3.2); ctx.lineTo(star.x + .5, star.y + 3.2); ctx.stroke();
        }
      }
    };

    const frame = () => {
      drawScene();
      raf = requestAnimationFrame(frame);
    };

    const visibility = () => {
      visible = !document.hidden;
      if (visible && !reduced) { cancelAnimationFrame(raf); frame(); }
      else cancelAnimationFrame(raf);
    };

    resize();
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', visibility);
    if (!reduced) frame();

    const pointerDown = (event: PointerEvent) => {
      if (reduced) return;
      pointerRef.current = { x: event.offsetX, y: event.offsetY, active: true };
      canvas.setPointerCapture?.(event.pointerId);
      holdTimerRef.current = window.setTimeout(() => {
        secretRef.current = true;
        onSecretChange(true);
      }, 850);
    };
    const pointerMove = (event: PointerEvent) => {
      if (reduced) return;
      pointerRef.current = { x: event.offsetX, y: event.offsetY, active: true };
    };
    const pointerUp = (event: PointerEvent) => {
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
      if (secretRef.current) {
        burst(width / 2, height / 2, true);
        secretRef.current = false;
        onSecretChange(false);
      } else {
        burst(event.offsetX, event.offsetY);
      }
      pointerRef.current.active = false;
    };
    const pointerCancel = () => {
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
      pointerRef.current.active = false;
      if (secretRef.current) { secretRef.current = false; onSecretChange(false); }
    };

    canvas.addEventListener('pointerdown', pointerDown);
    canvas.addEventListener('pointermove', pointerMove);
    canvas.addEventListener('pointerup', pointerUp);
    canvas.addEventListener('pointercancel', pointerCancel);
    canvas.addEventListener('pointerleave', () => { pointerRef.current.active = false; });

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', visibility);
      canvas.removeEventListener('pointerdown', pointerDown);
      canvas.removeEventListener('pointermove', pointerMove);
      canvas.removeEventListener('pointerup', pointerUp);
      canvas.removeEventListener('pointercancel', pointerCancel);
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    };
  }, [reduced, onSecretChange]);

  return <><canvas ref={canvasRef} className="night-sky-canvas" aria-hidden="true" /><p className="night-sky-hint">Move to lead the stars. Tap to burst. Press and hold the sky for a secret.</p></>;
}

export function AliveGlow() {
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const update = () => { setHidden(document.hidden); document.documentElement.classList.toggle('effects-hidden', document.hidden); };
    update();
    document.addEventListener('visibilitychange', update);
    return () => { document.removeEventListener('visibilitychange', update); document.documentElement.classList.remove('effects-hidden'); };
  }, []);
  return <div className={`alive-glow${hidden ? ' is-hidden' : ''}`} aria-hidden="true" />;
}

export function EdgeTravel() {
  return <span className="edge-travel" aria-hidden="true" />;
}
