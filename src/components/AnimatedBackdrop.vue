<template>
  <canvas v-if="GL_FS[props.kind]" ref="glCanvas" class="animated-backdrop" :class="{ contained }" aria-hidden="true" />
  <canvas ref="canvas" class="animated-backdrop" :class="{ contained }" aria-hidden="true" />
</template>

<script setup lang="ts">
// Moving backdrop for themes with `animated` (themes.ts). A canvas at
// z-index -1 inside its stacking context: above that context's own (opaque)
// background, under every surface — so it shows exactly as much as the
// surfaces' translucent bgs let through (ui.ts applyTheme makes them so).
// Full-window by default; `contained` fills the nearest positioned ancestor
// (Settings is a fixed overlay with its own copy).
// Cheap on purpose: capped frame rate, stopped while the window is hidden,
// one settled frame under prefers-reduced-motion.
import { onBeforeUnmount, onMounted, ref } from "vue";
import type { AnimatedKind } from "@/themes";

const props = defineProps<{ kind: AnimatedKind; color: string; floor: string; contained?: boolean }>();

const canvas = ref<HTMLCanvasElement | null>(null);
const glCanvas = ref<HTMLCanvasElement | null>(null);
let ctx: CanvasRenderingContext2D | null = null;
let w = 0;
let h = 0;
let raf = 0;
let last = 0;

// ---- kinds -----------------------------------------------------------------
// Each kind: init(w, h) builds its particles, step() draws one frame.
interface Kind { fps: number; init(): void; step(c: CanvasRenderingContext2D): void }

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function withAlpha(hex: string, a: number): string {
  const n = parseInt(hex.replace("#", ""), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Falling katakana columns; the trail is a translucent floor-colored fill.
function matrixKind(): Kind {
  const GLYPHS = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789Z:.=*+-<>";
  const SIZE = 14;
  const GAP = 3; // one column every GAP glyph widths — sparse rain, less noise
  let drops: number[] = [];
  return {
    fps: 10,
    init() {
      const rows = h / SIZE;
      drops = Array.from({ length: Math.ceil(w / (SIZE * GAP)) }, (_, i) => drops[i] ?? -Math.random() * rows);
    },
    step(c) {
      c.fillStyle = withAlpha(props.floor, 0.12);
      c.fillRect(0, 0, w, h);
      c.fillStyle = props.color;
      c.font = `${SIZE}px ui-monospace, Menlo, monospace`;
      for (let i = 0; i < drops.length; i++) {
        if (drops[i] >= 0) c.fillText(GLYPHS[(Math.random() * GLYPHS.length) | 0], i * SIZE * GAP, drops[i] * SIZE);
        if (drops[i] > h / SIZE && Math.random() > 0.99) drops[i] = -Math.random() * 20;
        drops[i]++;
      }
    },
  };
}

// Twinkling stars drifting slowly left, three depth layers.
function starsKind(): Kind {
  let stars: { x: number; y: number; z: number; t: number }[] = [];
  // Now and then a tiny ship crosses: a dart hull + fading engine trail.
  let ship: { x: number; y: number; vx: number; vy: number; s: number } | null = null;
  let nextShip = rand(300, 900); // frames (30 fps): first one within 10–30 s
  function launch() {
    const ltr = Math.random() < 0.5;
    const s = rand(0.7, 1.3); // size = depth: smaller is farther and slower
    const v = 1.6 * s;
    ship = { x: ltr ? -40 : w + 40, y: rand(h * 0.1, h * 0.8), vx: ltr ? v : -v, vy: rand(-0.3, 0.3) * s, s };
  }
  function drawShip(c: CanvasRenderingContext2D) {
    if (!ship) {
      if (--nextShip <= 0) { launch(); nextShip = rand(600, 1500); } // then every 20–50 s
      return;
    }
    const { x, y, vx, vy, s } = ship;
    const ang = Math.atan2(vy, vx);
    // trail
    const len = 60 * s;
    const g = c.createLinearGradient(x, y, x - Math.cos(ang) * len, y - Math.sin(ang) * len);
    g.addColorStop(0, withAlpha(props.color.startsWith("#") ? props.color : "#C9B8FF", 0.5));
    g.addColorStop(1, withAlpha(props.color.startsWith("#") ? props.color : "#C9B8FF", 0));
    c.strokeStyle = g;
    c.lineWidth = 1.5 * s;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x - Math.cos(ang) * len, y - Math.sin(ang) * len);
    c.stroke();
    // hull
    c.save();
    c.translate(x, y);
    c.rotate(ang);
    c.scale(s, s);
    c.globalAlpha = 0.75;
    c.fillStyle = "#E8E4F5";
    c.beginPath();
    c.moveTo(9, 0);
    c.lineTo(-6, -4.5);
    c.lineTo(-3.5, 0);
    c.lineTo(-6, 4.5);
    c.closePath();
    c.fill();
    c.restore();
    c.globalAlpha = 1;
    ship.x += vx;
    ship.y += vy;
    if (ship.x < -80 || ship.x > w + 80) ship = null;
  }
  return {
    fps: 30,
    init() {
      stars = Array.from({ length: Math.round((w * h) / 5000) }, () => ({
        x: rand(0, w), y: rand(0, h), z: rand(0.2, 1), t: rand(0, Math.PI * 2),
      }));
    },
    step(c) {
      c.clearRect(0, 0, w, h);
      c.fillStyle = props.color;
      for (const s of stars) {
        s.x -= s.z * 0.25;
        if (s.x < 0) { s.x = w; s.y = rand(0, h); }
        s.t += 0.05 * s.z;
        c.globalAlpha = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(s.t))) * s.z;
        c.beginPath();
        c.arc(s.x, s.y, s.z * 1.4, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;
      drawShip(c);
    },
  };
}

// Bubbles rising with a sideways wobble.
function bubblesKind(): Kind {
  let bubbles: { x: number; y: number; r: number; v: number; p: number }[] = [];
  const spawn = (y = h + 20) => ({ x: rand(0, w), y, r: rand(2, 9), v: rand(0.3, 1.1), p: rand(0, Math.PI * 2) });
  return {
    fps: 30,
    init() {
      bubbles = Array.from({ length: Math.round(w / 18) }, () => spawn(rand(0, h)));
    },
    step(c) {
      c.clearRect(0, 0, w, h);
      c.strokeStyle = props.color;
      c.lineWidth = 1;
      bubbles.forEach((b, i) => {
        b.y -= b.v;
        b.p += 0.03;
        if (b.y < -20) bubbles[i] = spawn();
        c.globalAlpha = 0.25 + b.r / 18;
        c.beginPath();
        c.arc(b.x + Math.sin(b.p) * 6, b.y, b.r, 0, Math.PI * 2);
        c.stroke();
      });
      c.globalAlpha = 1;
    },
  };
}

// Stonks: emoji drifting up and to the right. To the moon.
function rocketsKind(): Kind {
  const EMOJI = ["🚀", "💎", "📈", "🐕", "💸", "🌕"];
  let items: { x: number; y: number; v: number; s: number; e: string }[] = [];
  const spawn = (y = h + 30) => ({ x: rand(-40, w), y, v: rand(0.4, 1.4), s: rand(14, 30), e: EMOJI[(Math.random() * EMOJI.length) | 0] });
  return {
    fps: 30,
    init() {
      items = Array.from({ length: Math.round(w / 60) }, () => spawn(rand(0, h)));
    },
    step(c) {
      c.clearRect(0, 0, w, h);
      c.globalAlpha = 0.35;
      items.forEach((it, i) => {
        it.y -= it.v;
        it.x += it.v * 0.5;
        if (it.y < -40 || it.x > w + 40) items[i] = spawn();
        c.font = `${it.s}px system-ui`;
        c.fillText(it.e, it.x, it.y);
      });
      c.globalAlpha = 1;
    },
  };
}

// Fire: embers rising from a flickering glow along the bottom edge.
function embersKind(): Kind {
  let embers: { x: number; y: number; r: number; v: number; p: number; life: number }[] = [];
  const spawn = (y = h + 5) => ({ x: rand(0, w), y, r: Math.random() < 0.08 ? rand(5, 10) : rand(0.8, 2.6), v: rand(0.4, 1.2), p: rand(0, Math.PI * 2), life: rand(0.4, 1) });
  return {
    fps: 30,
    init() {
      embers = Array.from({ length: Math.round(w / 24) }, () => spawn(rand(0, h)));
    },
    step(c) {
      c.clearRect(0, 0, w, h);
      // the flickering heat at the bottom is the WebGL layer (flameGL)
      c.fillStyle = props.color;
      c.shadowColor = props.color;
      c.shadowBlur = 8;
      embers.forEach((e, i) => {
        e.y -= e.v;
        e.p += 0.04;
        e.x += Math.sin(e.p) * 0.6 + 0.15;
        const k = e.y / h; // 1 at bottom, 0 at top: fade + shrink as it rises
        if (e.y < -10 || k < 1 - e.life) { embers[i] = spawn(); return; }
        const big = e.r > 4; // bokeh: out-of-focus blob
        c.shadowBlur = big ? 24 : 8;
        c.globalAlpha = Math.max(0, (k - (1 - e.life)) / e.life) * (big ? 0.18 : 0.6 + 0.4 * Math.random());
        c.beginPath();
        c.arc(e.x, e.y, e.r * (0.4 + 0.6 * k), 0, Math.PI * 2);
        c.fill();
      });
      c.shadowBlur = 0;
      c.globalAlpha = 1;
    },
  };
}

const KINDS: Record<AnimatedKind, () => Kind> = {
  matrix: matrixKind,
  stars: starsKind,
  bubbles: bubblesKind,
  rockets: rocketsKind,
  embers: embersKind,
};
const kind = KINDS[props.kind]();

// ---- WebGL flame glow (embers only) ------------------------------------------
// A fragment shader instead of a canvas gradient: fbm noise for moving flame
// tongues, plus per-pixel dither so the soft falloff shows no 8-bit bands.
const GL_HEAD = `
precision highp float;
uniform vec2 res; uniform float t; uniform vec3 col;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a*noise(p); p *= 2.03; a *= 0.5; } return v; }
`;
const FLAME_FS = GL_HEAD + `
void main(){
  vec2 uv = gl_FragCoord.xy / res;           // y = 0 at the bottom
  vec2 p = vec2(uv.x * res.x / res.y, uv.y) * 2.4;
  // domain warp: noise bends the noise, giving curling, licking shapes
  vec2 w = vec2(fbm(p + vec2(0.0, -t * 0.5)), fbm(p + vec2(5.2, 1.3) - vec2(0.0, t * 0.55)));
  float v = fbm(p + 1.9 * w - vec2(0.0, t * 0.8));
  // thin bright ribbons along the noise's mid-level contour = wispy flame filaments
  float ribbon = pow(1.0 - abs(v - 0.5) * 2.0, 7.0);
  float mask = (1.0 - smoothstep(0.0, 0.7, uv.y)) * mix(0.45, 1.0, uv.x);
  float f = clamp(ribbon * mask * 1.6, 0.0, 1.0);
  vec3 c = mix(col * vec3(0.7, 0.2, 0.08), col, smoothstep(0.0, 0.5, f));
  c = mix(c, vec3(1.0, 0.82, 0.4), smoothstep(0.6, 1.0, f));
  float a = f * 0.3 + (hash(gl_FragCoord.xy + fract(t)) - 0.5) / 255.0; // dither
  a = clamp(a, 0.0, 1.0);
  gl_FragColor = vec4(c * a, a);              // premultiplied
}`;

// Nebula: a slowly turning spiral galaxy behind the stars, in the theme color.
const NEBULA_FS = GL_HEAD + `
void main(){
  vec2 uv = gl_FragCoord.xy / res;
  vec2 p = (gl_FragCoord.xy - res * vec2(0.52, 0.3)) / res.y;  // center low, clear of the composer
  p *= mat2(1.0, 0.0, 0.35, 1.0) * 1.0;                         // tilt: elliptical disc
  float r = length(p) + 1e-4;
  float ang = atan(p.y, p.x);
  float rot = t * 0.18;
  // two log-spiral arms
  float arm = 0.5 + 0.5 * cos(2.0 * (ang - rot) - log(r) * 4.5);
  arm = pow(arm, 3.0);
  float gas = fbm(vec2(ang * 2.0 - rot * 2.0, log(r) * 3.0 - t * 0.2) * 1.5 + 4.0); // gas flows outward
  float disc = exp(-r * 3.2);
  float core = exp(-r * 22.0) * (0.85 + 0.15 * sin(t * 0.8)); // slow breathing
  float d = disc * (arm * (0.4 + 0.9 * gas)) + core * 1.2;
  vec3 c = mix(col * vec3(0.6, 0.45, 1.0), vec3(1.0, 0.92, 0.85), clamp(core * 1.5 + d * 0.3, 0.0, 1.0));
  float a = clamp(d, 0.0, 1.0) * 0.32 + (hash(gl_FragCoord.xy + fract(t)) - 0.5) / 255.0; // dither
  a = clamp(a, 0.0, 1.0);
  gl_FragColor = vec4(c * a, a);
}`;

const GL_FS: Partial<Record<AnimatedKind, string>> = { embers: FLAME_FS, stars: NEBULA_FS };
// ponytail: GL layer renders at half resolution — it's soft anyway, 4x fewer fragments
const GL_SCALE = 0.5;

let gl: WebGLRenderingContext | null = null;
let glU: { res: WebGLUniformLocation | null; t: WebGLUniformLocation | null; col: WebGLUniformLocation | null } | null = null;

function initGL() {
  const c = glCanvas.value;
  const fs = GL_FS[props.kind];
  if (!c || !fs) return;
  gl = c.getContext("webgl", { premultipliedAlpha: true, alpha: true });
  if (!gl) return; // ponytail: no WebGL = sparks only, no glow
  const sh = (type: number, src: string) => { const s = gl!.createShader(type)!; gl!.shaderSource(s, src); gl!.compileShader(s); return s; };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, "attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }"));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn("flame shader:", gl.getProgramInfoLog(prog)); gl = null; return; }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  glU = { res: gl.getUniformLocation(prog, "res"), t: gl.getUniformLocation(prog, "t"), col: gl.getUniformLocation(prog, "col") };
  const n = parseInt(props.color.replace("#", ""), 16);
  gl.uniform3f(glU.col, ((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function resizeGL(dpr: number) {
  const c = glCanvas.value;
  if (!c || !gl || !glU) return;
  c.width = Math.floor(w * dpr * GL_SCALE);
  c.height = Math.floor(h * dpr * GL_SCALE);
  gl.viewport(0, 0, c.width, c.height);
  gl.uniform2f(glU.res, c.width, c.height);
}

function drawGL(t: number) {
  if (!gl || !glU) return;
  gl.uniform1f(glU.t, t / 1600);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// ---- loop ------------------------------------------------------------------
function resize() {
  const c = canvas.value;
  if (!c) return;
  const box = props.contained ? c.parentElement!.getBoundingClientRect() : { width: window.innerWidth, height: window.innerHeight };
  w = box.width;
  h = box.height;
  const dpr = window.devicePixelRatio || 1;
  c.width = Math.floor(w * dpr);
  c.height = Math.floor(h * dpr);
  ctx = c.getContext("2d");
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  kind.init();
  resizeGL(dpr);
}

function loop(t: number) {
  raf = requestAnimationFrame(loop);
  if (t - last < 1000 / kind.fps || !ctx) return;
  last = t;
  kind.step(ctx);
  drawGL(t);
}

function start() {
  if (raf || document.hidden) return;
  raf = requestAnimationFrame(loop);
}

function stop() {
  cancelAnimationFrame(raf);
  raf = 0;
}

function onVisibility() {
  if (document.hidden) stop();
  else start();
}

onMounted(() => {
  initGL();
  resize();
  window.addEventListener("resize", resize);
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    for (let i = 0; i < 80 && ctx; i++) kind.step(ctx); // one settled frame, no motion
    drawGL(0);
    return;
  }
  document.addEventListener("visibilitychange", onVisibility);
  start();
});

onBeforeUnmount(() => {
  stop();
  window.removeEventListener("resize", resize);
  document.removeEventListener("visibilitychange", onVisibility);
});
</script>

<style scoped>
.animated-backdrop {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  z-index: -1;
  pointer-events: none;
}
.animated-backdrop.contained {
  position: absolute;
  width: 100%;
  height: 100%;
}
</style>
