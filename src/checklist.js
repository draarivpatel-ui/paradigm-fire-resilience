import { HAZARD_TYPES } from './presets.js';

function priorityLabel(score) {
  if (score >= 80) return 'Do first';
  if (score >= 50) return 'Next';
  return 'Maintain';
}

export function generateChecklist({ yardPreset, yardEvaluation, evacPlan, occupants, evacEvaluation, selectedYardActions, selectedEvacActions }) {
  const items = [];
  const add = (category, text, priority, source) => {
    items.push({ category, text, priority, source, checked: false });
  };

  const zone0 = yardEvaluation.zoneScores.zone0;
  add('Defensible space', `Keep the 0 to 5 ft ember-resistant zone clear of combustible mulch, plants, firewood, furniture and stored items. Current Zone 0 score: ${zone0}.`, zone0 < 70 ? 'Do first' : 'Maintain', 'CAL FIRE Zone 0 guidance');
  add('Defensible space', 'Remove dead leaves, needles and debris from the roof, gutters, deck, porch, stairs and under the home.', yardEvaluation.structure.parts.gutterDebris > 0 ? 'Do first' : 'Maintain', 'CAL FIRE defensible space guidance');
  add('Defensible space', 'Keep grass mowed, plants spaced and dead vegetation removed across the 5 to 30 ft zone.', yardEvaluation.zoneScores.zone1 < 70 ? 'Next' : 'Maintain', 'CAL FIRE Zone 1 guidance');
  add('Defensible space', 'Reduce continuous vegetation and stored fuels across the 30 to 100 ft zone or to the property line.', yardEvaluation.zoneScores.zone2 < 70 ? 'Next' : 'Maintain', 'CAL FIRE Zone 2 guidance');

  const closeHazards = yardEvaluation.hazards.filter(hazard => hazard.gapFt < 5);
  for (const hazard of closeHazards.slice(0, 5)) {
    const type = HAZARD_TYPES[hazard.type];
    add('Synthetic yard edits', `${type.label}: ${type.mitigation}`, 'Do first', 'Synthetic scenario model');
  }

  if (yardEvaluation.structure.parts.ventMesh >= 14) {
    add('Home hardening', 'Cover vulnerable vents with 1/8 in or finer noncombustible metal mesh or use a listed wildfire-resistant vent.', 'Next', 'IBHS vent guidance');
  } else {
    add('Home hardening', 'Check vent screens for damage and accumulated debris before elevated fire weather.', 'Maintain', 'IBHS vent guidance');
  }
  if (yardEvaluation.structure.parts.attachedWoodFence > 0) {
    add('Home hardening', 'Break the attached wood fence flame path near the home with a noncombustible section.', 'Next', 'IBHS home mitigation guidance');
  }

  add('Smoke alarms', 'Install smoke alarms inside every sleeping room, outside sleeping areas and on every level. Interconnect them when possible.', evacEvaluation.scenario.alarmCoverage === 'full' ? 'Maintain' : 'Do first', 'NFPA and USFA alarm guidance');
  if (occupants.some(occupant => occupant.sensory === 'hearing')) {
    add('Accessible alerting', 'Provide strobe, bed-shaker or low-frequency alert devices for household members who are deaf or hard of hearing.', evacEvaluation.scenario.visualAlerts ? 'Maintain' : 'Do first', 'NFPA disability safety guidance');
  }
  add('Escape routes', 'Identify two ways out of every room and keep each route clear and easy to open.', evacEvaluation.redundancyPercent >= 100 ? 'Maintain' : 'Do first', 'NFPA escape planning guidance');
  add('Accessible evacuation', 'Check that wheelchair, walker and cane users can pass through the chosen exit doors without stairs unless a safe assisted plan exists.', evacEvaluation.unreachable > 0 ? 'Do first' : 'Maintain', 'USFA disability fire safety guidance');
  add('Assistance roles', 'Write down who helps each child, older adult or person with a disability, then practice that role with a backup helper.', evacEvaluation.missingHelp > 0 ? 'Do first' : 'Maintain', 'Ready.gov household planning guidance');
  add('Practice', 'Practice getting low, leaving quickly and meeting outside. Practice at least twice a year and do not go back inside.', 'Maintain', 'Ready.gov escape plan guidance');
  add('Meeting place', 'Choose an outdoor meeting place a safe distance from the home and write it here: ______________________________', 'Do first', 'NFPA escape planning guidance');
  add('Emergency contact', 'Write the local emergency number and one out-of-area contact here: ______________________________', 'Do first', 'Ready.gov family communication guidance');

  const selected = new Set([...(selectedYardActions || []), ...(selectedEvacActions || [])]);
  if (selected.size) {
    add('Selected mitigation bundle', `Complete the ${selected.size} modeled actions before fire weather or the next household drill.`, priorityLabel(60), 'EmberReady counterfactual model');
  }

  return {
    title: 'Household fire readiness checklist',
    generatedFrom: 'Synthetic EmberReady scenario',
    items,
    groups: [...new Set(items.map(item => item.category))],
    blanks: [
      'Outdoor meeting place',
      'Local emergency number',
      'Out-of-area contact',
      'Assigned helpers and backup helpers',
      'Next practice drill date',
    ],
  };
}
