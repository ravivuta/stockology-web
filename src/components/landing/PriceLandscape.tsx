"use client";

import { useEffect, useRef } from "react";

const ROWS = 40;
const SAMPLES = 2400;
const SUN = 0.62;

const hash = (n: number) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};

/** Straight segments between random points, so a row reads as a price line and not a hill. */
const jag = (x: number, seed: number) => {
  const i = Math.floor(x);
  const a = hash(i + seed * 57.3);
  return a + (hash(i + 1 + seed * 57.3) - a) * (x - i) - 0.5;
};

function rowProfile(id: number): Float32Array {
  const out = new Float32Array(SAMPLES);
  for (let i = 0; i < SAMPLES; i++) {
    const u = i / SAMPLES;
    out[i] = jag(u * 24, id) * 1.1 + jag(u * 84 + 9, id + 400) * 0.6 + jag(u * 260 + 5, id + 900) * 0.24;
  }
  return out;
}

const stops = (g: CanvasGradient, list: [number, string][]) => {
  list.forEach(([at, color]) => g.addColorStop(at, color));
  return g;
};

/**
 * The hero scene: rows of price lines receding to a low sun and drifting toward the viewer.
 * Rows start flat and come alive on load, then drift slowly. Scrolling and the pointer only nudge them.
 */
export function PriceLandscape({ className, horizon = 0.36 }: { className?: string; horizon?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const profiles = new Map<number, Float32Array>();
    const hand = { x: 0.5, y: 0.7, power: 0, toX: 0.5, toY: 0.7, toPower: 0 };
    let w = 0;
    let h = 0;
    let frame = 0;
    let started = 0;
    let last = 0;
    let flow = 0;
    let speed = 0;
    let lastScroll = window.scrollY;
    let paint: Record<"line" | "glow" | "ground" | "sky" | "sun", CanvasGradient> | null = null;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const hy = h * horizon;
      paint = {
        line: stops(ctx.createLinearGradient(0, 0, w, 0), [
          [0, "#93C238"],
          [0.32, "#A5A744"],
          [SUN, "#FFD58A"],
          [0.84, "#B99A48"],
          [1, "#93C238"],
        ]),
        glow: stops(ctx.createLinearGradient(0, 0, w, 0), [
          [0, "#C6F24E"],
          [0.36, "#D2D05C"],
          [SUN, "#FFEBB8"],
          [0.86, "#D9B95C"],
          [1, "#C6F24E"],
        ]),
        ground: stops(ctx.createLinearGradient(0, hy, 0, h), [
          [0, "#46330F"],
          [0.14, "#261D0C"],
          [0.45, "#12120A"],
          [1, "#0A0B08"],
        ]),
        sky: stops(ctx.createLinearGradient(0, 0, 0, hy + h * 0.06), [
          [0, "rgba(10,11,8,0)"],
          [0.5, "rgba(54,38,12,.4)"],
          [1, "rgba(122,82,24,.75)"],
        ]),
        sun: stops(ctx.createRadialGradient(w * SUN, hy + 14, 0, w * SUN, hy + 14, Math.max(w * 0.34, 340)), [
          [0, "rgba(255,226,130,1)"],
          [0.09, "rgba(255,196,92,.86)"],
          [0.3, "rgba(214,150,62,.42)"],
          [0.62, "rgba(150,104,40,.14)"],
          [1, "rgba(120,80,30,0)"],
        ]),
      };
    };

    const draw = (now: number) => {
      if (!paint || !w || !h) return;
      const dt = Math.min(now - last, 50) / 1000;
      last = now;
      const age = still ? 99 : (now - started) / 1000;
      const scrolled = Math.abs(window.scrollY - lastScroll);
      lastScroll = window.scrollY;
      speed += (Math.min(scrolled * 0.006, 0.25) - speed) * 0.05;
      flow += dt * (0.12 + speed);
      hand.x += (hand.toX - hand.x) * 0.06;
      hand.y += (hand.toY - hand.y) * 0.06;
      hand.power += (hand.toPower - hand.power) * 0.05;

      const hy = h * horizon;
      const rise = 1 - Math.pow(1 - Math.min(age / 2.6, 1), 3);
      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = 0.3 + 0.7 * rise;
      ctx.fillStyle = paint.sky;
      ctx.fillRect(0, 0, w, hy + h * 0.1);
      ctx.save();
      ctx.translate(0, (1 - rise) * h * 0.14);
      ctx.fillStyle = paint.sun;
      ctx.fillRect(0, -h * 0.2, w, hy + h * 0.6);
      ctx.restore();

      const small = w < 700;
      const whole = Math.floor(flow);
      const part = flow - whole;

      for (let i = 0; i < ROWS; i++) {
        const z = (i + part) / ROWS;
        const id = i - whole;
        let profile = profiles.get(id);
        if (!profile) {
          profile = rowProfile(id);
          profiles.set(id, profile);
          profiles.delete(id + ROWS + 1);
        }

        const near = Math.pow(z, 1.7);
        const base = hy + 8 + (h - hy) * 1.14 * near;
        const wake = Math.min(Math.max((age - (1 - z) * 0.9) / 1.8, 0), 1);
        const alive = 1 - Math.pow(1 - wake, 4);
        const amp = (46 + 104 * near) * alive * (small ? 0.7 : 1);
        const spread = (1.05 - 0.6 * z) * (small ? 0.55 : 1);
        const lift = hand.power * Math.exp(-Math.pow((base / h - hand.y) * 6, 2));

        const line = new Path2D();
        // Walk the row's own points, not fixed screen columns, so its shape holds still as it moves.
        const reach = spread * 0.6 * SAMPLES;
        const first = Math.floor((SAMPLES / 2 - SUN * reach) / 4) * 4;
        for (let k = first, x = 0; x <= w; k += 4) {
          const u = SUN + (k - SAMPLES / 2) / reach;
          x = u * w;
          const side = Math.abs(u - SUN);
          const under = lift * Math.exp(-Math.pow((u - hand.x) * 4, 2));
          const height = profile[k] * (0.42 + side * 1.5) + Math.pow(side, 1.4) * (0.8 + 3.2 * near) + 0.06 * under;
          const y = base - height * amp;
          if (k > first) line.lineTo(x, y);
          else line.moveTo(x, y);
        }

        // Paint the ground under this row first, which hides the rows behind it.
        const ground = new Path2D(line);
        ground.lineTo(w + 40, h + 4);
        ground.lineTo(-40, h + 4);
        ground.closePath();
        ctx.globalAlpha = Math.min(z * 12, 1);
        ctx.fillStyle = paint.ground;
        ctx.fill(ground);

        ctx.globalAlpha = Math.min(z * 9, 1) * (0.3 + 0.34 * Math.sqrt(z)) * (0.35 + 0.65 * alive);
        ctx.lineWidth = 0.8 + near * 1.1;
        ctx.strokeStyle = paint.line;
        ctx.stroke(line);

        // Every fifth row carries a bright stretch that travels along it.
        if (((id % 5) + 5) % 5 === 0) {
          const from = still ? 0.2 : ((age * (0.035 + hash(id) * 0.04) + hash(id + 7)) % 1.5) - 0.45;
          ctx.save();
          ctx.beginPath();
          ctx.rect(from * w, 0, w * 0.46, h);
          ctx.clip();
          ctx.strokeStyle = paint.glow;
          ctx.globalAlpha = 0.16 * alive * Math.min(z * 6, 1);
          ctx.lineWidth = 5 + near * 7;
          ctx.stroke(line);
          ctx.globalAlpha = 0.9 * alive * Math.min(z * 6, 1);
          ctx.lineWidth = 1.2 + near * 1.8;
          ctx.stroke(line);
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
    };

    const loop = (now: number) => {
      draw(now);
      frame = requestAnimationFrame(loop);
    };

    const sizes = new ResizeObserver(() => {
      resize();
      draw(performance.now());
    });
    const views = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (!entry.isIntersecting || still) return;
      last = performance.now();
      if (!started) started = last;
      lastScroll = window.scrollY;
      frame = requestAnimationFrame(loop);
    });
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const box = canvas.getBoundingClientRect();
      hand.toX = (e.clientX - box.left) / box.width;
      hand.toY = (e.clientY - box.top) / box.height;
      hand.toPower = hand.toY > 0 && hand.toY < 1 ? 1 : 0;
    };

    started = still ? 1 : 0;
    sizes.observe(canvas);
    views.observe(canvas);
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      views.disconnect();
      window.removeEventListener("pointermove", onMove);
    };
  }, [horizon]);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
