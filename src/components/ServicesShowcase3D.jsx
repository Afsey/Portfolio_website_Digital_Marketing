import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';

gsap.registerPlugin(ScrollTrigger);

// Custom 3D Curved Card Vertex Shader: cylindrical bend, arc bow, and scroll-velocity flex
const CARD_VERTEX_SHADER = `
  varying vec2 vUv;
  uniform float uOffset;
  uniform float uVelocity;
  uniform float uHover;
  uniform float uTime;

  void main() {
    vUv = uv;
    vec3 pos = position;

    float nx = uv.x * 2.0 - 1.0;
    float ny = uv.y * 2.0 - 1.0;

    // Gentle cylindrical wrap in 3D space (stronger on flanking cards)
    float cylDepth = (nx * nx) * (0.16 + abs(uOffset) * 0.14);
    pos.z -= cylDepth;

    // Vertical parabolic bow along horizontal edges as card sweeps along arc
    float arcBow = (nx * nx - 0.35) * uOffset * 0.12;
    pos.y -= arcBow;

    // Velocity-driven 3D elastic ribbon wave & tilt
    float wave = sin(nx * 2.2 + uTime * 2.5) * 0.08 * uVelocity;
    pos.z += wave + nx * uVelocity * 0.28;
    pos.y += nx * uVelocity * 0.14;

    // Subtle hover breathing toward viewer
    pos.z += uHover * (0.12 - (nx * nx + ny * ny) * 0.04);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

// Custom 3D Card Fragment Shader: crisp anti-aliased rounded corners + glossy sheen
const CARD_FRAGMENT_SHADER = `
  varying vec2 vUv;
  uniform sampler2D uTexture;
  uniform float uOpacity;
  uniform float uHover;
  uniform float uOffset;

  float roundedBoxSDF(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }

  void main() {
    // Aspect-aware SDF for perfectly circular 22px-style corners
    vec2 aspect = vec2(1.66, 1.0);
    vec2 p = (vUv - 0.5) * aspect;
    vec2 halfSize = vec2(0.495, 0.495) * aspect;
    float radius = 0.052;
    float dist = roundedBoxSDF(p, halfSize, radius);
    float cornerAlpha = 1.0 - smoothstep(-0.004, 0.004, dist);

    if (cornerAlpha < 0.01) discard;

    vec4 texColor = texture2D(uTexture, vUv);

    // Specular light sheen sweeping across 3D curved surface
    float sheenCoord = (vUv.x * 0.8 + vUv.y * 0.45) - 0.55 - uOffset * 0.25;
    float sheen = exp(-sheenCoord * sheenCoord * 18.0) * (0.06 + uHover * 0.08);
    texColor.rgb += vec3(sheen);

    // Slight subtle dim on far-flanking cards so center stays focal
    float focusDim = 1.0 - min(0.22, abs(uOffset) * 0.12);
    texColor.rgb *= focusDim;

    gl_FragColor = vec4(texColor.rgb, texColor.a * cornerAlpha * uOpacity);
  }
`;

// Playful hand-drawn SVG doodles orbiting between cards along the curve
const ArcDoodle = ({ variant }) => {
  switch (variant % 5) {
    case 0:
      return (
        <svg viewBox="0 0 96 64" fill="none" stroke="#f97316" strokeWidth="3.5" strokeLinecap="round" aria-hidden="true">
          <path d="M6 34 C 20 8, 36 52, 46 28 C 54 10, 34 8, 38 30 C 42 50, 70 46, 90 18" />
        </svg>
      );
    case 1:
      return (
        <svg viewBox="0 0 64 64" fill="none" stroke="#8b5cf6" strokeWidth="3.5" strokeLinecap="round" aria-hidden="true">
          <line x1="32" y1="6" x2="32" y2="58" />
          <line x1="6" y1="32" x2="58" y2="32" />
          <line x1="13" y1="13" x2="51" y2="51" />
          <line x1="51" y1="13" x2="13" y2="51" />
        </svg>
      );
    case 2:
      return (
        <svg viewBox="0 0 92 54" fill="none" stroke="#0ea5e9" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 42 L 24 14 L 44 40 L 64 12 L 86 34" />
        </svg>
      );
    case 3:
      return (
        <svg viewBox="0 0 64 64" fill="none" stroke="#eab308" strokeWidth="3.5" strokeLinecap="round" aria-hidden="true">
          <path d="M32 6 Q 35 28 58 32 Q 35 36 32 58 Q 29 36 6 32 Q 29 28 32 6 Z" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 88 58" fill="none" stroke="#10b981" strokeWidth="3.5" strokeLinecap="round" aria-hidden="true">
          <path d="M8 38 C 18 10, 40 12, 36 34 C 32 52, 54 52, 60 28 C 66 8, 82 18, 82 32" />
        </svg>
      );
  }
};

function drawRoundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function wrapTextLines(ctx, text, maxWidth) {
  const words = text.split(' ');
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

// Helper: draw Google "G" watermark vector illustration on 2D canvas
function drawGoogleLogoWatermark(ctx, cx, cy, outerR, opacity = 0.20) {
  const innerR = outerR * 0.58;
  const segments = [
    { color: `rgba(234, 67, 53, ${opacity})`, start: 0.72, end: 2.65 },  // Red
    { color: `rgba(251, 188, 5, ${opacity})`, start: 2.65, end: 3.63 },  // Yellow
    { color: `rgba(52, 168, 83, ${opacity})`, start: 3.63, end: 5.5 },   // Green
    { color: `rgba(66, 133, 244, ${opacity})`, start: 5.5, end: 6.3 },   // Blue
  ];
  ctx.save();
  ctx.translate(cx, cy);
  for (const seg of segments) {
    ctx.beginPath();
    ctx.arc(0, 0, outerR, -seg.end, -seg.start, false);
    ctx.arc(0, 0, innerR, -seg.start, -seg.end, true);
    ctx.closePath();
    ctx.fillStyle = seg.color;
    ctx.fill();
  }
  const barH = (outerR - innerR) * 0.95;
  ctx.fillStyle = `rgba(66, 133, 244, ${opacity})`;
  drawRoundRectPath(ctx, 0, -barH * 0.45, outerR * 0.99, barH, barH * 0.25);
  ctx.fill();
  ctx.strokeStyle = `rgba(255, 255, 255, ${opacity * 0.85})`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, outerR + 14, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// Helper: draw Meta infinity loop watermark vector illustration on 2D canvas
function drawMetaLogoWatermark(ctx, cx, cy, scaleR, opacity = 0.22) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  const steps = 120;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const x = scaleR * Math.sin(t) * (1 + 0.1 * Math.cos(t));
    const y = scaleR * 0.56 * Math.sin(2 * t);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  const grad = ctx.createLinearGradient(-scaleR, 0, scaleR, 0);
  grad.addColorStop(0, `rgba(0, 129, 251, ${opacity})`);
  grad.addColorStop(0.5, `rgba(96, 165, 250, ${opacity * 1.15})`);
  grad.addColorStop(1, `rgba(56, 189, 248, ${opacity})`);
  ctx.strokeStyle = grad;
  ctx.lineWidth = scaleR * 0.23;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.strokeStyle = `rgba(255, 255, 255, ${opacity * 0.85})`;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

// Helper: draw WordPress "W" emblem watermark
function drawWordPressWatermark(ctx, cx, cy, r, opacity = 0.22) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = `rgba(255, 255, 255, ${opacity * 1.1})`;
  ctx.lineWidth = r * 0.11;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(186, 230, 253, ${opacity * 0.7})`;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = `rgba(255, 255, 255, ${opacity * 1.15})`;
  ctx.font = `700 ${Math.round(r * 1.15)}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('W', 0, r * 0.06);
  ctx.restore();
}

// Helper: draw Claude / Anthropic sunburst emblem watermark
function drawClaudeWatermark(ctx, cx, cy, r, opacity = 0.24) {
  ctx.save();
  ctx.translate(cx, cy);
  const rays = 12;
  ctx.strokeStyle = `rgba(251, 146, 60, ${opacity * 1.3})`;
  ctx.lineCap = 'round';
  for (let i = 0; i < rays; i++) {
    const angle = (i / rays) * Math.PI * 2;
    const inner = r * (i % 2 === 0 ? 0.16 : 0.24);
    const outer = r * (i % 2 === 0 ? 1.0 : 0.78);
    ctx.lineWidth = i % 2 === 0 ? r * 0.14 : r * 0.1;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
    ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
    ctx.stroke();
  }
  ctx.restore();
}

// Helper: draw Instagram camera & LinkedIn "in" emblems
function drawSocialMediaWatermarks(ctx, W, H, opacity = 0.22) {
  // Instagram camera square
  ctx.save();
  ctx.translate(W * 0.80, H * 0.50);
  const s = 230;
  drawRoundRectPath(ctx, -s / 2, -s / 2, s, s, 58);
  ctx.strokeStyle = `rgba(255, 255, 255, ${opacity * 1.15})`;
  ctx.lineWidth = 14;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 56, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(64, -64, 14, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(255, 255, 255, ${opacity * 1.15})`;
  ctx.fill();
  ctx.restore();

  // LinkedIn "in" square badge
  ctx.save();
  ctx.translate(W * 0.64, H * 0.23);
  const ls = 104;
  drawRoundRectPath(ctx, -ls / 2, -ls / 2, ls, ls, 22);
  ctx.fillStyle = `rgba(255, 255, 255, ${opacity * 0.8})`;
  ctx.fill();
  ctx.strokeStyle = `rgba(255, 255, 255, ${opacity * 1.15})`;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = `rgba(255, 255, 255, ${opacity * 1.5})`;
  ctx.font = '800 58px "Outfit", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('in', 0, 4);
  ctx.restore();
}

// Helper: draw Meta Pixel "</>" tracking node emblem
function drawPixelTagWatermark(ctx, cx, cy, r, opacity = 0.20) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = `rgba(147, 197, 253, ${opacity * 1.2})`;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = `rgba(255, 255, 255, ${opacity * 1.3})`;
  ctx.font = `800 ${Math.round(r * 0.72)}px monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('</>', 0, 2);
  ctx.restore();
}

// Helper: draw Google Ads 3-shape triangle emblem
function drawGoogleAdsWatermark(ctx, cx, cy, size, opacity = 0.24) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineCap = 'round';
  ctx.lineWidth = size * 0.28;
  // Yellow angled bar (left leg)
  ctx.strokeStyle = `rgba(251, 188, 5, ${opacity})`;
  ctx.beginPath();
  ctx.moveTo(-size * 0.56, size * 0.55);
  ctx.lineTo(0, -size * 0.58);
  ctx.stroke();
  // Blue angled bar (right leg)
  ctx.strokeStyle = `rgba(66, 133, 244, ${opacity * 1.1})`;
  ctx.beginPath();
  ctx.moveTo(0, -size * 0.58);
  ctx.lineTo(size * 0.56, size * 0.55);
  ctx.stroke();
  // Green dot (bottom left)
  ctx.fillStyle = `rgba(52, 168, 83, ${opacity * 1.1})`;
  ctx.beginPath();
  ctx.arc(-size * 0.56, size * 0.55, size * 0.16, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Helper: draw Gemini 4-point sparkle star
function drawGeminiWatermark(ctx, cx, cy, r, opacity = 0.25) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(r * 0.12, -r * 0.12, r, 0);
  ctx.quadraticCurveTo(r * 0.12, r * 0.12, 0, r);
  ctx.quadraticCurveTo(-r * 0.12, r * 0.12, -r, 0);
  ctx.quadraticCurveTo(-r * 0.12, -r * 0.12, 0, -r);
  ctx.closePath();
  const grad = ctx.createLinearGradient(-r, -r, r, r);
  grad.addColorStop(0, `rgba(96, 165, 250, ${opacity * 1.25})`);
  grad.addColorStop(0.5, `rgba(192, 132, 252, ${opacity * 1.25})`);
  grad.addColorStop(1, `rgba(255, 255, 255, ${opacity * 1.2})`);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
}

// Helper: draw Yahoo "Y!" emblem
function drawYahooWatermark(ctx, cx, cy, r, opacity = 0.22) {
  ctx.save();
  ctx.translate(cx, cy);
  drawRoundRectPath(ctx, -r, -r * 0.68, r * 2, r * 1.36, r * 0.35);
  ctx.fillStyle = `rgba(168, 85, 247, ${opacity * 0.9})`;
  ctx.fill();
  ctx.strokeStyle = `rgba(255, 255, 255, ${opacity * 1.1})`;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = `rgba(255, 255, 255, ${opacity * 1.35})`;
  ctx.font = `900 ${Math.round(r * 0.92)}px "Outfit", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Y!', 0, 4);
  ctx.restore();
}

// Helper: draw Poster Creation (Figma mark + Pen Nib / Poster frame)
function drawPosterDesignWatermark(ctx, W, H, opacity = 0.22) {
  // Figma 5-shape cluster
  ctx.save();
  ctx.translate(W * 0.80, H * 0.50);
  const r = 46;
  const shapes = [
    { x: -r, y: -r * 2, c: `rgba(242, 78, 30, ${opacity * 1.1})`, circle: false },
    { x: 0, y: -r * 2, c: `rgba(255, 114, 98, ${opacity * 1.1})`, circle: false },
    { x: -r, y: -r, c: `rgba(162, 89, 255, ${opacity * 1.1})`, circle: false },
    { x: 0, y: -r, c: `rgba(26, 188, 254, ${opacity * 1.1})`, circle: true },
    { x: -r, y: 0, c: `rgba(10, 207, 131, ${opacity * 1.1})`, circle: false },
  ];
  shapes.forEach((s) => {
    ctx.fillStyle = s.c;
    ctx.strokeStyle = `rgba(255, 255, 255, ${opacity})`;
    ctx.lineWidth = 3;
    if (s.circle) {
      ctx.beginPath();
      ctx.arc(s.x + r * 0.5, s.y + r * 0.5, r * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      drawRoundRectPath(ctx, s.x, s.y, r, r, r * 0.45);
      ctx.fill();
      ctx.stroke();
    }
  });
  ctx.restore();

  // Layered poster frame badge
  ctx.save();
  ctx.translate(W * 0.65, H * 0.24);
  ctx.rotate(-0.14);
  drawRoundRectPath(ctx, -46, -62, 92, 124, 14);
  ctx.strokeStyle = `rgba(255, 255, 255, ${opacity * 1.1})`;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, -14, 22, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// Helper: draw Tri-Fold Brochure & Company Profile spread illustration
function drawBrochureWatermark(ctx, W, H, opacity = 0.22) {
  ctx.save();
  ctx.translate(W * 0.78, H * 0.48);
  const panels = [
    { x: -165, y: -110, skew: -0.08 },
    { x: -55, y: -118, skew: 0.06 },
    { x: 55, y: -110, skew: -0.08 },
  ];
  panels.forEach((p, idx) => {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.transform(1, p.skew, 0, 1, 0, 0);
    drawRoundRectPath(ctx, 0, 0, 102, 228, 12);
    ctx.fillStyle = `rgba(255, 255, 255, ${opacity * (0.45 + idx * 0.15)})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(255, 255, 255, ${opacity * 1.15})`;
    ctx.lineWidth = 3;
    ctx.stroke();
    // Placeholder layout lines inside brochure panel
    ctx.fillStyle = `rgba(255, 255, 255, ${opacity * 0.9})`;
    ctx.fillRect(16, 26, 70, 38);
    ctx.fillRect(16, 82, 58, 8);
    ctx.fillRect(16, 100, 68, 8);
    ctx.fillRect(16, 118, 46, 8);
    ctx.restore();
  });
  ctx.restore();
}

// Helper: draw OpenAI / ChatGPT 6-petal knot + TikTok musical note
function drawChatGPTTikTokWatermarks(ctx, W, H, opacity = 0.22) {
  // ChatGPT hexagonal swirl knot
  ctx.save();
  ctx.translate(W * 0.80, H * 0.50);
  ctx.strokeStyle = `rgba(255, 255, 255, ${opacity * 1.15})`;
  ctx.lineWidth = 10;
  ctx.lineJoin = 'round';
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 3);
    drawRoundRectPath(ctx, -38, -112, 76, 118, 38);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // TikTok dual-tone musical note
  ctx.save();
  ctx.translate(W * 0.64, H * 0.24);
  const drawNote = (ox, oy, color) => {
    ctx.save();
    ctx.translate(ox, oy);
    ctx.strokeStyle = color;
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(-14, 28, 22, 0.2, Math.PI * 1.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(8, 28);
    ctx.lineTo(8, -42);
    ctx.quadraticCurveTo(18, -16, 44, -14);
    ctx.stroke();
    ctx.restore();
  };
  drawNote(-4, -3, `rgba(34, 211, 238, ${opacity * 1.25})`);
  drawNote(4, 3, `rgba(244, 63, 94, ${opacity * 1.25})`);
  drawNote(0, 0, `rgba(255, 255, 255, ${opacity * 1.15})`);
  ctx.restore();
}

// Helper: draw Brand Strategy Compass & Venn Growth Rings
function drawBrandStrategyWatermark(ctx, W, H, opacity = 0.22) {
  ctx.save();
  ctx.translate(W * 0.80, H * 0.50);
  ctx.strokeStyle = `rgba(255, 255, 255, ${opacity * 1.1})`;
  ctx.lineWidth = 4;
  // Concentric strategic Venn rings
  [[-42, 0], [42, 0], [0, -48]].forEach(([vx, vy]) => {
    ctx.beginPath();
    ctx.arc(vx, vy, 86, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${opacity * 0.25})`;
    ctx.fill();
    ctx.stroke();
  });
  // Rising North-East strategy arrow
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-48, 48);
  ctx.lineTo(54, -54);
  ctx.lineTo(22, -54);
  ctx.moveTo(54, -54);
  ctx.lineTo(54, -22);
  ctx.stroke();
  ctx.restore();
}

// Dispatch the exact matching brand/platform logo illustrations per service
function drawServiceBrandLogos(ctx, serviceId, W, H) {
  switch (serviceId) {
    case 'website-dev':
      drawWordPressWatermark(ctx, W * 0.80, H * 0.50, 146, 0.22);
      drawClaudeWatermark(ctx, W * 0.64, H * 0.24, 64, 0.25);
      break;
    case 'social-media':
      drawSocialMediaWatermarks(ctx, W, H, 0.22);
      break;
    case 'meta-ads':
      drawMetaLogoWatermark(ctx, W * 0.80, H * 0.50, 178, 0.22);
      drawPixelTagWatermark(ctx, W * 0.64, H * 0.23, 56, 0.22);
      break;
    case 'google-ads':
      drawGoogleAdsWatermark(ctx, W * 0.80, H * 0.51, 180, 0.24);
      drawGoogleLogoWatermark(ctx, W * 0.64, H * 0.23, 54, 0.22);
      break;
    case 'search-opt':
      drawGoogleLogoWatermark(ctx, W * 0.82, H * 0.52, 132, 0.22);
      drawGeminiWatermark(ctx, W * 0.66, H * 0.24, 62, 0.26);
      drawYahooWatermark(ctx, W * 0.67, H * 0.62, 52, 0.22);
      break;
    case 'poster-design':
      drawPosterDesignWatermark(ctx, W, H, 0.22);
      break;
    case 'brochure-profile':
      drawBrochureWatermark(ctx, W, H, 0.22);
      break;
    case 'chatgpt-tiktok-ads':
      drawChatGPTTikTokWatermarks(ctx, W, H, 0.22);
      break;
    case 'brand-consultation':
    default:
      drawBrandStrategyWatermark(ctx, W, H, 0.22);
      break;
  }
}

// Render bespoke high-DPI studio artwork for each service onto a Three.js CanvasTexture
function renderServiceCanvas(canvas, service) {
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  const [c1, c2, c3] = service.palette || ['#2563eb', '#1d4ed8', '#0f172a'];
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, c1);
  bg.addColorStop(0.55, c2);
  bg.addColorStop(1, c3);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Atmospheric radial light bloom
  const glow = ctx.createRadialGradient(W * 0.82, H * 0.22, 20, W * 0.82, H * 0.22, W * 0.58);
  glow.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
  glow.addColorStop(0.5, 'rgba(255, 255, 255, 0.06)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Subtle architectural grid lines in background
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
  ctx.lineWidth = 1.5;
  for (let x = 80; x < W; x += 108) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 80; y < H; y += 108) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();

  // Service-specific platform & tool logo watermarks on right side of card
  drawServiceBrandLogos(ctx, service.id, W, H);

  // Top-left service index
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.font = '800 40px "Outfit", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(service.num, 72, 78);

  // Top-right frosted stat pill
  ctx.font = '700 28px "Inter", system-ui, sans-serif';
  const pillText = service.highlightStat;
  const pillWidth = ctx.measureText(pillText).width + 64;
  const pillX = W - 72 - pillWidth;
  const pillY = 46;
  ctx.save();
  drawRoundRectPath(ctx, pillX, pillY, pillWidth, 64, 32);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1.75;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.fillText(pillText, pillX + pillWidth / 2, pillY + 33);
  ctx.restore();

  // Decorative badge square above headline
  ctx.save();
  drawRoundRectPath(ctx, 72, 162, 90, 90, 22);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.lineWidth = 1.75;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 36px "Outfit", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(service.num, 117, 208);
  ctx.restore();

  // Center main service headline (larger, bolder multi-line wrap)
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(15, 23, 42, 0.32)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 8;

  const titleFontSize = service.title.length > 34 ? 56 : 68;
  ctx.font = `800 ${titleFontSize}px "Outfit", system-ui, sans-serif`;
  const lines = wrapTextLines(ctx, service.title, W - 180).slice(0, 3);
  let textY = lines.length >= 3 ? 330 : 352;
  const lineHeight = titleFontSize * 1.15;
  for (const line of lines) {
    ctx.fillText(line, 72, textY);
    textY += lineHeight;
  }
  ctx.restore();

  // Subtitle / value prop (larger)
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
  ctx.font = '500 31px "Inter", system-ui, sans-serif';
  ctx.fillText(service.highlightLabel, 72, textY + 14);
  ctx.restore();

  // Bottom feature chips (larger)
  ctx.save();
  ctx.font = '600 24px "Inter", system-ui, sans-serif';
  let chipX = 72;
  const chipY = H - 116;
  for (const feat of service.features) {
    const cw = ctx.measureText(feat).width + 48;
    if (chipX + cw > W - 72) break;
    drawRoundRectPath(ctx, chipX, chipY, cw, 54, 27);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.textBaseline = 'middle';
    ctx.fillText(feat, chipX + 24, chipY + 28);
    chipX += cw + 16;
  }
  ctx.restore();

  // Subtle inner rim highlight aligned with fragment shader SDF corners
  ctx.save();
  drawRoundRectPath(ctx, 3, 3, W - 6, H - 6, 42);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();
}

// Three.js 3D Meta Infinity Loop sculptural mesh builder
function createMeta3DLogo(opacity = 0.22) {
  const group = new THREE.Group();
  const points = [];
  const segments = 96;
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    const x = 1.55 * Math.sin(t) * (1 + 0.1 * Math.cos(t));
    const y = 0.86 * Math.sin(2 * t);
    const z = 0.32 * Math.cos(t);
    points.push(new THREE.Vector3(x, y, z));
  }
  const curve = new THREE.CatmullRomCurve3(points, true);
  const tubeGeo = new THREE.TubeGeometry(curve, 120, 0.18, 12, true);
  const fillMat = new THREE.MeshBasicMaterial({
    color: 0x0081fb,
    transparent: true,
    opacity,
  });
  const wireMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    wireframe: true,
    transparent: true,
    opacity: opacity * 0.65,
  });
  group.add(new THREE.Mesh(tubeGeo, fillMat));
  group.add(new THREE.Mesh(tubeGeo, wireMat));
  return group;
}

// Three.js 3D Google "G" 4-color extruded sculptural mesh builder
function createGoogle3DLogo(opacity = 0.22) {
  const group = new THREE.Group();
  const outerR = 1.26;
  const innerR = 0.74;
  const extrudeSettings = {
    depth: 0.18,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.035,
    bevelSegments: 2,
    curveSegments: 28,
  };

  const slices = [
    { color: 0xea4335, start: 0.72, end: 2.65 },  // Red
    { color: 0xfbbc05, start: 2.65, end: 3.63 },  // Yellow
    { color: 0x34a853, start: 3.63, end: 5.5 },   // Green
    { color: 0x4285f4, start: 5.5, end: 6.3 },    // Blue
  ];

  slices.forEach(({ color, start, end }) => {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, outerR, start, end, false);
    shape.lineTo(Math.cos(end) * innerR, Math.sin(end) * innerR);
    shape.absarc(0, 0, innerR, end, start, true);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
    geo.translate(0, 0, -0.09);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
    });
    group.add(new THREE.Mesh(geo, mat));
  });

  // Google "G" horizontal blue crossbar
  const barShape = new THREE.Shape();
  const bw = outerR * 0.98;
  const bh = (outerR - innerR) * 0.92;
  barShape.moveTo(0, -bh * 0.45);
  barShape.lineTo(bw, -bh * 0.45);
  barShape.lineTo(bw, bh * 0.55);
  barShape.lineTo(0, bh * 0.55);
  barShape.closePath();

  const barGeo = new THREE.ExtrudeGeometry(barShape, extrudeSettings);
  barGeo.translate(0, 0, -0.09);
  const barMat = new THREE.MeshBasicMaterial({
    color: 0x4285f4,
    transparent: true,
    opacity,
  });
  group.add(new THREE.Mesh(barGeo, barMat));
  return group;
}

export default function ServicesShowcase3D({ services, lenisRef, onNavigateSection }) {
  const sectionRef = useRef(null);
  const stageRef = useRef(null);
  const canvasWrapRef = useRef(null);
  const triggerRef = useRef(null);
  const metaRefs = useRef([]);
  const doodleRefs = useRef([]);
  const cssFallbackRefs = useRef([]);
  const progressFillRef = useRef(null);
  const currentNumRef = useRef(null);

  const [activeIndex, setActiveIndex] = useState(0);
  const [webglReady, setWebglReady] = useState(() =>
    typeof window !== 'undefined'
      ? !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : true
  );
  const navigateRef = useRef(onNavigateSection);

  useEffect(() => {
    navigateRef.current = onNavigateSection;
  }, [onNavigateSection]);

  const jumpToSlide = useCallback(
    (targetIdx) => {
      const clamped = Math.max(0, Math.min(services.length - 1, targetIdx));
      const st = triggerRef.current;
      if (st) {
        const targetY = st.start + (clamped / (services.length - 1)) * (st.end - st.start);
        if (lenisRef.current) {
          lenisRef.current.scrollTo(targetY, { duration: 1.05 });
        } else {
          window.scrollTo({ top: targetY, behavior: 'smooth' });
        }
      } else {
        setActiveIndex(clamped);
      }
    },
    [lenisRef, services.length]
  );

  useEffect(() => {
    const section = sectionRef.current;
    const stage = stageRef.current;
    const canvasHost = canvasWrapRef.current;
    if (!section || !stage || !canvasHost) return;

    const totalCards = services.length;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let currentProgress = 0;
    let smoothedVelocity = 0;
    let targetVelocity = 0;
    let pointerNX = 0;
    let pointerNY = 0;
    let hoveredCardIdx = -1;
    let dragStartX = null;
    let dragStartY = 0;
    let dragStartScrollY = 0;
    let isHorizontalDrag = false;

    // Three.js resources tracked for clean disposal
    let renderer = null;
    let scene = null;
    let camera = null;
    let bgLogoNodes = [];
    let particleMesh = null;
    let cardMeshes = [];
    let cardTextures = [];
    let cardCanvases = [];
    let hoverStates = services.map(() => 0);
    let rafId = null;

    const CARD_W = 5.0;
    const CARD_H = 3.0;
    const FOV = 38;
    const FOV_RAD = (FOV * Math.PI) / 180;

    const tempVec = new THREE.Vector3();
    const raycaster = new THREE.Raycaster();
    const pointerVec = new THREE.Vector2();

    // Try initializing WebGL Three.js scene (falls back to CSS 3D if unavailable)
    let useWebGL = !reducedMotion;
    if (useWebGL) {
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
          powerPreference: 'high-performance',
        });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.domElement.className = 'services-3d-canvas';
        canvasHost.innerHTML = '';
        canvasHost.appendChild(renderer.domElement);

        scene = new THREE.Scene();
        camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);

        // Background animated 3D Meta & Google brand logos floating in depth space
        const logoSpecs = [
          { type: 'meta', pos: [-5.4, 1.55, -5.6], scale: 1.08, speed: 0.45, opacity: 0.22 },
          { type: 'google', pos: [5.3, 1.4, -5.4], scale: 1.05, speed: -0.4, opacity: 0.24 },
          { type: 'google', pos: [-5.7, -1.35, -7.2], scale: 0.85, speed: 0.35, opacity: 0.18 },
          { type: 'meta', pos: [6.0, -1.5, -7.4], scale: 0.95, speed: -0.35, opacity: 0.18 },
          { type: 'meta', pos: [-0.2, 2.35, -8.4], scale: 0.78, speed: 0.28, opacity: 0.15 },
          { type: 'google', pos: [0.4, -2.1, -8.6], scale: 0.78, speed: -0.3, opacity: 0.16 },
        ];

        bgLogoNodes = logoSpecs.map((spec) => {
          const meshGroup =
            spec.type === 'meta'
              ? createMeta3DLogo(spec.opacity)
              : createGoogle3DLogo(spec.opacity);
          meshGroup.position.set(...spec.pos);
          meshGroup.scale.setScalar(spec.scale);
          scene.add(meshGroup);
          return {
            group: meshGroup,
            basePos: spec.pos,
            speed: spec.speed,
          };
        });

        // Subtle floating Google-tinted 3D ambient particles
        const particleCount = 65;
        const pPositions = new Float32Array(particleCount * 3);
        const pColors = new Float32Array(particleCount * 3);
        const brandHex = [0x4285f4, 0xea4335, 0xfbbc05, 0x34a853, 0x0081fb];
        const tmpColor = new THREE.Color();
        for (let i = 0; i < particleCount; i++) {
          pPositions[i * 3] = (Math.random() - 0.5) * 28;
          pPositions[i * 3 + 1] = (Math.random() - 0.5) * 11;
          pPositions[i * 3 + 2] = -2.5 - Math.random() * 7;
          tmpColor.setHex(brandHex[i % brandHex.length]);
          pColors[i * 3] = tmpColor.r;
          pColors[i * 3 + 1] = tmpColor.g;
          pColors[i * 3 + 2] = tmpColor.b;
        }
        const pGeo = new THREE.BufferGeometry();
        pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
        pGeo.setAttribute('color', new THREE.BufferAttribute(pColors, 3));
        const pMat = new THREE.PointsMaterial({
          vertexColors: true,
          size: 0.085,
          transparent: true,
          opacity: 0.28,
        });
        particleMesh = new THREE.Points(pGeo, pMat);
        scene.add(particleMesh);

        // Create subdivided 3D curved plane meshes for each service card (higher res 1440x864)
        const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        const planeGeo = new THREE.PlaneGeometry(CARD_W, CARD_H, 40, 24);

        cardMeshes = services.map((service, idx) => {
          const canvas = document.createElement('canvas');
          canvas.width = 1440;
          canvas.height = 864;
          renderServiceCanvas(canvas, service, idx);
          cardCanvases.push(canvas);

          const tex = new THREE.CanvasTexture(canvas);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = maxAniso;
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.needsUpdate = true;
          cardTextures.push(tex);

          const mat = new THREE.ShaderMaterial({
            vertexShader: CARD_VERTEX_SHADER,
            fragmentShader: CARD_FRAGMENT_SHADER,
            transparent: true,
            depthWrite: true,
            uniforms: {
              uTexture: { value: tex },
              uOffset: { value: idx },
              uVelocity: { value: 0 },
              uHover: { value: 0 },
              uTime: { value: 0 },
              uOpacity: { value: 1 },
            },
          });

          const mesh = new THREE.Mesh(planeGeo, mat);
          mesh.userData = { index: idx };
          scene.add(mesh);
          return mesh;
        });

      } catch (err) {
        console.warn('WebGL unavailable, falling back to CSS 3D arc:', err);
        useWebGL = false;
        queueMicrotask(() => setWebglReady(false));
      }
    }

    // Re-render card canvas textures once custom Google Fonts finish loading
    let fontsCancelled = false;
    if (useWebGL && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (fontsCancelled) return;
        cardCanvases.forEach((canvas, idx) => {
          renderServiceCanvas(canvas, services[idx], idx);
          if (cardTextures[idx]) cardTextures[idx].needsUpdate = true;
        });
      });
    }

    const updateViewportSize = () => {
      const rect = stage.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      if (renderer && camera) {
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        const targetFraction = w < 640 ? 0.90 : w < 1024 ? 0.78 : 0.60;
        const distForWidth = CARD_W / (targetFraction * 2 * Math.tan(FOV_RAD / 2) * camera.aspect);
        const distForHeight = CARD_H / (0.68 * 2 * Math.tan(FOV_RAD / 2));
        camera.position.z = Math.max(distForWidth, distForHeight, 5.75);
        camera.updateProjectionMatrix();
      }
    };

    updateViewportSize();

    // Position 3D meshes / fallback CSS cards, projected metadata, doodles, and counter
    const updateScene = (elapsedTime) => {
      const rect = stage.getBoundingClientRect();
      const stageW = Math.max(1, rect.width);
      const stageH = Math.max(1, rect.height);
      const activeFloat = currentProgress * (totalCards - 1);
      const isCompact = stageW < 640;

      // Decay velocity smoothly toward 0 when wheel stops
      targetVelocity *= 0.9;
      smoothedVelocity += (targetVelocity - smoothedVelocity) * 0.14;

      if (useWebGL && renderer && scene && camera) {
        // Subtle camera response to pointer
        camera.position.x += (pointerNX * 0.28 - camera.position.x) * 0.08;
        camera.position.y += (pointerNY * 0.16 - camera.position.y) * 0.08;
        camera.lookAt(0, 0, 0);

        bgLogoNodes.forEach(({ group, basePos, speed }, i) => {
          group.rotation.y = Math.sin(elapsedTime * 0.45 + i) * 0.45 + currentProgress * 2.4 * speed + smoothedVelocity * 0.3;
          group.rotation.x = Math.cos(elapsedTime * 0.35 + i) * 0.18 + pointerNY * 0.16;
          group.rotation.z = Math.sin(elapsedTime * 0.25 + i) * 0.14;
          group.position.y = basePos[1] + Math.sin(elapsedTime * 0.75 + i * 1.4) * 0.28;
          group.position.x = basePos[0] + pointerNX * 0.22;
        });
        if (particleMesh) {
          particleMesh.rotation.y = currentProgress * 0.45 + elapsedTime * 0.02;
        }

        const spacing = isCompact ? 6.15 : 6.45;
        const arcDrop = isCompact ? 0.35 : 0.62;

        cardMeshes.forEach((mesh, idx) => {
          const offset = idx - activeFloat;
          const absOff = Math.abs(offset);

          const x = offset * spacing;
          const y = -Math.pow(offset, 2) * arcDrop + 0.34;
          const z = -Math.pow(absOff, 1.45) * 1.95;

          const rotY = -offset * 0.34 + (idx === hoveredCardIdx ? pointerNX * 0.06 : 0);
          const rotZ = -offset * 0.095;
          const rotX = smoothedVelocity * 0.05 + (idx === hoveredCardIdx ? -pointerNY * 0.06 : 0);

          const scale = Math.max(0.84, 1 - absOff * 0.085);
          const opacity = Math.max(0, 1 - Math.max(0, absOff - 1.35) * 0.9);

          mesh.position.set(x, y, z);
          mesh.rotation.set(rotX, rotY, rotZ);
          mesh.scale.setScalar(scale);
          mesh.renderOrder = 20 - Math.round(absOff * 2);

          hoverStates[idx] += ((hoveredCardIdx === idx ? 1 : 0) - hoverStates[idx]) * 0.14;

          const uniforms = mesh.material.uniforms;
          uniforms.uOffset.value = offset;
          uniforms.uVelocity.value = smoothedVelocity;
          uniforms.uHover.value = hoverStates[idx];
          uniforms.uTime.value = elapsedTime;
          uniforms.uOpacity.value = opacity;

          // Project bottom edge and exact foreshortened pixel width of the 3D card
          const metaEl = metaRefs.current[idx];
          if (metaEl) {
            tempVec.set(x, y - (CARD_H * scale) * 0.57, z);
            tempVec.project(camera);
            const screenX = tempVec.x * (stageW * 0.5);
            const screenY = -tempVec.y * (stageH * 0.5);
            const depth = Math.max(1.5, camera.position.z - z);
            const frustumW = 2 * depth * Math.tan(FOV_RAD / 2) * camera.aspect;
            const projectedW = ((CARD_W * scale * Math.max(0.7, Math.cos(rotY))) / frustumW) * stageW;
            const metaWidth = Math.max(220, Math.round(projectedW - 14));
            const metaOpacity = Math.max(0, 1 - Math.max(0, absOff - 0.5) * 1.45);

            metaEl.style.width = `${metaWidth}px`;
            metaEl.style.transform = `translate3d(calc(-50% + ${screenX}px), ${screenY}px, 0)`;
            metaEl.style.opacity = String(metaOpacity);
            metaEl.style.pointerEvents = absOff < 0.55 ? 'auto' : 'none';
          }
        });

        // Project 3D coordinates for playful doodles between adjacent cards
        doodleRefs.current.forEach((doodleEl, idx) => {
          if (!doodleEl) return;
          const offset = idx + 0.5 - activeFloat;
          const absOff = Math.abs(offset);
          const x = offset * spacing;
          const y = -Math.pow(offset, 2) * arcDrop + 0.35;
          const z = -Math.pow(absOff, 1.45) * 1.85 + 0.25;
          tempVec.set(x, y, z).project(camera);
          const screenX = tempVec.x * (stageW * 0.5);
          const screenY = -tempVec.y * (stageH * 0.5);
          const rot = offset * 42 + Math.sin(elapsedTime * 1.5 + idx) * 6;
          const dScale = Math.max(0.55, 1 - absOff * 0.28);
          const dOpacity = Math.max(0, 1 - Math.max(0, absOff - 0.95) * 1.15);

          doodleEl.style.transform = `translate3d(calc(-50% + ${screenX}px), calc(-50% + ${screenY}px), 0) rotate(${rot}deg) scale(${dScale})`;
          doodleEl.style.opacity = String(dOpacity);
        });

        renderer.render(scene, camera);
      } else {
        // CSS 3D perspective fallback (for prefers-reduced-motion or no-WebGL browsers)
        const spacing = isCompact ? stageW * 0.86 : Math.min(stageW * 0.54, 700);
        const arcDrop = isCompact ? 26 : 54;
        cssFallbackRefs.current.forEach((el, idx) => {
          if (!el) return;
          const offset = idx - activeFloat;
          const absOff = Math.abs(offset);
          const x = offset * spacing;
          const y = Math.pow(offset, 2) * arcDrop;
          const rotY = -offset * 18;
          const rotZ = offset * 6;
          const z = -Math.pow(absOff, 1.3) * 160;
          const scale = Math.max(0.84, 1 - absOff * 0.08);
          const opacity = Math.max(0, 1 - Math.max(0, absOff - 1.35) * 0.9);
          el.style.transform = `translate3d(${x}px, ${y}px, ${z}px) rotateY(${rotY}deg) rotateZ(${rotZ}deg) scale(${scale})`;
          el.style.opacity = String(opacity);
          el.style.zIndex = String(20 - Math.round(absOff * 2));
        });
      }

      if (progressFillRef.current) {
        progressFillRef.current.style.width = `${Math.max(6, currentProgress * 100)}%`;
      }
      const roundedIdx = Math.round(activeFloat);
      if (currentNumRef.current) {
        currentNumRef.current.textContent = String(roundedIdx + 1).padStart(2, '0');
      }
      setActiveIndex((prev) => (prev === roundedIdx ? prev : roundedIdx));
    };

    const startTime = performance.now();
    const renderLoop = (now) => {
      updateScene((now - startTime) * 0.001);
      if (useWebGL) {
        rafId = requestAnimationFrame(renderLoop);
      }
    };

    if (useWebGL) {
      rafId = requestAnimationFrame(renderLoop);
    } else {
      updateScene(0);
    }

    // GSAP ScrollTrigger pinning + scroll progress & velocity scrub
    let ctx = null;
    if (!reducedMotion) {
      ctx = gsap.context(() => {
        triggerRef.current = ScrollTrigger.create({
          trigger: section,
          start: 'top top',
          end: () => `+=${(totalCards - 1) * 420}`,
          pin: true,
          scrub: 0.55,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onUpdate: (self) => {
            currentProgress = self.progress;
            const rawVel = self.getVelocity() / 2200;
            targetVelocity = Math.max(-1.2, Math.min(1.2, rawVel));
            if (!useWebGL) updateScene(0);
          },
          onRefresh: (self) => {
            currentProgress = self.progress;
            updateViewportSize();
            if (!useWebGL) updateScene(0);
          },
        });
      }, sectionRef);
    }

    // Pointer hover / raycast + drag-to-scroll over the 3D stage
    const handlePointerMove = (e) => {
      const rect = stage.getBoundingClientRect();
      pointerNX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointerNY = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);

      if (useWebGL && camera && cardMeshes.length) {
        pointerVec.set(pointerNX, pointerNY);
        raycaster.setFromCamera(pointerVec, camera);
        const hits = raycaster.intersectObjects(cardMeshes, false);
        const hitIdx = hits.length > 0 ? hits[0].object.userData.index : -1;
        hoveredCardIdx = hitIdx;
        stage.style.cursor = hitIdx >= 0 ? 'pointer' : 'grab';
      }

      if (dragStartX !== null && triggerRef.current) {
        const dx = dragStartX - e.clientX;
        const dy = Math.abs(e.clientY - dragStartY);
        if (!isHorizontalDrag) {
          const threshold = e.pointerType === 'touch' ? 12 : 6;
          if (Math.abs(dx) > threshold && (e.pointerType !== 'touch' || Math.abs(dx) > dy * 1.4)) {
            isHorizontalDrag = true;
          }
        }
        if (isHorizontalDrag) {
          const targetY = Math.max(
            triggerRef.current.start,
            Math.min(triggerRef.current.end, dragStartScrollY + dx * 2.2)
          );
          if (lenisRef.current) {
            lenisRef.current.scrollTo(targetY, { immediate: true });
          } else {
            window.scrollTo({ top: targetY });
          }
        }
      }
    };

    const handlePointerDown = (e) => {
      if (e.target.closest('button, a')) return;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragStartScrollY = lenisRef.current ? lenisRef.current.scroll : window.scrollY;
      isHorizontalDrag = false;
    };

    const handlePointerUp = (e) => {
      if (dragStartX !== null) {
        const moved = Math.abs(dragStartX - e.clientX);
        const wasDragging = isHorizontalDrag;
        dragStartX = null;
        isHorizontalDrag = false;
        // Treat stationary click on a 3D card mesh as select/action
        if (!wasDragging && moved < 8 && hoveredCardIdx >= 0) {
          const rounded = Math.round(currentProgress * (totalCards - 1));
          if (hoveredCardIdx === rounded) {
            navigateRef.current('contact');
          } else {
            jumpToSlide(hoveredCardIdx);
          }
        }
      }
    };

    const handlePointerLeave = () => {
      hoveredCardIdx = -1;
      dragStartX = null;
      isHorizontalDrag = false;
      pointerNX = 0;
      pointerNY = 0;
    };

    stage.addEventListener('pointermove', handlePointerMove, { passive: true });
    stage.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerLeave);
    stage.addEventListener('pointerleave', handlePointerLeave);
    window.addEventListener('resize', updateViewportSize);

    return () => {
      fontsCancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      stage.removeEventListener('pointermove', handlePointerMove);
      stage.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerLeave);
      stage.removeEventListener('pointerleave', handlePointerLeave);
      window.removeEventListener('resize', updateViewportSize);

      triggerRef.current = null;
      if (ctx) ctx.revert();

      cardTextures.forEach((t) => t.dispose());
      cardMeshes.forEach((m) => m.material.dispose());
      if (cardMeshes[0]?.geometry) cardMeshes[0].geometry.dispose();
      bgLogoNodes.forEach(({ group }) => {
        const disposedGeos = new Set();
        group.traverse((child) => {
          if (child.isMesh) {
            if (child.geometry && !disposedGeos.has(child.geometry)) {
              child.geometry.dispose();
              disposedGeos.add(child.geometry);
            }
            if (child.material) child.material.dispose();
          }
        });
      });
      if (particleMesh) {
        particleMesh.geometry.dispose();
        particleMesh.material.dispose();
      }
      if (renderer) {
        renderer.dispose();
        if (renderer.domElement.parentNode === canvasHost) {
          canvasHost.removeChild(renderer.domElement);
        }
      }
    };
  }, [services, lenisRef, jumpToSlide]);

  return (
    <section
      id="services"
      ref={sectionRef}
      className="services-arc-section"
      aria-label="Featured Services"
    >
      <div className="container services-arc-topbar">
        <div>
          <h2 className="services-arc-heading">Featured Services</h2>
        </div>
        <a
          href="#projects"
          className="services-arc-sublink"
          onClick={(e) => {
            e.preventDefault();
            onNavigateSection('projects');
          }}
        >
          Explore Featured Works <ArrowUpRight size={15} />
        </a>
      </div>

      <div ref={stageRef} className="services-arc-stage">
        {/* Three.js WebGL 3D Canvas Host */}
        <div ref={canvasWrapRef} className="services-3d-canvas-host" aria-hidden="true" />

        {/* Playful Floating Doodles along the 3D Arc */}
        {webglReady &&
          services.slice(0, -1).map((service, idx) => (
            <div
              key={`doodle-${service.id}`}
              ref={(el) => {
                doodleRefs.current[idx] = el;
              }}
              className="arc-doodle-3d"
              aria-hidden="true"
            >
              <ArcDoodle variant={idx} />
            </div>
          ))}

        {/* Projected Crisp HTML Titles + Tags directly below each 3D Card */}
        {webglReady && (
          <div className="services-3d-meta-layer">
            {services.map((service, idx) => (
              <div
                key={`meta-${service.id}`}
                ref={(el) => {
                  metaRefs.current[idx] = el;
                }}
                className={`arc-card-meta-3d ${activeIndex === idx ? 'is-active' : ''}`}
              >
                <div className="arc-card-meta-text">
                  <h3 className="arc-card-title">{service.title}</h3>
                  <div className="arc-card-tags">{service.tagline}</div>
                </div>
                <button
                  type="button"
                  className="arc-card-go"
                  onClick={() => onNavigateSection('contact')}
                  aria-label={`Inquire about ${service.title}`}
                >
                  <ArrowUpRight size={18} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Fallback CSS 3D Perspective Cards when WebGL/Reduced Motion applies */}
        {!webglReady &&
          services.map((service, idx) => {
            const Icon = service.icon;
            return (
              <article
                key={`fallback-${service.id}`}
                ref={(el) => {
                  cssFallbackRefs.current[idx] = el;
                }}
                className={`arc-card ${activeIndex === idx ? 'is-active' : ''}`}
              >
                <div
                  className="arc-card-visual"
                  style={{ background: service.gradient }}
                  onClick={() =>
                    activeIndex === idx ? onNavigateSection('contact') : jumpToSlide(idx)
                  }
                >
                  <div className="arc-visual-top">
                    <span className="arc-visual-num">{service.num}</span>
                    <span className="arc-visual-pill">{service.highlightStat}</span>
                  </div>
                  <div className="arc-visual-center">
                    <div className="arc-visual-icon">
                      <Icon size={28} />
                    </div>
                    <div className="arc-visual-headline">{service.title}</div>
                    <div className="arc-visual-label">{service.highlightLabel}</div>
                  </div>
                  <div className="arc-visual-chips">
                    {service.features.map((feat) => (
                      <span key={feat} className="arc-visual-chip">
                        {feat}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="arc-card-meta">
                  <div>
                    <h3 className="arc-card-title">{service.title}</h3>
                    <div className="arc-card-tags">{service.tagline}</div>
                  </div>
                  <button
                    type="button"
                    className="arc-card-go"
                    onClick={() => onNavigateSection('contact')}
                    aria-label={`Inquire about ${service.title}`}
                  >
                    <ArrowUpRight size={18} />
                  </button>
                </div>
              </article>
            );
          })}
      </div>

      <div className="container services-arc-footer">
        <div className="arc-counter">
          <span ref={currentNumRef} className="arc-counter-num">
            01
          </span>
          <span className="arc-counter-track">
            <span ref={progressFillRef} className="arc-counter-fill" />
          </span>
          <span className="arc-counter-total">{String(services.length).padStart(2, '0')}</span>
        </div>

        <div className="arc-scroll-hint">
          Scroll or drag in 3D space <span aria-hidden="true">↓</span>
        </div>

        <div className="arc-nav-controls">
          <button
            type="button"
            className="arc-nav-btn"
            onClick={() => jumpToSlide(activeIndex - 1)}
            disabled={activeIndex === 0}
            aria-label="Previous service"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="arc-nav-btn"
            onClick={() => jumpToSlide(activeIndex + 1)}
            disabled={activeIndex === services.length - 1}
            aria-label="Next service"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </section>
  );
}
