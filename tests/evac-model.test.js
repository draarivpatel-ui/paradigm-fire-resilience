import test from 'node:test';
import assert from 'node:assert/strict';
import { FLOORPLAN_PRESETS } from '../src/presets.js';
import {
  analyzeFirePlume,
  applyEvacActions,
  defaultEvacScenario,
  effectiveRoute,
  evaluateEvacActions,
  evaluateEvacuation,
  normalizeScenario,
  smokeHazardTime,
} from '../src/evac-model.js';

function ranch() {
  return JSON.parse(JSON.stringify(FLOORPLAN_PRESETS.accessibleRanch));
}

test('smoke hazard time is ordered by t-squared growth rate', () => {
  const plan = ranch();
  const slow = smokeHazardTime(plan, { ...defaultEvacScenario(), growth: 'slow' });
  const fast = smokeHazardTime(plan, { ...defaultEvacScenario(), growth: 'fast' });
  const ultra = smokeHazardTime(plan, { ...defaultEvacScenario(), growth: 'ultraFast' });
  assert.ok(slow.timeS > fast.timeS);
  assert.ok(fast.timeS > ultra.timeS);
  assert.equal(fast.alphaKwS2, 0.0469);
});

test('sprinklers increase the screening smoke hazard time', () => {
  const plan = ranch();
  const base = smokeHazardTime(plan, defaultEvacScenario());
  const sprinklered = smokeHazardTime(plan, { ...defaultEvacScenario(), sprinklers: true });
  assert.ok(sprinklered.timeS > base.timeS);
});

test('wheelchair users cannot use stair-only or too narrow routes until the path is widened', () => {
  const plan = JSON.parse(JSON.stringify(FLOORPLAN_PRESETS.splitLevel));
  const scenario = normalizeScenario(plan, defaultEvacScenario());
  const occupant = plan.occupants.find(item => item.mobility === 'wheelchair');
  const routeInfo = effectiveRoute(plan, scenario, occupant);
  assert.equal(routeInfo.selected, null);
  const stairsRoute = routeInfo.routes.find(route => route.exit === 'front');
  assert.match(stairsRoute.unavailableReasons.join(' '), /stairs|clear width/);
  const widened = normalizeScenario(plan, { ...defaultEvacScenario(), widenAllExits: true });
  const after = effectiveRoute(plan, widened, occupant);
  assert.ok(after.selected, 'widened rear route should become available');
  assert.equal(after.selected.stairs, false);
});

test('visual alerts improve the modeled hard of hearing evacuation case', () => {
  const plan = JSON.parse(JSON.stringify(FLOORPLAN_PRESETS.compactRental));
  const occupants = JSON.parse(JSON.stringify(plan.occupants));
  const base = evaluateEvacuation(plan, occupants, normalizeScenario(plan, { ...defaultEvacScenario(), visualAlerts: false }));
  const alerts = evaluateEvacuation(plan, occupants, normalizeScenario(plan, { ...defaultEvacScenario(), visualAlerts: true }));
  assert.ok(alerts.householdTimeS < base.householdTimeS);
  assert.ok(alerts.marginS > base.marginS);
});

test('practice reduces wake or decision delay and improves household time', () => {
  const plan = ranch();
  const occupants = JSON.parse(JSON.stringify(plan.occupants));
  const base = evaluateEvacuation(plan, occupants, normalizeScenario(plan, { ...defaultEvacScenario(), practiced: false }));
  const practiced = evaluateEvacuation(plan, occupants, normalizeScenario(plan, { ...defaultEvacScenario(), practiced: true }));
  assert.ok(practiced.householdTimeS < base.householdTimeS);
});

test('assigned assistance can delay movement until the helper reaches the dependent person', () => {
  const plan = ranch();
  const occupants = JSON.parse(JSON.stringify(plan.occupants));
  const helper = occupants.find(item => item.id === 'occ-adult');
  helper.room = 'kitchen';
  helper.asleep = true;
  occupants.find(item => item.id === 'occ-grandparent').asleep = false;
  const result = evaluateEvacuation(plan, occupants, normalizeScenario(plan, defaultEvacScenario()));
  const assisted = result.occupants.find(item => item.label === 'Older adult');
  assert.ok(assisted.assistanceDelayS > 0);
  assert.match(assisted.assistanceNote, /reaches/);
});

test('clearing blocked exits increases route redundancy', () => {
  const plan = JSON.parse(JSON.stringify(FLOORPLAN_PRESETS.compactRental));
  const occupants = JSON.parse(JSON.stringify(plan.occupants));
  const before = evaluateEvacuation(plan, occupants, normalizeScenario(plan, defaultEvacScenario()));
  const actioned = evaluateEvacActions(plan, occupants, defaultEvacScenario(), ['clear-exits']);
  assert.ok(actioned.after.redundancyPercent >= before.redundancyPercent);
  assert.ok(actioned.after.redundancyPercent > before.redundancyPercent);
});

test('assigned helper travel is measured between room centers', () => {
  const plan = ranch();
  const occupants = [
    { id: 'helper', label: 'Helper', room: 'living', mobility: 'independent', sensory: 'none', asleep: false, helper: '' },
    { id: 'dependent', label: 'Dependent', room: 'bedroomA', mobility: 'independent', sensory: 'none', asleep: false, helper: 'helper' },
  ];
  const scenario = defaultEvacScenario();
  const evaluation = evaluateEvacuation(plan, occupants, scenario);
  const dependent = evaluation.occupants.find(result => result.occupantId === 'dependent');
  const livingCenter = { x: 31.5, y: 20 };
  const bedroomCenter = { x: 15, y: 13 };
  const pathFt = Math.hypot(livingCenter.x - bedroomCenter.x, livingCenter.y - bedroomCenter.y) * 1.28 + 4;
  const expectedDelayS = (pathFt * 0.3048) / 1.2;
  assert.ok(Math.abs(dependent.assistanceDelayS - expectedDelayS) < 0.11, `expected ${expectedDelayS}, got ${dependent.assistanceDelayS}`);
});


test('fire-origin coordinates measurably change plume exposure and route selection', () => {
  const plan = ranch();
  const occupant = plan.occupants.find(item => item.id === 'occ-adult');
  const kitchenScenario = normalizeScenario(plan, {
    ...defaultEvacScenario(),
    fireOrigin: 'kitchen',
    windTowardDeg: 270,
    windSpeedMph: 18,
  });
  const bedroomScenario = normalizeScenario(plan, {
    ...defaultEvacScenario(),
    fireOrigin: 'bedroomA',
    windTowardDeg: 270,
    windSpeedMph: 18,
  });
  const kitchenPlume = analyzeFirePlume(plan, kitchenScenario);
  const bedroomPlume = analyzeFirePlume(plan, bedroomScenario);
  assert.notEqual(kitchenPlume.origin.x, bedroomPlume.origin.x);
  assert.notEqual(kitchenPlume.origin.y, bedroomPlume.origin.y);

  assert.notDeepEqual(
    kitchenPlume.routes.filter(route => route.blocked).map(route => `${route.room}:${route.exit}`),
    bedroomPlume.routes.filter(route => route.blocked).map(route => `${route.room}:${route.exit}`),
  );
  const kitchenLivingExposure = kitchenPlume.rooms.find(room => room.id === 'living').exposure;
  const bedroomLivingExposure = bedroomPlume.rooms.find(room => room.id === 'living').exposure;
  assert.ok(Math.abs(kitchenLivingExposure - bedroomLivingExposure) > 0.2,
    `living-room exposure should move with the fire origin: ${kitchenLivingExposure} vs ${bedroomLivingExposure}`);

  const kitchenRoute = effectiveRoute(plan, kitchenScenario, occupant, kitchenPlume).selected;
  const bedroomRoute = effectiveRoute(plan, bedroomScenario, occupant, bedroomPlume).selected;
  assert.equal(kitchenRoute.exit, 'rear');
  assert.equal(bedroomRoute.exit, 'front');
  assert.notEqual(kitchenRoute.hazard.exposure, bedroomRoute.hazard.exposure);
});

test('wind direction changes blocked corridors, room safety scores and the recommended route', () => {
  const plan = ranch();
  const occupant = plan.occupants.find(item => item.id === 'occ-adult');
  const southScenario = normalizeScenario(plan, {
    ...defaultEvacScenario(),
    fireOrigin: 'kitchen',
    windTowardDeg: 90,
    windSpeedMph: 18,
  });
  const northScenario = normalizeScenario(plan, { ...southScenario, windTowardDeg: 270 });
  const southPlume = analyzeFirePlume(plan, southScenario);
  const northPlume = analyzeFirePlume(plan, northScenario);

  assert.notDeepEqual(
    southPlume.routes.filter(route => route.blocked).map(route => `${route.room}:${route.exit}`),
    northPlume.routes.filter(route => route.blocked).map(route => `${route.room}:${route.exit}`),
  );
  const southLivingScore = southPlume.rooms.find(room => room.id === 'living').safetyScore;
  const northLivingScore = northPlume.rooms.find(room => room.id === 'living').safetyScore;
  assert.ok(northLivingScore < southLivingScore, `expected north drift to lower living-room safety: ${southLivingScore} vs ${northLivingScore}`);
  assert.equal(effectiveRoute(plan, southScenario, occupant, southPlume).selected.exit, 'front');
  assert.equal(effectiveRoute(plan, northScenario, occupant, northPlume).selected.exit, 'rear');
});

test('wind speed changes plume reach deterministically and increases smoke-blocked corridors', () => {
  const plan = ranch();
  const lowScenario = normalizeScenario(plan, {
    ...defaultEvacScenario(),
    fireOrigin: 'kitchen',
    windTowardDeg: 90,
    windSpeedMph: 4,
  });
  const highScenario = normalizeScenario(plan, { ...lowScenario, windSpeedMph: 38 });
  const lowPlume = analyzeFirePlume(plan, lowScenario);
  const highPlume = analyzeFirePlume(plan, highScenario);
  assert.ok(highPlume.summary.blockedRoutes > lowPlume.summary.blockedRoutes,
    `expected more blocked corridors at high wind: ${lowPlume.summary.blockedRoutes} vs ${highPlume.summary.blockedRoutes}`);
  const routeKey = route => `${route.room}:${route.exit}`;
  const lowRear = lowPlume.routes.find(route => routeKey(route) === 'bath:rear');
  const highRear = highPlume.routes.find(route => routeKey(route) === 'bath:rear');
  assert.ok(highRear.exposure > lowRear.exposure, `expected bath-to-rear exposure to rise: ${lowRear.exposure} vs ${highRear.exposure}`);
  assert.deepEqual(analyzeFirePlume(plan, highScenario), highPlume);
});


test('an unreachable occupant fails the household screening instead of being dropped from the margin', () => {
  const plan = ranch();
  const scenario = normalizeScenario(plan, {
    ...defaultEvacScenario(),
    exits: {
      front: { blocked: true },
      rear: { blocked: true },
      garage: { blocked: true },
    },
  });
  const result = evaluateEvacuation(plan, plan.occupants, scenario);
  assert.ok(result.unreachable > 0);
  assert.equal(result.householdTimeS, Infinity);
  assert.equal(result.marginS, -Infinity);
  assert.equal(result.score, 0);
  assert.equal(result.evacuationBand, 'fails screening');
});


test('an occupant in the fire-origin room keeps an immediate egress path with a smoke penalty', () => {
  const plan = ranch();
  const occupants = [
    { id: 'cook', label: 'Cook', room: 'kitchen', mobility: 'independent', sensory: 'none', asleep: false, helper: '' },
  ];
  const scenario = normalizeScenario(plan, {
    ...defaultEvacScenario(),
    fireOrigin: 'kitchen',
    windTowardDeg: 90,
    windSpeedMph: 0,
    smokeLevel: 'heavy',
    ventilation: 'low',
  });
  const result = evaluateEvacuation(plan, occupants, scenario);
  const cook = result.occupants[0];
  assert.ok(cook.routeInfo.selected, 'origin-room occupant should retain a modeled immediate egress route');
  assert.ok(cook.routeInfo.selected.hazard.exposure > 20);
  assert.equal(result.unreachable, 0);
});

test('sprinklers reduce even the fire-origin plume intensity factor', () => {
  const plan = ranch();
  const base = analyzeFirePlume(plan, normalizeScenario(plan, { ...defaultEvacScenario(), sprinklers: false }));
  const sprinklered = analyzeFirePlume(plan, normalizeScenario(plan, { ...defaultEvacScenario(), sprinklers: true }));
  assert.ok(sprinklered.rooms.find(room => room.id === 'kitchen').centerIntensity < base.rooms.find(room => room.id === 'kitchen').centerIntensity);
});

test('evacuation output reports limiting occupant and bounded score', () => {
  const plan = ranch();
  const result = evaluateEvacuation(plan, plan.occupants, normalizeScenario(plan, defaultEvacScenario()));
  assert.ok(result.limitingOccupant.label);
  assert.ok(result.score >= 0 && result.score <= 100);
  assert.ok(Number.isFinite(result.hazard.timeS));
});
