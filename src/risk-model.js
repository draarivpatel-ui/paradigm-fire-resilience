import { HAZARD_TYPES } from './presets.js';
import { angularDifferenceDeg, angleDeg, clamp, degToRad, distance, gapToHouse, round } from './geometry.js';

export const DEFENSIBLE_ZONES = [
  { id: 'zone0', label: 'Zone 0', range: '0 to 5 ft', minFt: 0, maxFt: 5, weight: 1 },
  { id: 'zone1', label: 'Zone 1', range: '5 to 30 ft', minFt: 5, maxFt: 30, weight: 0.52 },
  { id: 'zone2', label: 'Zone 2', range: '30 to 100 ft', minFt: 30, maxFt: 100, weight: 0.2 },
];

export function cloneState(value) {
  return JSON.parse(JSON.stringify(value));
}

export function zoneForGap(gapFt) {
  if (gapFt < 5) return DEFENSIBLE_ZONES[0];
  if (gapFt < 30) return DEFENSIBLE_ZONES[1];
  if (gapFt < 100) return DEFENSIBLE_ZONES[2];
  return { id: 'outside', label: 'Outside Zone 2', range: '100 ft or more', minFt: 100, maxFt: Infinity, weight: 0.05 };
}

export function hazardCenterDistance(a, b) {
  return distance(a, b);
}

export function analyzeHazard(hazard, preset) {
  const type = HAZARD_TYPES[hazard.type];
  if (!type) throw new Error(`unknown hazard type: ${hazard.type}`);
  const house = preset.house;
  const env = preset.environment;
  const radius = hazard.radius ?? type.radius;
  const item = { ...hazard, radius };
  const gapFt = gapToHouse(house, item);
  const zone = zoneForGap(gapFt);
  const towardHomeDeg = angleDeg(hazard, house);
  const windAlignment = (Math.cos(degToRad(angularDifferenceDeg(towardHomeDeg, env.windTowardDeg))) + 1) / 2;
  const uphillAlignment = (Math.cos(degToRad(angularDifferenceDeg(towardHomeDeg, env.uphillDirectionDeg))) + 1) / 2;
  const windSpeedFactor = clamp(env.windSpeedMph / 28, 0.12, 1.25);
  const windTransportFactor = 0.7 + 0.68 * windAlignment * windSpeedFactor;
  const slopeFactor = 1 + clamp(env.slopePercent / 30, 0, 1) * (0.12 + 0.5 * uphillAlignment);
  const moisture = hazard.moisturePercent ?? env.fuelMoisturePercent;
  const moistureFactor = clamp(1.24 - moisture / 100, 0.24, 1.15);
  const emberTransport = 0.22 + 0.78 * Math.exp(-gapFt / 42);
  const flameHeight = type.flameHeightFt * (hazard.treated ? 0.68 : 1);
  const radiantExposure = (flameHeight * flameHeight) / (flameHeight * flameHeight + Math.max(1, gapFt) ** 2);

  let neighborFuel = 0;
  for (const other of preset.hazards) {
    if (other.id === hazard.id) continue;
    const otherType = HAZARD_TYPES[other.type];
    if (!otherType) continue;
    if (hazardCenterDistance(hazard, other) <= type.continuityRadiusFt) {
      neighborFuel += otherType.fuelLoad * (other.treated ? 0.58 : 1);
    }
  }
  const continuityIndex = neighborFuel / (neighborFuel + 4);
  const continuityFactor = 1 + 0.52 * continuityIndex;
  const treatmentFactor = hazard.treated ? 0.56 : 1;
  const exposure = type.fuelLoad * type.emberReceptivity * treatmentFactor *
    (0.64 * emberTransport + 0.36 * radiantExposure) *
    windTransportFactor * slopeFactor * moistureFactor * continuityFactor * 3;

  const penalty = type.clearanceSeverity * zone.weight * (hazard.treated ? 0.45 : 1);
  return {
    id: hazard.id,
    type: hazard.type,
    label: type.label,
    gapFt: round(gapFt, 2),
    zone: zone.id,
    zoneLabel: zone.label,
    zoneRange: zone.range,
    windAlignment: round(windAlignment, 3),
    uphillAlignment: round(uphillAlignment, 3),
    emberTransport: round(emberTransport, 4),
    radiantExposure: round(radiantExposure, 4),
    moistureFactor: round(moistureFactor, 3),
    continuityFactor: round(continuityFactor, 3),
    slopeFactor: round(slopeFactor, 3),
    exposure: round(exposure, 3),
    clearancePenalty: round(penalty, 3),
    treated: Boolean(hazard.treated),
  };
}

export function structuralVulnerability(home) {
  const vent = { resistant: 0, eighthInch: 5, quarterInch: 14, none: 22 }[home.ventMesh] ?? 18;
  const roof = { classA: 0, unrated: 12, combustible: 24 }[home.roofClass] ?? 12;
  const gutter = home.gutterDebris ? 10 : 0;
  const fence = home.attachedWoodFence ? 8 : 0;
  const raw = vent + roof + gutter + fence;
  return {
    rawPoints: raw,
    score: round(clamp((raw / 62) * 100, 0, 100), 1),
    parts: {
      ventMesh: vent,
      roofClass: roof,
      gutterDebris: gutter,
      attachedWoodFence: fence,
    },
  };
}

export function evaluateYard(preset) {
  if (!preset || !preset.house || !Array.isArray(preset.hazards)) {
    throw new Error('yard preset must include a house and hazards array');
  }
  const hazards = preset.hazards.map(hazard => analyzeHazard(hazard, preset));
  const fuelExposure = hazards.reduce((sum, hazard) => sum + hazard.exposure, 0);
  const exposureScore = round(100 * (1 - Math.exp(-fuelExposure / 15)), 1);
  const structure = structuralVulnerability(preset.home);
  const riskIndex = round(clamp(0.74 * exposureScore + 0.26 * structure.score, 0, 100), 1);

  const zonePenalty = { zone0: 0, zone1: 0, zone2: 0, outside: 0 };
  for (const hazard of hazards) zonePenalty[hazard.zone] += hazard.clearancePenalty;
  const zoneScores = Object.fromEntries(DEFENSIBLE_ZONES.map(zone => {
    const cap = zone.id === 'zone0' ? 1.2 : zone.id === 'zone1' ? 0.9 : 0.65;
    return [zone.id, round(clamp(100 - zonePenalty[zone.id] * cap * 4, 0, 100), 1)];
  }));
  const totalPenalty = zonePenalty.zone0 + zonePenalty.zone1 * 0.52 + zonePenalty.zone2 * 0.2;
  const clearanceScore = round(clamp(zoneScores.zone0 * 0.55 + zoneScores.zone1 * 0.3 + zoneScores.zone2 * 0.15, 0, 100), 1);

  const drivers = hazards
    .slice()
    .sort((a, b) => b.exposure - a.exposure)
    .slice(0, 5)
    .map(hazard => ({
      id: hazard.id,
      label: hazard.label,
      exposure: hazard.exposure,
      gapFt: hazard.gapFt,
      zoneLabel: hazard.zoneLabel,
    }));

  return {
    presetId: preset.id,
    hazards,
    fuelExposure: round(fuelExposure, 3),
    exposureScore,
    structure,
    riskIndex,
    clearanceScore,
    zoneScores,
    zonePenalty: {
      zone0: round(zonePenalty.zone0, 2),
      zone1: round(zonePenalty.zone1, 2),
      zone2: round(zonePenalty.zone2, 2),
      outside: round(zonePenalty.outside, 2),
    },
    drivers,
    riskBand: riskIndex >= 67 ? 'high' : riskIndex >= 34 ? 'moderate' : 'lower',
  };
}

export function riskWithoutHazard(preset, hazardId) {
  const copy = cloneState(preset);
  copy.hazards = copy.hazards.filter(hazard => hazard.id !== hazardId);
  return evaluateYard(copy);
}

export function compareYardStates(beforePreset, afterPreset) {
  const before = evaluateYard(beforePreset);
  const after = evaluateYard(afterPreset);
  return {
    before,
    after,
    riskReductionPoints: round(before.riskIndex - after.riskIndex, 1),
    riskReductionPercent: before.riskIndex === 0 ? 0 : round(((before.riskIndex - after.riskIndex) / before.riskIndex) * 100, 1),
    clearanceGainPoints: round(after.clearanceScore - before.clearanceScore, 1),
    exposureReduction: round(before.fuelExposure - after.fuelExposure, 3),
  };
}

export const MODEL_EQUATIONS = [
  'Gap is measured from the nearest structure wall to the nearest edge of the fuel object, in feet.',
  'Ember transport factor = 0.22 + 0.78 e^(-gap / 42 ft).',
  'Radiant exposure proxy = flame height squared / (flame height squared + gap squared).',
  'Fuel exposure combines fuel load, ember receptivity, distance, wind alignment, slope alignment, moisture and continuity.',
  'Ignition risk index = 74 percent scaled fuel exposure plus 26 percent structural vulnerability.',
];
