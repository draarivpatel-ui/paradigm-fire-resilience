import { FIRE_GROWTH, MOBILITY_PROFILES } from './presets.js';
import { clamp, degToRad, distance, feetToMeters, normalizeDeg, round, sqFtToM2 } from './geometry.js';
import { cloneState } from './risk-model.js';

export const ALARM_COVERAGE = {
  full: { label: 'Alarms in bedrooms, outside sleeping areas and every level', detectionDelayS: 18 },
  partial: { label: 'Some required alarm locations missing', detectionDelayS: 35 },
  none: { label: 'No working smoke alarm in the modeled home', detectionDelayS: 75 },
};

export const SMOKE_LEVELS = {
  light: { label: 'Light smoke obstruction', speedFactor: 0.88 },
  moderate: { label: 'Moderate smoke obstruction', speedFactor: 0.72 },
  heavy: { label: 'Heavy smoke obstruction', speedFactor: 0.52 },
};


export const PLUME_IMPAIRED_THRESHOLD = 0.35;
export const PLUME_BLOCK_THRESHOLD = 0.58;

function scenarioNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function firePlumeIntensityAt(plume, point) {
  const dx = point.x - plume.origin.x;
  const dy = point.y - plume.origin.y;
  const distanceFt = Math.hypot(dx, dy);
  const factor = plume.factors.smokeTransport * plume.factors.ventilation * plume.factors.sprinklers;
  if (distanceFt < 0.01) return clamp(factor, 0, 1);
  const wind = plume.wind;
  let transport;
  if (wind.speedMph < 1) {
    transport = Math.exp(-distanceFt / 10);
  } else {
    const alongFt = dx * wind.unitX + dy * wind.unitY;
    const crossFt = Math.abs(dx * wind.unitY - dy * wind.unitX);
    const widthFt = 3.5 + wind.speedMph * 0.06 + Math.max(0, alongFt) * 0.22;
    const longitudinal = alongFt >= 0
      ? Math.exp(-alongFt / wind.lengthFt)
      : Math.exp(alongFt / (wind.lengthFt * 0.42));
    const lateral = Math.exp(-(crossFt * crossFt) / (2 * widthFt * widthFt));
    const directional = longitudinal * lateral;
    const radial = Math.exp(-distanceFt / (7 + wind.speedMph * 0.18)) * 0.28;
    transport = Math.max(directional, radial);
  }
  return clamp(transport * factor, 0, 1);
}

function analyzeRoomSafety(room, intensityAt) {
  const center = { x: room.x + room.w / 2, y: room.y + room.d / 2 };
  const samples = [center];
  for (const xSign of [-1, 1]) {
    for (const ySign of [-1, 1]) {
      samples.push({ x: room.x + xSign * room.w / 2, y: room.y + ySign * room.d / 2 });
    }
  }
  const centerIntensity = intensityAt(center);
  const maxIntensity = Math.max(...samples.map(point => intensityAt(point)));
  const exposure = clamp(centerIntensity * 0.65 + maxIntensity * 0.35, 0, 1);
  return {
    id: room.id,
    label: room.label,
    centerIntensity: round(centerIntensity, 4),
    maxIntensity: round(maxIntensity, 4),
    exposure: round(exposure, 4),
    safetyScore: round(100 * (1 - exposure), 1),
    status: exposure >= PLUME_BLOCK_THRESHOLD ? 'untenable at the screening threshold' : exposure >= 0.25 ? 'smoke-impaired' : 'lower exposure',
  };
}

function analyzeRouteHazard(route, intensityAt, originRoomId) {
  let pathLengthFt = 0;
  let weightedIntensity = 0;
  let maxIntensity = 0;
  let exposureFt = 0;
  let firstBlockedAtFt = null;
  let escapingOriginPlume = route.room === originRoomId;

  for (let index = 0; index < route.path.length - 1; index += 1) {
    const a = { x: route.path[index][0], y: route.path[index][1] };
    const b = { x: route.path[index + 1][0], y: route.path[index + 1][1] };
    const segmentLengthFt = distance(a, b);
    if (segmentLengthFt <= 0) continue;
    const steps = Math.max(1, Math.ceil(segmentLengthFt / 1.5));
    const intervalFt = segmentLengthFt / steps;
    for (let step = 0; step < steps; step += 1) {
      const t0 = step / steps;
      const t1 = (step + 1) / steps;
      const p0 = { x: a.x + (b.x - a.x) * t0, y: a.y + (b.y - a.y) * t0 };
      const p1 = { x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 };
      const i0 = intensityAt(p0);
      const i1 = intensityAt(p1);
      const meanInterval = (i0 + i1) / 2;
      weightedIntensity += meanInterval * intervalFt;
      maxIntensity = Math.max(maxIntensity, i0, i1);
      if (meanInterval >= PLUME_IMPAIRED_THRESHOLD) exposureFt += intervalFt;
      if (escapingOriginPlume && Math.max(i0, i1) < PLUME_BLOCK_THRESHOLD) escapingOriginPlume = false;
      if (!escapingOriginPlume && (i0 >= PLUME_BLOCK_THRESHOLD || i1 >= PLUME_BLOCK_THRESHOLD) && firstBlockedAtFt === null) {
        firstBlockedAtFt = round(pathLengthFt, 1);
      }
      pathLengthFt += intervalFt;
    }
  }

  const meanIntensity = pathLengthFt ? weightedIntensity / pathLengthFt : 0;
  const exposure = round(100 * (0.62 * meanIntensity + 0.38 * maxIntensity), 1);
  const blocked = firstBlockedAtFt !== null;
  return {
    room: route.room,
    exit: route.exit,
    pathLengthFt: round(pathLengthFt, 2),
    meanIntensity: round(meanIntensity, 4),
    maxIntensity: round(maxIntensity, 4),
    exposure,
    exposureFt: round(exposureFt, 2),
    firstBlockedAtFt,
    blocked,
    status: blocked ? 'smoke-blocked' : exposure >= 25 ? 'smoke-impaired' : 'lower exposure',
  };
}

export function analyzeFirePlume(plan, scenarioInput = {}) {
  const scenario = { ...defaultEvacScenario(), ...scenarioInput };
  const originRoom = plan.rooms.find(room => room.id === scenario.fireOrigin);
  if (!originRoom) throw new Error(`unknown fire origin room: ${scenario.fireOrigin}`);
  const windSpeedMph = clamp(scenarioNumber(scenario.windSpeedMph, 8), 0, 40);
  const windTowardDeg = normalizeDeg(scenarioNumber(scenario.windTowardDeg, 90));
  const windRad = degToRad(windTowardDeg);
  const plume = {
    origin: {
      roomId: originRoom.id,
      roomLabel: originRoom.label,
      x: originRoom.x,
      y: originRoom.y,
    },
    wind: {
      towardDeg: windTowardDeg,
      speedMph: windSpeedMph,
      unitX: Math.cos(windRad),
      unitY: Math.sin(windRad),
      lengthFt: 8 + windSpeedMph * 0.72,
    },
    factors: {
      smokeTransport: { light: 0.9, moderate: 1, heavy: 1.12 }[scenario.smokeLevel] ?? 1,
      ventilation: { low: 1.07, typical: 1, high: 0.9 }[scenario.ventilation] ?? 1,
      sprinklers: scenario.sprinklers ? 0.68 : 1,
    },
    rooms: [],
    roomSafetyScores: {},
    routes: [],
    summary: {},
  };
  const intensityAt = point => firePlumeIntensityAt(plume, point);
  plume.rooms = plan.rooms.map(room => analyzeRoomSafety(room, intensityAt));
  plume.roomSafetyScores = Object.fromEntries(plume.rooms.map(room => [room.id, room.safetyScore]));
  plume.routes = plan.routes.map(route => analyzeRouteHazard(route, intensityAt, originRoom.id));
  const blockedRoutes = plume.routes.filter(route => route.blocked).length;
  const smokeImpairedRoutes = plume.routes.filter(route => !route.blocked && route.status === 'smoke-impaired').length;
  plume.summary = {
    totalRoutes: plume.routes.length,
    blockedRoutes,
    smokeImpairedRoutes,
    lowestRoomSafetyScore: plume.rooms.length ? Math.min(...plume.rooms.map(room => room.safetyScore)) : 100,
  };
  return plume;
}

export function defaultEvacScenario() {
  return {
    growth: 'fast',
    fireOrigin: 'kitchen',
    alarmCoverage: 'full',
    interconnected: true,
    visualAlerts: false,
    sprinklers: false,
    smokeLevel: 'moderate',
    ventilation: 'typical',
    windTowardDeg: 90,
    windSpeedMph: 8,
    practiced: false,
    exits: {},
  };
}

export function exitState(plan, scenario, exitId) {
  const base = plan.exits.find(exit => exit.id === exitId);
  if (!base) throw new Error(`unknown exit: ${exitId}`);
  return { ...base, ...(scenario.exits?.[exitId] || {}) };
}

export function effectiveRoute(plan, scenario, occupant, plume = analyzeFirePlume(plan, scenario)) {
  const profile = MOBILITY_PROFILES[occupant.mobility];
  if (!profile) throw new Error(`unknown mobility profile: ${occupant.mobility}`);
  const hazards = new Map(plume.routes.map(route => [`${route.room}:${route.exit}`, route]));
  const routes = plan.routes.filter(route => route.room === occupant.room).map(route => {
    const exit = exitState(plan, scenario, route.exit);
    const hazard = hazards.get(`${route.room}:${route.exit}`);
    const routeWidthIn = scenario.widenAllExits ? Math.max(32, route.widthIn) : route.widthIn;
    const widthIn = Math.min(routeWidthIn, exit.widthIn);
    const reasons = [];
    if (exit.blocked) reasons.push('exit blocked');
    if (hazard?.blocked) reasons.push('smoke plume blocks corridor');
    if (widthIn < profile.minWidthIn) reasons.push(`clear width ${widthIn} in is below ${profile.minWidthIn} in`);
    if ((route.stairs || exit.stairs) && !profile.canUseStairs) reasons.push('route requires stairs');
    const hazardMultiplier = hazard ? 1 + hazard.meanIntensity * 1.15 + hazard.maxIntensity * 0.35 : 1;
    const riskAdjustedScore = round(route.distanceFt * route.congestion * hazardMultiplier, 2);
    return {
      ...route,
      exitLabel: exit.label,
      exitWidthIn: exit.widthIn,
      effectiveWidthIn: widthIn,
      blocked: exit.blocked,
      stairs: route.stairs || exit.stairs,
      hazard,
      hazardMultiplier: round(hazardMultiplier, 3),
      riskAdjustedScore,
      available: reasons.length === 0,
      unavailableReasons: reasons,
    };
  }).sort((a, b) => (a.riskAdjustedScore - b.riskAdjustedScore) || (a.distanceFt - b.distanceFt));
  const available = routes.filter(route => route.available);
  return {
    selected: available[0] || null,
    alternative: available[1] || null,
    routes,
  };
}

export function smokeHazardTime(plan, scenario) {
  const growth = FIRE_GROWTH[scenario.growth] || FIRE_GROWTH.fast;
  const volumeM3 = sqFtToM2(plan.areaSqFt) * feetToMeters(plan.ceilingHeightFt);
  const ventilationFactor = { low: 0.9, typical: 1, high: 1.16 }[scenario.ventilation] ?? 1;
  const sprinklerFactor = scenario.sprinklers ? 2.15 : 1;
  const criticalHrrKw = 675 * (volumeM3 / 566) ** 0.45 * ventilationFactor * sprinklerFactor;
  const timeS = Math.sqrt(criticalHrrKw / growth.alphaKwS2);
  return {
    timeS: round(timeS, 1),
    criticalHrrKw: round(criticalHrrKw, 1),
    volumeM3: round(volumeM3, 1),
    alphaKwS2: growth.alphaKwS2,
    growthLabel: growth.label,
    sprinklerFactor,
    ventilationFactor,
  };
}

function alarmAndPerceptionDelay(occupant, scenario) {
  const coverage = ALARM_COVERAGE[scenario.alarmCoverage] || ALARM_COVERAGE.full;
  let detection = coverage.detectionDelayS;
  if (scenario.interconnected && scenario.alarmCoverage !== 'none') detection = Math.max(10, detection - 5);
  let perception = 0;
  if (occupant.sensory === 'hearing') {
    perception = scenario.visualAlerts ? (occupant.asleep ? 6 : 2) : (occupant.asleep ? 58 : 14);
  }
  return { detectionDelayS: detection, perceptionDelayS: perception };
}

function responseDelay(occupant) {
  const profile = MOBILITY_PROFILES[occupant.mobility];
  const base = occupant.asleep ? profile.responseAsleepS : profile.responseAwakeS;
  return base;
}

function roomCenter(plan, roomId) {
  const room = plan.rooms.find(item => item.id === roomId);
  if (!room) throw new Error(`unknown room: ${roomId}`);
  return { x: room.x + room.w / 2, y: room.y + room.d / 2 };
}

function interRoomTravelS(plan, fromRoom, toRoom, speedMps) {
  const a = roomCenter(plan, fromRoom);
  const b = roomCenter(plan, toRoom);
  const pathFt = distance(a, b) * 1.28 + 4;
  return feetToMeters(pathFt) / Math.max(0.15, speedMps);
}

function evaluateOccupant(plan, scenario, occupant, allOccupants, plume = analyzeFirePlume(plan, scenario)) {
  const profile = MOBILITY_PROFILES[occupant.mobility];
  const routeInfo = effectiveRoute(plan, scenario, occupant, plume);
  const alarm = alarmAndPerceptionDelay(occupant, scenario);
  let responseS = responseDelay(occupant);
  if (scenario.practiced) responseS *= 0.76;
  const startS = alarm.detectionDelayS + alarm.perceptionDelayS + responseS;

  let assistanceDelayS = 0;
  let assistanceNote = 'No assistance dependency';
  let assistanceMissing = false;
  const needsHelp = profile.needsHelper || Boolean(occupant.helper);
  if (needsHelp && occupant.helper) {
    const helper = allOccupants.find(item => item.id === occupant.helper);
    if (helper && helper.id !== occupant.id) {
      const helperProfile = MOBILITY_PROFILES[helper.mobility];
      const helperAlarm = alarmAndPerceptionDelay(helper, scenario);
      let helperResponse = responseDelay(helper);
      if (scenario.practiced) helperResponse *= 0.76;
      const helperStart = helperAlarm.detectionDelayS + helperAlarm.perceptionDelayS + helperResponse;
      const reachS = interRoomTravelS(plan, helper.room, occupant.room, helperProfile.speedMps);
      const helperArrivalS = helperStart + reachS;
      assistanceDelayS = Math.max(0, helperArrivalS - startS);
      assistanceNote = `${helper.label} reaches ${occupant.label} at about ${round(helperArrivalS, 1)} s`;
    }
  } else if (needsHelp) {
    assistanceMissing = true;
    assistanceDelayS = 55;
    assistanceNote = 'No helper assigned; model adds a conservative unassisted delay';
  }

  if (!routeInfo.selected) {
    return {
      occupantId: occupant.id,
      label: occupant.label,
      mobility: occupant.mobility,
      room: occupant.room,
      startS: round(startS, 1),
      assistanceDelayS: round(assistanceDelayS, 1),
      assistanceMissing,
      assistanceNote,
      routeInfo,
      totalS: Infinity,
      marginS: -Infinity,
      limitingFactor: 'No available route meets width, blockage and stair constraints',
    };
  }

  const smoke = SMOKE_LEVELS[scenario.smokeLevel] || SMOKE_LEVELS.moderate;
  const plumeSpeedFactor = clamp(1 - (routeInfo.selected.hazard?.meanIntensity || 0) * 0.28, 0.72, 1);
  let speedMps = profile.speedMps * smoke.speedFactor * plumeSpeedFactor;
  if (occupant.sensory === 'vision') speedMps *= 0.84;
  if (occupant.helper && needsHelp) speedMps *= 0.86;
  if (assistanceMissing) speedMps *= 0.72;
  if (routeInfo.selected.stairs) speedMps *= 0.34;
  const travelS = (feetToMeters(routeInfo.selected.distanceFt) / Math.max(0.08, speedMps)) * routeInfo.selected.congestion;
  const movementStartS = startS + assistanceDelayS;
  const totalS = movementStartS + travelS;
  let limitingFactor = 'travel distance and mobility speed';
  if ((routeInfo.selected.hazard?.meanIntensity || 0) > 0.25) limitingFactor = 'smoke exposure on escape corridor';
  if (assistanceDelayS > travelS * 0.6) limitingFactor = 'assistance reach time';
  if (alarm.perceptionDelayS > 20) limitingFactor = 'alarm perception';
  if (responseS > 40) limitingFactor = 'wake or decision delay';

  return {
    occupantId: occupant.id,
    label: occupant.label,
    mobility: occupant.mobility,
    room: occupant.room,
    startS: round(startS, 1),
    responseS: round(responseS, 1),
    assistanceDelayS: round(assistanceDelayS, 1),
    assistanceMissing,
    assistanceNote,
    movementStartS: round(movementStartS, 1),
    travelS: round(travelS, 1),
    speedMps: round(speedMps, 2),
    plumeSpeedFactor: round(plumeSpeedFactor, 3),
    totalS: round(totalS, 1),
    routeInfo,
    limitingFactor,
  };
}

function applyBottleneck(results) {
  const groups = new Map();
  for (const result of results) {
    const exit = result.routeInfo?.selected?.exit;
    if (!exit || !Number.isFinite(result.totalS)) continue;
    if (!groups.has(exit)) groups.set(exit, []);
    groups.get(exit).push(result);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.totalS - b.totalS);
    group.forEach((result, index) => {
      const width = result.routeInfo.selected.effectiveWidthIn;
      const perExtraS = width >= 34 ? 2.5 : 4.5;
      const queueS = index * perExtraS;
      result.queueS = round(queueS, 1);
      result.totalS = round(result.totalS + queueS, 1);
      if (queueS > 0) result.limitingFactor = 'shared exit bottleneck';
    });
  }
  return results;
}

export function evaluateEvacuation(plan, occupantsInput, scenarioInput = {}) {
  const scenario = { ...defaultEvacScenario(), ...scenarioInput, exits: scenarioInput.exits || {} };
  const occupants = occupantsInput || plan.occupants;
  const hazard = smokeHazardTime(plan, scenario);
  const plume = analyzeFirePlume(plan, scenario);
  const results = applyBottleneck(occupants.map(occupant => evaluateOccupant(plan, scenario, occupant, occupants, plume)));
  const finiteTimes = results.map(result => result.totalS).filter(Number.isFinite);
  const unreachable = results.filter(result => !Number.isFinite(result.totalS)).length;
  const householdTimeS = unreachable || !finiteTimes.length ? Infinity : Math.max(...finiteTimes);
  const marginS = Number.isFinite(householdTimeS) ? hazard.timeS - householdTimeS : -Infinity;
  const occupantsWithTwoRoutes = results.filter(result => result.routeInfo?.alternative).length;
  const missingHelp = results.filter(result => result.assistanceMissing).length;
  const score = !Number.isFinite(householdTimeS) ? 0 : round(clamp(100 * (1 - householdTimeS / (2 * hazard.timeS)), 0, 100), 1);
  const limiting = results
    .slice()
    .sort((a, b) => (Number.isFinite(b.totalS) ? b.totalS : 9999) - (Number.isFinite(a.totalS) ? a.totalS : 9999))[0];

  return {
    scenario,
    hazard,
    plume,
    occupants: results,
    householdTimeS: round(householdTimeS, 1),
    marginS: round(marginS, 1),
    score,
    evacuationBand: !Number.isFinite(marginS) || marginS < 0 ? 'fails screening' : marginS < 20 ? 'thin margin' : 'positive margin',
    occupantsWithTwoRoutes,
    redundancyPercent: occupants.length ? round((occupantsWithTwoRoutes / occupants.length) * 100, 1) : 0,
    missingHelp,
    unreachable,
    smokeBlockedRoutes: plume.summary.blockedRoutes,
    smokeImpairedRoutes: plume.summary.smokeImpairedRoutes,
    limitingOccupant: limiting ? { id: limiting.occupantId, label: limiting.label, factor: limiting.limitingFactor, totalS: limiting.totalS } : null,
  };
}

export const EVAC_ACTIONS = [
  {
    id: 'interconnected-alarms',
    label: 'Use interconnected alarms in required locations',
    effort: 'Fill missing bedroom, hallway and level coverage so one alarm sounds all.',
    estimate: () => ({ costUsd: 140, minutes: 120 }),
    applies: (plan, scenario) => scenario.alarmCoverage !== 'full' || !scenario.interconnected,
    apply: scenario => {
      scenario.alarmCoverage = 'full';
      scenario.interconnected = true;
    },
  },
  {
    id: 'visual-alert-devices',
    label: 'Add visual or vibrating alert devices',
    effort: 'Use strobe, bed-shaker or low-frequency alerting for people who may not wake to audible alarms.',
    estimate: () => ({ costUsd: 190, minutes: 90 }),
    applies: (plan, scenario, occupants) => !scenario.visualAlerts && occupants.some(occupant => occupant.sensory === 'hearing'),
    apply: scenario => {
      scenario.visualAlerts = true;
    },
  },
  {
    id: 'clear-exits',
    label: 'Clear and test every exit',
    effort: 'Remove stored items, open each door and window, and confirm quick-release hardware works.',
    estimate: () => ({ costUsd: 15, minutes: 45 }),
    applies: (plan, scenario) => plan.exits.some(exit => exitState(plan, scenario, exit.id).blocked),
    apply: scenario => {
      for (const key of Object.keys(scenario.exits)) scenario.exits[key].blocked = false;
      scenario.clearAllExits = true;
    },
  },
  {
    id: 'widen-accessible-path',
    label: 'Create a 32 in clear accessible path',
    effort: 'Rehang doors, offset hinges or choose another exit where a mobility device cannot pass.',
    estimate: () => ({ costUsd: 260, minutes: 240 }),
    applies: (plan, scenario, occupants) => occupants.some(occupant => MOBILITY_PROFILES[occupant.mobility].minWidthIn >= 30) &&
      plan.exits.some(exit => exitState(plan, scenario, exit.id).widthIn < 32),
    apply: scenario => {
      scenario.widenAccessiblePath = true;
    },
  },
  {
    id: 'practice-plan',
    label: 'Practice the household escape plan twice a year',
    effort: 'Rehearse alarm response, assistance roles, low travel and the outdoor meeting place.',
    estimate: () => ({ costUsd: 0, minutes: 40 }),
    applies: (plan, scenario) => !scenario.practiced,
    apply: scenario => {
      scenario.practiced = true;
    },
  },
];

function effectiveScenarioWithActions(scenario) {
  const draft = cloneState(scenario);
  if (draft.clearAllExits) {
    for (const key of Object.keys(draft.exits || {})) draft.exits[key].blocked = false;
  }
  if (draft.widenAccessiblePath) {
    draft.widenAllExits = true;
  }
  return draft;
}

export function normalizeScenario(plan, scenarioInput = {}) {
  const scenario = effectiveScenarioWithActions({ ...defaultEvacScenario(), ...scenarioInput, exits: scenarioInput.exits || {} });
  scenario.windSpeedMph = clamp(scenarioNumber(scenario.windSpeedMph, 8), 0, 40);
  scenario.windTowardDeg = normalizeDeg(scenarioNumber(scenario.windTowardDeg, 90));
  for (const exit of plan.exits) {
    const current = { ...exit, ...(scenario.exits[exit.id] || {}) };
    if (scenario.clearAllExits) current.blocked = false;
    if (scenario.widenAllExits) current.widthIn = Math.max(32, current.widthIn);
    scenario.exits[exit.id] = {
      widthIn: current.widthIn,
      blocked: current.blocked,
      stairs: current.stairs,
    };
  }
  return scenario;
}

export function applyEvacActions(plan, occupants, scenarioInput, actionIds) {
  const scenario = normalizeScenario(plan, scenarioInput);
  const applied = [];
  for (const id of actionIds) {
    const action = EVAC_ACTIONS.find(item => item.id === id);
    if (!action) throw new Error(`unknown evacuation action: ${id}`);
    if (!action.applies(plan, scenario, occupants)) continue;
    action.apply(scenario);
    applied.push(action);
  }
  return { scenario: normalizeScenario(plan, scenario), applied };
}

export function evaluateEvacActions(plan, occupants, scenarioInput, actionIds) {
  const beforeScenario = normalizeScenario(plan, scenarioInput);
  const before = evaluateEvacuation(plan, occupants, beforeScenario);
  const { scenario, applied } = applyEvacActions(plan, occupants, beforeScenario, actionIds);
  const after = evaluateEvacuation(plan, occupants, scenario);
  const costs = applied.reduce((sum, action) => {
    const estimate = action.estimate(plan, beforeScenario, occupants);
    sum.costUsd += estimate.costUsd;
    sum.minutes += estimate.minutes;
    return sum;
  }, { costUsd: 0, minutes: 0 });
  return {
    before,
    after,
    scenario,
    applied: applied.map(action => ({ id: action.id, label: action.label, ...action.estimate(plan, beforeScenario, occupants) })),
    marginGainS: round((Number.isFinite(after.marginS) ? after.marginS : -999) - (Number.isFinite(before.marginS) ? before.marginS : -999), 1),
    timeReductionS: Number.isFinite(before.householdTimeS) && Number.isFinite(after.householdTimeS)
      ? round(before.householdTimeS - after.householdTimeS, 1)
      : Infinity,
    scoreGain: round(after.score - before.score, 1),
    costUsd: costs.costUsd,
    minutes: costs.minutes,
  };
}
