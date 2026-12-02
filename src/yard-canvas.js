import { HAZARD_TYPES } from './presets.js';
import { rectBounds } from './geometry.js';

const TYPE_COLORS = {
  dryGrass: '#d7a33a',
  shrub: '#5da36f',
  treeCanopy: '#77b883',
  woodpile: '#c97938',
  combustibleMulch: '#c75522',
  woodFence: '#bd8050',
  shed: '#ba5f43',
  leafLitter: '#e0b84d',
  deckFurniture: '#a97858',
  propaneGrill: '#9aa4a7',
};

function setupCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(320, rect.width || 760);
  const height = Math.max(280, rect.height || 520);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height };
}

function expandedRectPath(ctx, house, amount) {
  const b = rectBounds(house);
  ctx.beginPath();
  ctx.roundRect(b.left - amount, b.top - amount, house.w + amount * 2, house.d + amount * 2, Math.min(12, amount / 2));
}

export function createYardRenderer(canvas) {
  let view = null;
  let lastState = null;

  function computeView(state, width, height) {
    const margin = 30;
    const scale = Math.min((width - margin * 2) / state.lot.width, (height - margin * 2) / state.lot.depth);
    const ox = (width - state.lot.width * scale) / 2;
    const oy = (height - state.lot.depth * scale) / 2;
    return {
      scale,
      ox,
      oy,
      toScreen(point) {
        return { x: ox + point.x * scale, y: oy + point.y * scale };
      },
      toWorld(point) {
        return { x: (point.x - ox) / scale, y: (point.y - oy) / scale };
      },
    };
  }

  function drawHouse(ctx, v, house) {
    const b = rectBounds(house);
    const tl = v.toScreen({ x: b.left, y: b.top });
    const w = house.w * v.scale;
    const d = house.d * v.scale;
    ctx.fillStyle = '#e8dfcf';
    ctx.strokeStyle = '#f6f1e6';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(tl.x, tl.y, w, d, 4);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(20,36,31,0.35)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i += 1) {
      ctx.beginPath();
      ctx.moveTo(tl.x + (w / 4) * i, tl.y + 4);
      ctx.lineTo(tl.x + (w / 4) * i, tl.y + d - 4);
      ctx.stroke();
    }
    ctx.fillStyle = '#17241f';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('HOME', tl.x + w / 2, tl.y + d / 2);
  }

  function drawZones(ctx, v, house) {
    ctx.save();
    const zoneStyles = [
      { amount: 100, color: 'rgba(215,163,58,0.28)', label: 'Zone 2: 30 to 100 ft', inner: 30 },
      { amount: 30, color: 'rgba(215,163,58,0.58)', label: 'Zone 1: 5 to 30 ft', inner: 5 },
      { amount: 5, color: 'rgba(199,85,34,0.9)', label: 'Zone 0: 0 to 5 ft', inner: 0 },
    ];
    for (const zone of zoneStyles) {
      expandedRectPath(ctx, house, zone.amount);
      ctx.strokeStyle = zone.color;
      ctx.lineWidth = zone.amount === 5 ? 2.4 : 1.5;
      ctx.setLineDash(zone.amount === 100 ? [8, 6] : []);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const b = rectBounds(house);
    const p = v.toScreen({ x: b.left - 4, y: b.top - 5 });
    ctx.fillStyle = '#efb083';
    ctx.font = '700 10px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('0 to 5 ft', p.x, p.y);
    const p1 = v.toScreen({ x: b.left - 24, y: b.top - 30 });
    ctx.fillStyle = '#d7a33a';
    ctx.fillText('5 to 30 ft', p1.x, p1.y);
    ctx.restore();
  }

  function drawGrid(ctx, v, state) {
    ctx.strokeStyle = 'rgba(246,241,230,0.075)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= state.lot.width; x += 10) {
      const a = v.toScreen({ x, y: 0 });
      const b = v.toScreen({ x, y: state.lot.depth });
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    for (let y = 0; y <= state.lot.depth; y += 10) {
      const a = v.toScreen({ x: 0, y });
      const b = v.toScreen({ x: state.lot.width, y });
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    const tl = v.toScreen({ x: 0, y: 0 });
    ctx.strokeStyle = 'rgba(246,241,230,0.32)';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(tl.x, tl.y, state.lot.width * v.scale, state.lot.depth * v.scale);
  }

  function drawHazard(ctx, v, hazard, analysis, selectedId) {
    const type = HAZARD_TYPES[hazard.type];
    const p = v.toScreen(hazard);
    const r = Math.max(5, (hazard.radius ?? type.radius) * v.scale);
    const color = TYPE_COLORS[hazard.type] || '#d7a33a';
    const exposure = analysis?.exposure ?? 0;

    if (exposure > 0.3) {
      const glow = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, r * (2.2 + Math.min(2, exposure / 3)));
      glow.addColorStop(0, 'rgba(231,92,39,0.24)');
      glow.addColorStop(0.58, 'rgba(231,92,39,0.08)');
      glow.addColorStop(1, 'rgba(231,92,39,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * (2.2 + Math.min(2, exposure / 3)), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(((hazard.rotation || 0) * Math.PI) / 180);
    ctx.fillStyle = color;
    ctx.strokeStyle = hazard.treated ? '#a5d99f' : color;
    ctx.lineWidth = 1.5;
    if (type.shape === 'rect') {
      ctx.beginPath();
      ctx.roundRect(-r * 1.15, -r * 0.55, r * 2.3, r * 1.1, 3);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(20,36,31,0.45)';
      ctx.beginPath();
      ctx.moveTo(-r * 0.75, -r * 0.5);
      ctx.lineTo(-r * 0.75, r * 0.5);
      ctx.moveTo(0, -r * 0.5);
      ctx.lineTo(0, r * 0.5);
      ctx.moveTo(r * 0.75, -r * 0.5);
      ctx.lineTo(r * 0.75, r * 0.5);
      ctx.stroke();
    } else if (type.shape === 'tree') {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(20,36,31,0.32)';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.46, 0, Math.PI * 2);
      ctx.fill();
    } else if (type.shape === 'shrub') {
      for (const [dx, dy, rr] of [[-0.35, 0.1, 0.62], [0.28, -0.12, 0.7], [0.05, 0.3, 0.56]]) {
        ctx.beginPath();
        ctx.arc(dx * r, dy * r, rr * r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(-r, r * 0.45);
      for (let i = 0; i < 7; i += 1) {
        const x = -r + (i / 6) * r * 2;
        ctx.lineTo(x + r * 0.12, -r * (0.35 + (i % 2) * 0.22));
        ctx.lineTo(x + r * 0.24, r * 0.45);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    if (selectedId === hazard.id) {
      ctx.strokeStyle = '#f6f1e6';
      ctx.lineWidth = 2.3;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (analysis && analysis.gapFt < 5) {
      ctx.fillStyle = '#ffd6bd';
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Zone 0', p.x, p.y - r - 10);
    }
  }

  function drawWind(ctx, state, width) {
    const x = width - 72;
    const y = 36;
    const angle = (state.environment.windTowardDeg * Math.PI) / 180;
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = '#9fc7d8';
    ctx.fillStyle = '#9fc7d8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-Math.cos(angle) * 18, -Math.sin(angle) * 18);
    ctx.lineTo(Math.cos(angle) * 18, Math.sin(angle) * 18);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * 24, Math.sin(angle) * 24);
    ctx.lineTo(Math.cos(angle + 2.55) * 10, Math.sin(angle + 2.55) * 10);
    ctx.lineTo(Math.cos(angle - 2.55) * 10, Math.sin(angle - 2.55) * 10);
    ctx.closePath();
    ctx.fill();
    ctx.font = '700 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${state.environment.windSpeedMph} mph`, 0, 42);
    ctx.restore();
  }

  function render(state, evaluation, selectedId) {
    const { ctx, width, height } = setupCanvas(canvas);
    const v = computeView(state, width, height);
    view = v;
    lastState = state;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#14241f';
    ctx.fillRect(0, 0, width, height);
    drawGrid(ctx, v, state);
    drawZones(ctx, v, state.house);
    const analyses = new Map((evaluation?.hazards || []).map(item => [item.id, item]));
    for (const hazard of state.hazards) drawHazard(ctx, v, hazard, analyses.get(hazard.id), selectedId);
    drawHouse(ctx, v, state.house);
    drawWind(ctx, state, width);
    ctx.fillStyle = 'rgba(246,241,230,0.7)';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Synthetic parcel, dimensions in feet', 16, height - 16);
  }

  function hitTest(screenPoint, state = lastState) {
    if (!view || !state) return null;
    const world = view.toWorld(screenPoint);
    for (let i = state.hazards.length - 1; i >= 0; i -= 1) {
      const hazard = state.hazards[i];
      const type = HAZARD_TYPES[hazard.type];
      const radius = (hazard.radius ?? type.radius) + 2.5;
      if (Math.hypot(world.x - hazard.x, world.y - hazard.y) <= radius) return hazard;
    }
    return null;
  }

  return { render, hitTest, getView: () => view };
}

export function attachYardPointer(canvas, renderer, getState, callbacks) {
  let drag = null;
  canvas.addEventListener('pointerdown', event => {
    const rect = canvas.getBoundingClientRect();
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const hit = renderer.hitTest(point, getState());
    if (hit) {
      canvas.setPointerCapture(event.pointerId);
      drag = { id: hit.id, pointerId: event.pointerId, started: false };
      callbacks.onSelect?.(hit.id);
      event.preventDefault();
    }
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    const view = renderer.getView();
    if (!view) return;
    const world = view.toWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top });
    drag.started = true;
    callbacks.onMove?.(drag.id, world);
    event.preventDefault();
  });
  const finish = event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    callbacks.onDragEnd?.(drag.id, drag.started);
    drag = null;
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
}
