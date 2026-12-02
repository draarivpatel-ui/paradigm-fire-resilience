import test from 'node:test';
import assert from 'node:assert/strict';
import { HAZARD_TYPES, YARD_PRESETS } from '../src/presets.js';
import { cloneState, evaluateYard, MODEL_EQUATIONS, riskWithoutHazard, structuralVulnerability } from '../src/risk-model.js';

function preset() {
  return cloneState(YARD_PRESETS.suburbanEdge);
}

test('yard evaluation returns bounded deterministic scores', () => {
  const first = evaluateYard(preset());
  const second = evaluateYard(preset());
  assert.deepEqual(first, second);
  for (const value of [first.riskIndex, first.exposureScore, first.clearanceScore, first.structure.score]) {
    assert.ok(value >= 0 && value <= 100, `${value} out of range`);
  }
  assert.equal(first.hazards.length, preset().hazards.length);
});

test('Zone 0 fuel has higher exposure than the same fuel moved farther away', () => {
  const near = preset();
  const target = near.hazards.find(h => h.type === 'combustibleMulch');
  const far = preset();
  const moved = far.hazards.find(h => h.type === 'combustibleMulch');
  moved.x = 125;
  moved.y = 15;
  const nearItem = evaluateYard(near).hazards.find(h => h.id === target.id);
  const farItem = evaluateYard(far).hazards.find(h => h.id === target.id);
  assert.equal(nearItem.zone, 'zone0');
  assert.ok(farItem.gapFt > nearItem.gapFt);
  assert.ok(nearItem.exposure > farItem.exposure);
});

test('higher wind aligned with the hazard increases modeled risk', () => {
  const calm = preset();
  calm.environment.windSpeedMph = 4;
  const windy = preset();
  windy.environment.windSpeedMph = 38;
  assert.ok(evaluateYard(windy).riskIndex > evaluateYard(calm).riskIndex);
});

test('higher fuel moisture lowers modeled risk', () => {
  const dry = preset();
  dry.environment.fuelMoisturePercent = 12;
  const moist = preset();
  moist.environment.fuelMoisturePercent = 80;
  assert.ok(evaluateYard(moist).riskIndex < evaluateYard(dry).riskIndex);
});

test('structural vulnerability ordering reflects vent, roof, gutter and fence hardening', () => {
  const vulnerable = structuralVulnerability({ roofClass: 'combustible', ventMesh: 'none', gutterDebris: true, attachedWoodFence: true });
  const hardened = structuralVulnerability({ roofClass: 'classA', ventMesh: 'resistant', gutterDebris: false, attachedWoodFence: false });
  assert.equal(hardened.score, 0);
  assert.ok(vulnerable.score > 80);
});

test('removing the largest fuel driver lowers risk and exposure', () => {
  const before = evaluateYard(preset());
  const driver = before.drivers[0];
  const after = riskWithoutHazard(preset(), driver.id);
  assert.ok(after.riskIndex < before.riskIndex);
  assert.ok(after.fuelExposure < before.fuelExposure);
});

test('model equations disclose both ember and radiant proxies', () => {
  const text = MODEL_EQUATIONS.join('\n');
  assert.match(text, /Ember transport factor/);
  assert.match(text, /Radiant exposure proxy/);
  assert.match(text, /Ignition risk index/);
});

test('all preset hazard types are known and synthetic presets are non-empty', () => {
  for (const item of Object.values(YARD_PRESETS)) {
    assert.ok(item.hazards.length >= 5);
    for (const hazard of item.hazards) assert.ok(HAZARD_TYPES[hazard.type], hazard.type);
  }
});
