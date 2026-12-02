import { FIRE_GROWTH, MOBILITY_PROFILES } from './presets.js';
import { clamp, distance, feetToMeters, round, sqFtToM2 } from './geometry.js';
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
    practiced: false,
    exits: {},
  };
}

export function exitState(plan, scenario, exitId) {
  const base = plan.exits.find(exit => exit.id === exitId);
  if (!base) throw new Error(`unknown exit: ${exitId}`);
  return { ...base, ...(scenario.exits?.[exitId] || {}) };
}

export function effectiveRoute(plan, scenario, occupant) {
  const profile = MOBILITY_PROFILES[occupant.mobility];
  if (!profile) throw new Error(`unknown mobility profile: ${occupant.mobility}`);
  const routes = plan.routes.filter(route => route.room === occupant.room).map(route => {
    const exit = exitState(plan, scenario, route.exit);
    const routeWidthIn = scenario.widenAllExits ? Math.max(32, route.widthIn) : route.widthIn;
    const widthIn = Math.min(routeWidthIn, exit.widthIn);
    const reasons = [];
    if (exit.blocked) reasons.push('exit blocked');
    if (widthIn < profile.minWidthIn) reasons.push(`clear width ${widthIn} in is below ${profile.minWidthIn} in`);
    if ((route.stairs || exit.stairs) && !profile.canUseStairs) reasons.push('route requires stairs');
    return {
      ...route,
      exitLabel: exit.label,
      exitWidthIn: exit.widthIn,
      effectiveWidthIn: widthIn,
      blocked: exit.blocked,
      stairs: route.stairs || exit.stairs,
      available: reasons.length === 0,
      unavailableReasons: reasons,
    };
  }).sort((a, b) => a.distanceFt - b.distanceFt);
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

function evaluateOccupant(plan, scenario, occupant, allOccupants) {
  const profile = MOBILITY_PROFILES[occupant.mobility];
  const routeInfo = effectiveRoute(plan, scenario, occupant);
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
  let speedMps = profile.speedMps * smoke.speedFactor;
  if (occupant.sensory === 'vision') speedMps *= 0.84;
  if (occupant.helper && needsHelp) speedMps *= 0.86;
  if (assistanceMissing) speedMps *= 0.72;
  if (routeInfo.selected.stairs) speedMps *= 0.34;
  const travelS = (feetToMeters(routeInfo.selected.distanceFt) / Math.max(0.08, speedMps)) * routeInfo.selected.congestion;
  const movementStartS = startS + assistanceDelayS;
  const totalS = movementStartS + travelS;
  let limitingFactor = 'travel distance and mobility speed';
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
  const results = applyBottleneck(occupants.map(occupant => evaluateOccupant(plan, scenario, occupant, occupants)));
  const finiteTimes = results.map(result => result.totalS).filter(Number.isFinite);
  const householdTimeS = finiteTimes.length ? Math.max(...finiteTimes) : Infinity;
  const marginS = Number.isFinite(householdTimeS) ? hazard.timeS - householdTimeS : -Infinity;
  const occupantsWithTwoRoutes = results.filter(result => result.routeInfo?.alternative).length;
  const missingHelp = results.filter(result => result.assistanceMissing).length;
  const unreachable = results.filter(result => !Number.isFinite(result.totalS)).length;
  const score = !Number.isFinite(householdTimeS) ? 0 : round(clamp(100 * (1 - householdTimeS / (2 * hazard.timeS)), 0, 100), 1);
  const limiting = results
    .slice()
    .sort((a, b) => (Number.isFinite(b.totalS) ? b.totalS : 9999) - (Number.isFinite(a.totalS) ? a.totalS : 9999))[0];

  return {
    scenario,
    hazard,
    occupants: results,
    householdTimeS: round(householdTimeS, 1),
    marginS: round(marginS, 1),
    score,
    evacuationBand: !Number.isFinite(marginS) || marginS < 0 ? 'fails screening' : marginS < 20 ? 'thin margin' : 'positive margin',
    occupantsWithTwoRoutes,
    redundancyPercent: occupants.length ? round((occupantsWithTwoRoutes / occupants.length) * 100, 1) : 0,
    missingHelp,
    unreachable,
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
