export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function rectBounds(rect) {
  return {
    left: rect.x - rect.w / 2,
    right: rect.x + rect.w / 2,
    top: rect.y - rect.d / 2,
    bottom: rect.y + rect.d / 2,
  };
}

export function pointInRect(point, rect) {
  const b = rectBounds(rect);
  return point.x >= b.left && point.x <= b.right && point.y >= b.top && point.y <= b.bottom;
}

export function distancePointToRect(point, rect) {
  const b = rectBounds(rect);
  const dx = Math.max(b.left - point.x, 0, point.x - b.right);
  const dy = Math.max(b.top - point.y, 0, point.y - b.bottom);
  return Math.hypot(dx, dy);
}

export function gapToHouse(house, item) {
  const centerGap = distancePointToRect(item, house);
  return Math.max(0, centerGap - (item.radius || 0));
}

export function angleDeg(from, to) {
  return (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
}

export function normalizeDeg(deg) {
  let out = deg % 360;
  if (out < 0) out += 360;
  return out;
}

export function angularDifferenceDeg(a, b) {
  const diff = Math.abs(normalizeDeg(a) - normalizeDeg(b));
  return Math.min(diff, 360 - diff);
}

export function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

export function feetToMeters(ft) {
  return ft * 0.3048;
}

export function metersToFeet(m) {
  return m / 0.3048;
}

export function sqFtToM2(sqft) {
  return sqft * 0.09290304;
}

export function polygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export function formatFt(value, digits = 0) {
  return `${round(value, digits)} ft`;
}

export function formatSeconds(value) {
  if (!Number.isFinite(value)) return 'no modeled route';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const min = Math.floor(abs / 60);
  const sec = Math.round(abs % 60);
  if (min === 0) return `${sign}${sec} s`;
  return `${sign}${min} min ${String(sec).padStart(2, '0')} s`;
}
