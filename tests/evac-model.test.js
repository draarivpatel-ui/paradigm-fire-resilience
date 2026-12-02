import test from 'node:test';
import assert from 'node:assert/strict';
import { FLOORPLAN_PRESETS } from '../src/presets.js';
import {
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
  const livingCenter = { x: 24 + 15 / 2, y: 13 + 14 / 2 };
  const bedroomCenter = { x: 9 + 12 / 2, y: 8 + 10 / 2 };
  const pathFt = Math.hypot(livingCenter.x - bedroomCenter.x, livingCenter.y - bedroomCenter.y) * 1.28 + 4;
  const expectedDelayS = (pathFt * 0.3048) / 1.2;
  assert.ok(Math.abs(dependent.assistanceDelayS - expectedDelayS) < 0.11, `expected ${expectedDelayS}, got ${dependent.assistanceDelayS}`);
});

test('evacuation output reports limiting occupant and bounded score', () => {
  const plan = ranch();
  const result = evaluateEvacuation(plan, plan.occupants, normalizeScenario(plan, defaultEvacScenario()));
  assert.ok(result.limitingOccupant.label);
  assert.ok(result.score >= 0 && result.score <= 100);
  assert.ok(Number.isFinite(result.hazard.timeS));
});
