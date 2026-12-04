import { rectBounds } from './geometry.js';
import { firePlumeIntensityAt, PLUME_BLOCK_THRESHOLD } from './evac-model.js';

const MOBILITY_COLORS = {
  independent: '#9fc7d8',
  older: '#d7a33a',
  child: '#e98f69',
  walker: '#c75522',
  wheelchair: '#79a9f0',
};

function setupCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(320, rect.width || 740);
  const height = Math.max(280, rect.height || 500);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height };
}

function routeKey(result) {
  return `${result.occupantId}:${result.routeInfo?.selected?.exit || 'none'}`;
}

export function renderFloorplan(canvas, plan, occupants, evaluation, selectedOccupantId) {
  const { ctx, width, height } = setupCanvas(canvas);
  const margin = 34;
  const maxX = Math.max(...plan.rooms.map(room => room.x + room.w / 2), ...plan.exits.map(exit => exit.x), ...plan.routes.flatMap(route => route.path.map(point => point[0]))) + 3;
  const maxY = Math.max(...plan.rooms.map(room => room.y + room.d / 2), ...plan.exits.map(exit => exit.y), ...plan.routes.flatMap(route => route.path.map(point => point[1]))) + 3;
  const scale = Math.min((width - margin * 2) / maxX, (height - margin * 2) / maxY);
  const ox = (width - maxX * scale) / 2;
  const oy = (height - maxY * scale) / 2;
  const map = point => ({ x: ox + point.x * scale, y: oy + point.y * scale });

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#14241f';
  ctx.fillRect(0, 0, width, height);

  if (evaluation?.plume) {
    const cellFt = 1.5;
    const cellPx = Math.max(2, cellFt * scale);
    for (let x = cellFt / 2; x <= maxX; x += cellFt) {
      for (let y = cellFt / 2; y <= maxY; y += cellFt) {
        const intensity = firePlumeIntensityAt(evaluation.plume, { x, y });
        if (intensity < 0.055) continue;
        const p = map({ x, y });
        const alpha = Math.min(0.34, 0.045 + intensity * 0.3);
        ctx.fillStyle = intensity >= PLUME_BLOCK_THRESHOLD ? `rgba(156,47,36,${alpha})` : `rgba(173,66,23,${alpha})`;
        ctx.fillRect(p.x - cellPx / 2, p.y - cellPx / 2, cellPx + 0.6, cellPx + 0.6);
      }
    }
  }

  ctx.strokeStyle = 'rgba(246,241,230,0.075)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= maxX; x += 5) {
    const a = map({ x, y: 0 });
    const b = map({ x, y: maxY });
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  for (let y = 0; y <= maxY; y += 5) {
    const a = map({ x: 0, y });
    const b = map({ x: maxX, y });
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }

  const drawRoutePath = route => {
    ctx.beginPath();
    route.path.forEach((point, index) => {
      const p = map({ x: point[0], y: point[1] });
      if (index === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
  };

  const blockedRouteKeys = new Set((evaluation?.plume?.routes || [])
    .filter(route => route.blocked)
    .map(route => `${route.room}:${route.exit}`));
  if (blockedRouteKeys.size) {
    ctx.strokeStyle = 'rgba(156,47,36,0.62)';
    ctx.lineWidth = 1.7;
    ctx.setLineDash([4, 4]);
    for (const route of plan.routes) {
      if (blockedRouteKeys.has(`${route.room}:${route.exit}`)) drawRoutePath(route);
    }
    ctx.setLineDash([]);
  }

  const seenRoutes = new Map();
  for (const result of evaluation?.occupants || []) {
    const selected = result.routeInfo?.selected;
    if (!selected) continue;
    seenRoutes.set(routeKey(result), { result, selected });
  }
  for (const { result, selected } of seenRoutes.values()) {
    ctx.strokeStyle = Number.isFinite(result.totalS) ? 'rgba(117,178,205,0.78)' : 'rgba(199,85,34,0.82)';
    ctx.lineWidth = result.occupantId === selectedOccupantId ? 4 : 2.1;
    ctx.setLineDash(result.occupantId === selectedOccupantId ? [] : [7, 5]);
    drawRoutePath(selected);
    ctx.setLineDash([]);
  }

  for (const room of plan.rooms) {
    const b = rectBounds(room);
    const tl = map({ x: b.left, y: b.top });
    const w = room.w * scale;
    const d = room.d * scale;
    const isFire = evaluation?.scenario?.fireOrigin === room.id;
    const roomHazard = evaluation?.plume?.rooms.find(item => item.id === room.id);
    ctx.fillStyle = isFire
      ? 'rgba(156,47,36,0.54)'
      : roomHazard && roomHazard.status !== 'lower exposure'
        ? `rgba(173,66,23,${0.12 + roomHazard.exposure * 0.24})`
        : 'rgba(232,223,207,0.12)';
    ctx.strokeStyle = isFire ? '#e98f69' : 'rgba(246,241,230,0.45)';
    ctx.lineWidth = isFire ? 2 : 1.2;
    ctx.beginPath();
    ctx.roundRect(tl.x, tl.y, w, d, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f6f1e6';
    ctx.font = '700 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(room.label, tl.x + w / 2, tl.y + d / 2);
    if (roomHazard) {
      ctx.fillStyle = isFire ? '#ffd6bd' : 'rgba(246,241,230,0.74)';
      ctx.font = '700 8px system-ui, sans-serif';
      ctx.fillText(`${Math.round(roomHazard.safetyScore)}/100`, tl.x + w / 2, Math.min(tl.y + d - 6, tl.y + d / 2 + 11));
    }
  }

  const scenarioExits = evaluation?.scenario?.exits || {};
  for (const exit of plan.exits) {
    const state = { ...exit, ...(scenarioExits[exit.id] || {}) };
    const p = map(exit);
    const color = state.blocked ? '#e05a3a' : '#75b2cd';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillRect(p.x - 1.5, p.y - 10, 3, 20);
    ctx.font = '700 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(state.blocked ? 'blocked' : `${state.widthIn} in`, p.x, p.y - 16);
  }

  for (const occupant of occupants) {
    const room = plan.rooms.find(item => item.id === occupant.room);
    if (!room) continue;
    const index = occupants.filter(item => item.room === occupant.room).findIndex(item => item.id === occupant.id);
    const p = map({ x: room.x - room.w / 4 + index * 2.4, y: room.y - room.d / 4 });
    ctx.fillStyle = MOBILITY_COLORS[occupant.mobility] || '#f6f1e6';
    ctx.strokeStyle = occupant.id === selectedOccupantId ? '#f6f1e6' : 'rgba(20,36,31,0.8)';
    ctx.lineWidth = occupant.id === selectedOccupantId ? 2.5 : 1.2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#14241f';
    ctx.font = '800 8px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(index + 1), p.x, p.y);
  }

  ctx.fillStyle = 'rgba(246,241,230,0.72)';
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Synthetic floor plan, dimensions in feet', 16, height - 16);
}
