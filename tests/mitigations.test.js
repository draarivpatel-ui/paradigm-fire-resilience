import test from 'node:test';
import assert from 'node:assert/strict';
import { YARD_PRESETS } from '../src/presets.js';
import { cloneState, evaluateYard } from '../src/risk-model.js';
import { applyYardActions, evaluateYardActions, rankYardActions, YARD_ACTIONS } from '../src/mitigations.js';

test('clear-zone0 removes only close combustibles without mutating the input', () => {
  const original = cloneState(YARD_PRESETS.suburbanEdge);
  const beforeCount = original.hazards.length;
  const { preset, applied } = applyYardActions(original, ['clear-zone0']);
  assert.equal(applied.length, 1);
  assert.equal(original.hazards.length, beforeCount);
  assert.ok(preset.hazards.length < beforeCount);
  assert.ok(evaluateYard(preset).zoneScores.zone0 > 0);
});

test('vent mesh action lowers structural vulnerability', () => {
  const result = evaluateYardActions(YARD_PRESETS.ruralSlope, ['install-vent-mesh']);
  assert.ok(result.after.structure.score < result.before.structure.score);
  assert.ok(result.riskReductionPoints > 0);
});

test('woodpile relocation increases its distance from the home', () => {
  const before = evaluateYard(YARD_PRESETS.suburbanEdge).hazards.find(h => h.type === 'woodpile');
  const { preset } = applyYardActions(YARD_PRESETS.suburbanEdge, ['relocate-woodpile']);
  const after = evaluateYard(preset).hazards.find(h => h.type === 'woodpile');
  assert.ok(after.gapFt > before.gapFt);
});

test('ranked actions are sorted by modeled risk reduction', () => {
  const ranked = rankYardActions(YARD_PRESETS.suburbanEdge);
  assert.ok(ranked.length >= 4);
  for (let i = 1; i < ranked.length; i += 1) {
    assert.ok(ranked[i - 1].riskReductionPoints >= ranked[i].riskReductionPoints);
  }
  assert.equal(ranked[0].id, 'clear-zone0');
});

test('combined action evaluation reports finite cost, time and comparison metrics', () => {
  const result = evaluateYardActions(YARD_PRESETS.suburbanEdge, ['clear-zone0', 'replace-mulch', 'install-vent-mesh', 'clean-gutters']);
  assert.ok(Number.isFinite(result.costUsd));
  assert.ok(Number.isFinite(result.minutes));
  assert.ok(result.riskReductionPoints > 20);
  assert.ok(result.clearanceGainPoints > 20);
  assert.ok(result.applied.length >= 3);
});

test('unknown actions fail loudly', () => {
  assert.throws(() => applyYardActions(YARD_PRESETS.suburbanEdge, ['not-real']), /unknown yard action/);
  assert.equal(YARD_ACTIONS.some(action => action.id === 'clear-zone0'), true);
});
