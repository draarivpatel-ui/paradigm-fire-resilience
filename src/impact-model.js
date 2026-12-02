import { cloneState } from './risk-model.js';
import { evaluateYardActions } from './mitigations.js';
import { evaluateEvacActions, evaluateEvacuation, normalizeScenario } from './evac-model.js';
import { round } from './geometry.js';

export function buildImpactModel({ yardPreset, floorPlan, occupants, evacScenario, yardActionIds, evacActionIds, households = 1 }) {
  const yard = evaluateYardActions(yardPreset, yardActionIds);
  const normalizedScenario = normalizeScenario(floorPlan, evacScenario);
  const evac = evaluateEvacActions(floorPlan, occupants, normalizedScenario, evacActionIds);
  const totalCost = yard.costUsd + evac.costUsd;
  const totalMinutes = yard.minutes + evac.minutes;
  const protectedScoreBefore = round((100 - yard.before.riskIndex) * 0.48 + evac.before.score * 0.52, 1);
  const protectedScoreAfter = round((100 - yard.after.riskIndex) * 0.48 + evac.after.score * 0.52, 1);
  const scoreGain = round(protectedScoreAfter - protectedScoreBefore, 1);
  const householdCount = Math.max(1, Number(households) || 1);

  return {
    yard,
    evac,
    protectedScoreBefore,
    protectedScoreAfter,
    scoreGain,
    totalCostUsd: totalCost,
    totalMinutes,
    households: householdCount,
    community: {
      households: householdCount,
      modeledHouseholdsImproved: scoreGain > 0 ? householdCount : 0,
      aggregateMarginGainS: round(Math.max(0, evac.marginGainS) * householdCount, 1),
      aggregateRiskPointReduction: round(Math.max(0, yard.riskReductionPoints) * householdCount, 1),
    },
    efficiency: {
      riskPointsPer100Usd: totalCost === 0 ? Infinity : round((yard.riskReductionPoints / totalCost) * 100, 2),
      marginSecondsPer100Usd: totalCost === 0 ? Infinity : round((Math.max(0, evac.marginGainS) / totalCost) * 100, 1),
      scoreGainPerHour: totalMinutes === 0 ? Infinity : round(scoreGain / (totalMinutes / 60), 2),
    },
    interpretation: buildInterpretation({ yard, evac, scoreGain, totalCost, totalMinutes }),
  };
}

function buildInterpretation({ yard, evac, scoreGain, totalCost, totalMinutes }) {
  const parts = [];
  if (yard.riskReductionPoints > 0) {
    parts.push(`Modeled ignition exposure falls by ${yard.riskReductionPoints} points on the 0 to 100 screening index.`);
  } else {
    parts.push('Selected yard actions do not lower the modeled ignition exposure in this preset.');
  }
  if (Number.isFinite(evac.marginGainS) && evac.marginGainS > 0) {
    parts.push(`Modeled evacuation margin improves by ${evac.marginGainS} seconds.`);
  } else if (evac.timeReductionS > 0) {
    parts.push(`Modeled household escape time falls by ${evac.timeReductionS} seconds.`);
  } else {
    parts.push('Selected evacuation actions do not change the modeled limiting path.');
  }
  parts.push(`Combined implementation estimate is $${totalCost} and ${Math.round(totalMinutes)} minutes for one fictional household.`);
  parts.push(`Combined preparedness score gain is ${scoreGain} points. These are counterfactual planning estimates, not measured outcomes.`);
  return parts;
}

export function sensitivityAnalysis({ yardPreset, floorPlan, occupants, evacScenario }) {
  const windRows = [8, 18, 28, 38].map(windSpeedMph => {
    const copy = cloneState(yardPreset);
    copy.environment.windSpeedMph = windSpeedMph;
    const evaluation = evaluateYardActions(copy, []);
    return { label: `${windSpeedMph} mph wind`, value: evaluation.before.riskIndex };
  });
  const moistureRows = [15, 30, 50, 75].map(fuelMoisturePercent => {
    const copy = cloneState(yardPreset);
    copy.environment.fuelMoisturePercent = fuelMoisturePercent;
    const evaluation = evaluateYardActions(copy, []);
    return { label: `${fuelMoisturePercent} percent fuel moisture`, value: evaluation.before.riskIndex };
  });
  const growthRows = ['slow', 'medium', 'fast', 'ultraFast'].map(growth => {
    const scenario = normalizeScenario(floorPlan, { ...evacScenario, growth });
    const evaluation = evaluateEvacuation(floorPlan, occupants, scenario);
    return { label: growth, value: evaluation.marginS, householdTimeS: evaluation.householdTimeS };
  });
  const alarmRows = ['full', 'partial', 'none'].map(alarmCoverage => {
    const scenario = normalizeScenario(floorPlan, { ...evacScenario, alarmCoverage });
    const evaluation = evaluateEvacuation(floorPlan, occupants, scenario);
    return { label: alarmCoverage, value: evaluation.marginS, householdTimeS: evaluation.householdTimeS };
  });
  return { windRows, moistureRows, growthRows, alarmRows };
}

export function defaultActionSelection(yardRecommendations, plan, occupants, scenario) {
  const yardIds = yardRecommendations.slice(0, 3).map(action => action.id);
  const evacIds = [];
  if (scenario.alarmCoverage !== 'full' || !scenario.interconnected) evacIds.push('interconnected-alarms');
  if (!scenario.visualAlerts && occupants.some(occupant => occupant.sensory === 'hearing')) evacIds.push('visual-alert-devices');
  if ((plan.exits || []).some(exit => exit.blocked)) evacIds.push('clear-exits');
  if (!scenario.practiced) evacIds.push('practice-plan');
  return { yardIds, evacIds };
}
