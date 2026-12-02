import test from 'node:test';
import assert from 'node:assert/strict';
import { FLOORPLAN_PRESETS, YARD_PRESETS } from '../src/presets.js';
import { cloneState, evaluateYard } from '../src/risk-model.js';
import { rankYardActions } from '../src/mitigations.js';
import { defaultEvacScenario, evaluateEvacuation, normalizeScenario } from '../src/evac-model.js';
import { buildImpactModel, defaultActionSelection, sensitivityAnalysis } from '../src/impact-model.js';
import { generateChecklist } from '../src/checklist.js';

function fixture() {
  const yardPreset = cloneState(YARD_PRESETS.suburbanEdge);
  const floorPlan = cloneState(FLOORPLAN_PRESETS.accessibleRanch);
  const occupants = cloneState(floorPlan.occupants);
  const evacScenario = normalizeScenario(floorPlan, defaultEvacScenario());
  return { yardPreset, floorPlan, occupants, evacScenario };
}

test('impact model combines yard and evacuation counterfactuals', () => {
  const input = fixture();
  const selection = defaultActionSelection(rankYardActions(input.yardPreset), input.floorPlan, input.occupants, input.evacScenario);
  const model = buildImpactModel({ ...input, yardActionIds: selection.yardIds, evacActionIds: selection.evacIds, households: 10 });
  assert.ok(model.yard.riskReductionPoints > 0);
  assert.ok(model.totalCostUsd >= 0);
  assert.equal(model.community.households, 10);
  assert.ok(model.protectedScoreAfter >= model.protectedScoreBefore);
  assert.equal(model.interpretation.length >= 3, true);
});

test('sensitivity analysis returns four complete dimensions', () => {
  const input = fixture();
  const result = sensitivityAnalysis(input);
  assert.equal(result.windRows.length, 4);
  assert.equal(result.moistureRows.length, 4);
  assert.equal(result.growthRows.length, 4);
  assert.equal(result.alarmRows.length, 3);
});

test('checklist includes zone, alarm, accessible evacuation and household blank items', () => {
  const input = fixture();
  const yardEvaluation = evaluateYard(input.yardPreset);
  const evacEvaluation = evaluateEvacuation(input.floorPlan, input.occupants, input.evacScenario);
  const checklist = generateChecklist({
    yardPreset: input.yardPreset,
    yardEvaluation,
    evacPlan: input.floorPlan,
    occupants: input.occupants,
    evacEvaluation,
    selectedYardActions: ['clear-zone0'],
    selectedEvacActions: ['practice-plan'],
  });
  const text = checklist.items.map(item => item.text).join('\n');
  assert.ok(checklist.items.length >= 15);
  assert.match(text, /0 to 5 ft/);
  assert.match(text, /smoke alarms/i);
  assert.match(text, /wheelchair, walker and cane users/i);
  assert.ok(checklist.blanks.includes('Outdoor meeting place'));
});

test('zero hazard synthetic yard scores lower than the fuel-heavy default', () => {
  const input = fixture();
  input.yardPreset.hazards = [];
  input.yardPreset.home = { roofClass: 'classA', ventMesh: 'resistant', gutterDebris: false, attachedWoodFence: false, exteriorSprinklers: false };
  const clean = evaluateYard(input.yardPreset);
  const standard = evaluateYard(YARD_PRESETS.suburbanEdge);
  assert.ok(clean.riskIndex < standard.riskIndex);
  assert.ok(clean.clearanceScore >= 99);
});
