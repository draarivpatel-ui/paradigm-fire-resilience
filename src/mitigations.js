import { HAZARD_TYPES } from './presets.js';
import { cloneState, compareYardStates, evaluateYard } from './risk-model.js';
import { gapToHouse, round } from './geometry.js';

function hazardsInZone0(state) {
  return state.hazards.filter(hazard => {
    const type = HAZARD_TYPES[hazard.type];
    return type && gapToHouse(state.house, { ...hazard, radius: hazard.radius ?? type.radius }) < 5;
  });
}

function countType(state, typeName) {
  return state.hazards.filter(hazard => hazard.type === typeName).length;
}

export const YARD_ACTIONS = [
  {
    id: 'clear-zone0',
    label: 'Clear all combustibles from Zone 0',
    effort: 'Remove or relocate items within 5 ft of walls, deck edges and stairs.',
    applies: state => hazardsInZone0(state).length > 0,
    estimate: state => {
      const n = hazardsInZone0(state).length;
      return { costUsd: 35 + n * 22, minutes: 35 + n * 24 };
    },
    apply: draft => {
      const remove = new Set(hazardsInZone0(draft).map(hazard => hazard.id));
      draft.hazards = draft.hazards.filter(hazard => !remove.has(hazard.id));
    },
  },
  {
    id: 'replace-mulch',
    label: 'Replace wood mulch with mineral mulch',
    effort: 'Use gravel, pavers or bare soil where embers can collect near structures.',
    applies: state => countType(state, 'combustibleMulch') > 0,
    estimate: state => {
      const n = countType(state, 'combustibleMulch');
      return { costUsd: 70 + n * 55, minutes: 60 + n * 45 };
    },
    apply: draft => {
      draft.hazards = draft.hazards.filter(hazard => hazard.type !== 'combustibleMulch');
    },
  },
  {
    id: 'relocate-woodpile',
    label: 'Relocate firewood to Zone 2',
    effort: 'Move firewood and lumber at least 30 ft from structures when parcel depth allows.',
    applies: state => countType(state, 'woodpile') > 0,
    estimate: state => ({ costUsd: 20 + countType(state, 'woodpile') * 8, minutes: 35 + countType(state, 'woodpile') * 30 }),
    apply: draft => {
      for (const hazard of draft.hazards) {
        if (hazard.type !== 'woodpile') continue;
        hazard.x = Math.max(8, draft.lot.width - 12);
        hazard.y = Math.max(8, 12);
        hazard.rotation = 0;
      }
    },
  },
  {
    id: 'thin-ladder-fuels',
    label: 'Thin shrubs and prune ladder fuels',
    effort: 'Separate shrubs, prune low limbs and remove dead material so surface fire cannot climb.',
    applies: state => state.hazards.some(hazard => ['shrub', 'treeCanopy'].includes(hazard.type) && !hazard.treated),
    estimate: state => {
      const n = state.hazards.filter(hazard => ['shrub', 'treeCanopy'].includes(hazard.type) && !hazard.treated).length;
      return { costUsd: 80 + n * 48, minutes: 90 + n * 45 };
    },
    apply: draft => {
      for (const hazard of draft.hazards) {
        if (['shrub', 'treeCanopy'].includes(hazard.type)) hazard.treated = true;
      }
    },
  },
  {
    id: 'clean-gutters',
    label: 'Clean roof, gutter and deck litter',
    effort: 'Remove leaves and needles where wind-driven embers accumulate.',
    applies: state => state.home.gutterDebris || countType(state, 'leafLitter') > 0,
    estimate: state => ({ costUsd: 45 + countType(state, 'leafLitter') * 18, minutes: 60 + countType(state, 'leafLitter') * 25 }),
    apply: draft => {
      draft.home.gutterDebris = false;
      draft.hazards = draft.hazards.filter(hazard => hazard.type !== 'leafLitter');
    },
  },
  {
    id: 'install-vent-mesh',
    label: 'Install 1/8 in noncombustible vent mesh',
    effort: 'Cover vulnerable vents with corrosion-resistant metal mesh sized to limit ember entry.',
    applies: state => !['eighthInch', 'resistant'].includes(state.home.ventMesh),
    estimate: () => ({ costUsd: 180, minutes: 150 }),
    apply: draft => {
      draft.home.ventMesh = 'eighthInch';
    },
  },
  {
    id: 'fence-break',
    label: 'Break the attached wood fence flame path',
    effort: 'Replace the final fence section near the home with metal or masonry and detach continuous fuel.',
    applies: state => state.home.attachedWoodFence || countType(state, 'woodFence') > 0,
    estimate: state => ({ costUsd: 140 + countType(state, 'woodFence') * 55, minutes: 120 + countType(state, 'woodFence') * 45 }),
    apply: draft => {
      draft.home.attachedWoodFence = false;
      draft.hazards = draft.hazards.filter(hazard => {
        if (hazard.type !== 'woodFence') return true;
        const type = HAZARD_TYPES[hazard.type];
        return gapToHouse(draft.house, { ...hazard, radius: hazard.radius ?? type.radius }) >= 8;
      });
    },
  },
  {
    id: 'irrigate-zone1',
    label: 'Create a lean, clean and green Zone 1',
    effort: 'Mow dry grass, water appropriate plants and remove dead vegetation within 30 ft.',
    applies: state => state.environment.fuelMoisturePercent < 55 || countType(state, 'dryGrass') > 0,
    estimate: state => ({ costUsd: 60 + countType(state, 'dryGrass') * 20, minutes: 80 + countType(state, 'dryGrass') * 30 }),
    apply: draft => {
      draft.environment.fuelMoisturePercent = Math.max(58, draft.environment.fuelMoisturePercent);
      for (const hazard of draft.hazards) {
        if (hazard.type === 'dryGrass') hazard.treated = true;
      }
    },
  },
];

export function applyYardActions(preset, actionIds) {
  const draft = cloneState(preset);
  const applied = [];
  for (const id of actionIds) {
    const action = YARD_ACTIONS.find(item => item.id === id);
    if (!action) throw new Error(`unknown yard action: ${id}`);
    if (!action.applies(draft)) continue;
    action.apply(draft);
    applied.push(action);
  }
  return { preset: draft, applied };
}

export function evaluateYardActions(preset, actionIds) {
  const { preset: mitigated, applied } = applyYardActions(preset, actionIds);
  const comparison = compareYardStates(preset, mitigated);
  const costs = applied.reduce((sum, action) => {
    const estimate = action.estimate(preset);
    sum.costUsd += estimate.costUsd;
    sum.minutes += estimate.minutes;
    return sum;
  }, { costUsd: 0, minutes: 0 });
  return {
    ...comparison,
    mitigated,
    applied: applied.map(action => ({ id: action.id, label: action.label, ...action.estimate(preset) })),
    costUsd: costs.costUsd,
    minutes: costs.minutes,
    costPerRiskPoint: comparison.riskReductionPoints <= 0 ? Infinity : round(costs.costUsd / comparison.riskReductionPoints, 2),
    minutesPerRiskPoint: comparison.riskReductionPoints <= 0 ? Infinity : round(costs.minutes / comparison.riskReductionPoints, 1),
  };
}

export function rankYardActions(preset) {
  return YARD_ACTIONS
    .filter(action => action.applies(preset))
    .map(action => {
      const result = evaluateYardActions(preset, [action.id]);
      const estimate = action.estimate(preset);
      return {
        id: action.id,
        label: action.label,
        effort: action.effort,
        costUsd: estimate.costUsd,
        minutes: estimate.minutes,
        riskReductionPoints: result.riskReductionPoints,
        clearanceGainPoints: result.clearanceGainPoints,
        efficiency: result.riskReductionPoints <= 0 ? 0 : round(result.riskReductionPoints / Math.max(1, estimate.minutes / 60), 2),
      };
    })
    .sort((a, b) => b.riskReductionPoints - a.riskReductionPoints || b.efficiency - a.efficiency);
}
