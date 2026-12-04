import { FIRE_GROWTH, FLOORPLAN_PRESETS, HAZARD_TYPES, MOBILITY_PROFILES, YARD_PRESETS } from './presets.js';
import { clamp, formatSeconds, normalizeDeg, round } from './geometry.js';
import { cloneState, evaluateYard, MODEL_EQUATIONS } from './risk-model.js';
import { evaluateYardActions, rankYardActions, YARD_ACTIONS } from './mitigations.js';
import {
  ALARM_COVERAGE,
  applyEvacActions,
  defaultEvacScenario,
  EVAC_ACTIONS,
  evaluateEvacuation,
  normalizeScenario,
  SMOKE_LEVELS,
} from './evac-model.js';
import { buildImpactModel, defaultActionSelection, sensitivityAnalysis } from './impact-model.js';
import { generateChecklist } from './checklist.js';
import { attachYardPointer, createYardRenderer } from './yard-canvas.js';
import { renderFloorplan } from './floorplan-canvas.js';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

function node(tag, options = {}, text = '') {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'style') Object.assign(el.style, value);
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  if (text !== '') el.textContent = text;
  return el;
}

function clear(el) {
  if (el.contains(document.activeElement)) document.activeElement.blur();
  el.replaceChildren();
}

function money(value) {
  if (!Number.isFinite(value)) return 'not applicable';
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

function minutes(value) {
  if (!Number.isFinite(value)) return 'not applicable';
  if (value < 60) return `${Math.round(value)} min`;
  return `${(value / 60).toFixed(1)} hr`;
}

function percentScoreClass(value) {
  if (value < 40) return 'low';
  if (value < 75) return 'mid';
  return '';
}

function announce(message) {
  $('#live-region').textContent = message;
}

function defaultState() {
  const yard = cloneState(YARD_PRESETS.suburbanEdge);
  const floorPlan = cloneState(FLOORPLAN_PRESETS.accessibleRanch);
  const occupants = cloneState(floorPlan.occupants);
  const evacScenario = normalizeScenario(floorPlan, defaultEvacScenario());
  const initialSelection = defaultActionSelection(rankYardActions(yard), floorPlan, occupants, evacScenario);
  return {
    yardPresetKey: 'suburbanEdge',
    yard,
    floorPlanKey: 'accessibleRanch',
    floorPlan,
    occupants,
    evacScenario,
    selectedHazardId: yard.hazards[0]?.id || null,
    selectedOccupantId: occupants[0]?.id || null,
    selectedYardActions: initialSelection.yardIds,
    selectedEvacActions: initialSelection.evacIds,
    householdCount: 25,
    activeTab: 'yard',
  };
}

const state = defaultState();
const yardRenderer = createYardRenderer($('#yard-canvas'));

function selectedHazard() {
  return state.yard.hazards.find(hazard => hazard.id === state.selectedHazardId) || null;
}

function fillSelect(select, entries, current) {
  clear(select);
  for (const { value, label } of entries) {
    select.appendChild(node('option', { value, selected: value === current }, label));
  }
}

function setupStaticControls() {
  fillSelect($('#yard-preset'), Object.values(YARD_PRESETS).map(preset => ({ value: preset.id, label: preset.label })), state.yardPresetKey);
  fillSelect($('#floorplan-preset'), Object.values(FLOORPLAN_PRESETS).map(plan => ({ value: plan.id, label: plan.label })), state.floorPlanKey);
  fillSelect($('#hazard-type'), Object.entries(HAZARD_TYPES).map(([value, type]) => ({ value, label: type.label })), selectedHazard()?.type || 'dryGrass');
  fillSelect($('#new-hazard-type'), Object.entries(HAZARD_TYPES).map(([value, type]) => ({ value, label: type.label })), 'dryGrass');
  fillSelect($('#fire-growth'), Object.entries(FIRE_GROWTH).map(([value, growth]) => ({ value, label: growth.label })), state.evacScenario.growth);
  fillSelect($('#smoke-level'), Object.entries(SMOKE_LEVELS).map(([value, level]) => ({ value, label: level.label })), state.evacScenario.smokeLevel);
  fillSelect($('#alarm-coverage'), Object.entries(ALARM_COVERAGE).map(([value, coverage]) => ({ value, label: coverage.label })), state.evacScenario.alarmCoverage);
  fillSelect($('#new-occ-mobility'), Object.entries(MOBILITY_PROFILES).map(([value, profile]) => ({ value, label: profile.label })), 'independent');
  renderFireOriginSelect();
}

function renderFireOriginSelect() {
  fillSelect($('#fire-origin'), state.floorPlan.rooms.map(room => ({ value: room.id, label: room.label })), state.evacScenario.fireOrigin);
}

function zoneDriver(evaluation, zoneId) {
  const hazard = evaluation.hazards
    .filter(item => item.zone === zoneId)
    .sort((a, b) => b.exposure - a.exposure)[0];
  return hazard ? `${hazard.label}, ${hazard.gapFt} ft gap` : 'No modeled fuel object';
}

function renderRiskSummary(evaluation) {
  const target = $('#risk-summary');
  clear(target);
  const number = node('div', { class: 'risk-number' });
  number.append(document.createTextNode(String(Math.round(evaluation.riskIndex))));
  number.appendChild(node('small', {}, ' / 100'));
  target.appendChild(number);
  const subgrid = node('div', { class: 'risk-subgrid' });
  for (const [value, label] of [
    [evaluation.exposureScore, 'fuel exposure'],
    [evaluation.structure.score, 'structure vulnerability'],
    [evaluation.clearanceScore, 'clearance score'],
  ]) {
    const cell = node('div');
    cell.appendChild(node('strong', {}, String(value)));
    cell.appendChild(node('span', {}, label));
    subgrid.appendChild(cell);
  }
  target.appendChild(subgrid);
  $('#risk-meter').style.width = `${clamp(evaluation.riskIndex, 0, 100)}%`;
  const band = $('#risk-band');
  band.textContent = `${evaluation.riskBand} screening risk. This index is comparative, not a probability.`;
  band.className = `risk-band ${evaluation.riskBand}`;
}

function renderModelEquations() {
  const target = $('#model-equations');
  clear(target);
  const list = node('ol');
  for (const equation of MODEL_EQUATIONS) list.appendChild(node('li', {}, equation));
  target.appendChild(list);
  target.appendChild(node('p', {}, 'References informing the proxy include CAL FIRE defensible-space zone guidance, IBHS ember and vent mitigation guidance, NIST t-squared fire growth documentation, NFPA escape planning guidance and NIST evacuation mobility research.'));
}

function renderZoneTable(evaluation) {
  const tbody = $('#zone-table tbody');
  clear(tbody);
  const rows = [
    ['zone0', 'Zone 0', '0 to 5 ft'],
    ['zone1', 'Zone 1', '5 to 30 ft'],
    ['zone2', 'Zone 2', '30 to 100 ft'],
  ];
  for (const [id, label, range] of rows) {
    const tr = node('tr');
    tr.appendChild(node('th', { scope: 'row' }, label));
    tr.appendChild(node('td', {}, range));
    const score = evaluation.zoneScores[id];
    const pill = node('span', { class: `score-pill ${percentScoreClass(score)}` }, String(score));
    const td = node('td');
    td.appendChild(pill);
    tr.appendChild(td);
    tr.appendChild(node('td', {}, zoneDriver(evaluation, id)));
    tbody.appendChild(tr);
  }
}

function renderHazardInspector(evaluation) {
  const hazard = selectedHazard();
  const summary = $('#selected-hazard-summary');
  clear(summary);
  const form = $('#hazard-form');
  for (const input of form.querySelectorAll('input,select,button')) input.disabled = !hazard;
  if (!hazard) {
    summary.textContent = 'No hazard selected. Add a synthetic object or select one on the map.';
    return;
  }
  const analysis = evaluation.hazards.find(item => item.id === hazard.id);
  const type = HAZARD_TYPES[hazard.type];
  summary.textContent = `${type.label}: ${analysis.zoneLabel} (${analysis.zoneRange}), ${analysis.gapFt} ft from the structure edge, exposure contribution ${analysis.exposure}.`;
  $('#hazard-type').value = hazard.type;
  $('#hazard-x').value = round(hazard.x, 1);
  $('#hazard-x').max = state.yard.lot.width;
  $('#hazard-y').value = round(hazard.y, 1);
  $('#hazard-y').max = state.yard.lot.depth;
  $('#hazard-rotation').value = hazard.rotation || 0;
  $('#hazard-moisture').value = hazard.moisturePercent ?? '';
}

function renderYardActions(evaluation) {
  const target = $('#yard-actions');
  clear(target);
  const ranked = rankYardActions(state.yard);
  if (!ranked.length) {
    target.appendChild(node('p', {}, 'No additional yard action changes this synthetic scenario. Maintain current clearance.'));
    return;
  }
  const list = node('ul', { class: 'action-list' });
  for (const action of ranked) {
    const item = node('li', { class: 'action-item' });
    const checkbox = node('input', {
      type: 'checkbox',
      checked: state.selectedYardActions.includes(action.id),
      id: `yard-action-${action.id}`,
      dataset: { yardAction: action.id },
      'aria-label': action.label,
    });
    const wrap = node('div');
    wrap.appendChild(node('strong', {}, action.label));
    wrap.appendChild(node('span', {}, action.effort));
    const meta = node('div', { class: 'action-meta' });
    meta.appendChild(node('span', {}, `risk down ${action.riskReductionPoints} points`));
    meta.appendChild(node('span', {}, money(action.costUsd)));
    meta.appendChild(node('span', {}, minutes(action.minutes)));
    meta.appendChild(node('span', {}, `${action.efficiency} points per hour`));
    wrap.appendChild(meta);
    item.appendChild(checkbox);
    item.appendChild(wrap);
    list.appendChild(item);
  }
  target.appendChild(list);
  target.querySelectorAll('[data-yard-action]').forEach(input => {
    input.addEventListener('change', () => {
      const id = input.dataset.yardAction;
      state.selectedYardActions = input.checked
        ? [...new Set([...state.selectedYardActions, id])]
        : state.selectedYardActions.filter(item => item !== id);
      renderImpactAndChecklist();
    });
  });
}

function renderYard() {
  const evaluation = evaluateYard(state.yard);
  renderRiskSummary(evaluation);
  renderModelEquations();
  renderZoneTable(evaluation);
  renderHazardInspector(evaluation);
  renderYardActions(evaluation);
  yardRenderer.render(state.yard, evaluation, state.selectedHazardId);
  return evaluation;
}

function updateHazardFromForm() {
  const hazard = selectedHazard();
  if (!hazard) return;
  hazard.type = $('#hazard-type').value;
  hazard.x = clamp(Number($('#hazard-x').value) || 0, 0, state.yard.lot.width);
  hazard.y = clamp(Number($('#hazard-y').value) || 0, 0, state.yard.lot.depth);
  hazard.rotation = clamp(Number($('#hazard-rotation').value) || 0, -180, 180);
  const moistureValue = $('#hazard-moisture').value.trim();
  if (moistureValue === '') delete hazard.moisturePercent;
  else hazard.moisturePercent = clamp(Number(moistureValue), 1, 100);
  renderYard();
  renderImpactAndChecklist();
}

function renderScenarioControls() {
  const env = state.yard.environment;
  state.evacScenario.windSpeedMph = env.windSpeedMph;
  state.evacScenario.windTowardDeg = env.windTowardDeg;
  $('#smoke-wind-speed').value = env.windSpeedMph;
  $('#smoke-wind-speed').setAttribute('aria-valuetext', `${env.windSpeedMph} mph`);
  $('#smoke-wind-speed-out').textContent = ` ${env.windSpeedMph} mph`;
  $('#smoke-wind-direction').value = env.windTowardDeg;
  $('#wind-speed').value = env.windSpeedMph;
  $('#wind-speed-out').textContent = ` ${env.windSpeedMph} mph`;
  $('#wind-direction').value = env.windTowardDeg;
  $('#slope-percent').value = env.slopePercent;
  $('#slope-out').textContent = ` ${env.slopePercent}%`;
  $('#fuel-moisture').value = env.fuelMoisturePercent;
  $('#moisture-out').textContent = ` ${env.fuelMoisturePercent}%`;
}

function attachYardEvents() {
  attachYardPointer($('#yard-canvas'), yardRenderer, () => state.yard, {
    onSelect(id) {
      state.selectedHazardId = id;
      renderYard();
    },
    onMove(id, point) {
      const hazard = state.yard.hazards.find(item => item.id === id);
      if (!hazard) return;
      hazard.x = clamp(point.x, 0, state.yard.lot.width);
      hazard.y = clamp(point.y, 0, state.yard.lot.depth);
      renderYard();
    },
    onDragEnd() {
      renderImpactAndChecklist();
    },
  });

  $('#hazard-form').addEventListener('submit', event => event.preventDefault());
  $('#yard-preset').addEventListener('change', event => {
    state.yardPresetKey = event.target.value;
    state.yard = cloneState(YARD_PRESETS[state.yardPresetKey]);
    state.selectedHazardId = state.yard.hazards[0]?.id || null;
    state.selectedYardActions = rankYardActions(state.yard).slice(0, 3).map(action => action.id);
    renderScenarioControls();
    renderYard();
    renderImpactAndChecklist();
    announce(`${state.yard.label} loaded`);
  });
  $('#reset-yard').addEventListener('click', () => {
    state.yard = cloneState(YARD_PRESETS[state.yardPresetKey]);
    state.selectedHazardId = state.yard.hazards[0]?.id || null;
    renderScenarioControls();
    renderYard();
    renderImpactAndChecklist();
    announce('Yard preset reset');
  });
  for (const selector of ['#hazard-type', '#hazard-x', '#hazard-y', '#hazard-rotation', '#hazard-moisture']) {
    $(selector).addEventListener('change', updateHazardFromForm);
  }
  $$('.nudge-grid button').forEach(button => {
    button.addEventListener('click', () => {
      const hazard = selectedHazard();
      if (!hazard) return;
      const [dx, dy] = button.dataset.nudge.split(',').map(Number);
      hazard.x = clamp(hazard.x + dx, 0, state.yard.lot.width);
      hazard.y = clamp(hazard.y + dy, 0, state.yard.lot.depth);
      renderYard();
      renderImpactAndChecklist();
    });
  });
  $('#remove-hazard').addEventListener('click', () => {
    const hazard = selectedHazard();
    if (!hazard) return;
    state.yard.hazards = state.yard.hazards.filter(item => item.id !== hazard.id);
    state.selectedHazardId = state.yard.hazards[0]?.id || null;
    renderYard();
    renderImpactAndChecklist();
    announce('Hazard removed');
  });
  $('#add-hazard').addEventListener('click', () => {
    const type = $('#new-hazard-type').value;
    const id = `hz-custom-${Date.now().toString(36)}`;
    const hazard = {
      id,
      type,
      x: round(state.yard.lot.width / 2 + state.yard.hazards.length, 1),
      y: round(state.yard.lot.depth / 2 + state.yard.hazards.length, 1),
      rotation: 0,
    };
    state.yard.hazards.push(hazard);
    state.selectedHazardId = id;
    renderYard();
    renderImpactAndChecklist();
    announce(`${HAZARD_TYPES[type].label} added`);
  });

  $('#wind-speed').addEventListener('input', event => {
    state.yard.environment.windSpeedMph = Number(event.target.value);
    renderScenarioControls();
    renderYard();
    renderEvacuation();
  });
  $('#wind-direction').addEventListener('change', event => {
    state.yard.environment.windTowardDeg = normalizeDeg(Number(event.target.value) || 0);
    renderScenarioControls();
    renderYard();
    renderEvacuation();
    renderImpactAndChecklist();
  });
  $('#slope-percent').addEventListener('input', event => {
    state.yard.environment.slopePercent = Number(event.target.value);
    renderScenarioControls();
    renderYard();
  });
  $('#fuel-moisture').addEventListener('input', event => {
    state.yard.environment.fuelMoisturePercent = Number(event.target.value);
    renderScenarioControls();
    renderYard();
  });
  for (const selector of ['#wind-speed', '#slope-percent', '#fuel-moisture']) {
    $(selector).addEventListener('change', renderImpactAndChecklist);
  }
}

function scenarioControlValues() {
  return {
    ...state.evacScenario,
    growth: $('#fire-growth').value,
    fireOrigin: $('#fire-origin').value,
    smokeLevel: $('#smoke-level').value,
    alarmCoverage: $('#alarm-coverage').value,
    interconnected: $('#interconnected').checked,
    visualAlerts: $('#visual-alerts').checked,
    sprinklers: $('#sprinklers').checked,
    practiced: $('#practiced').checked,
    windTowardDeg: state.yard.environment.windTowardDeg,
    windSpeedMph: state.yard.environment.windSpeedMph,
  };
}

function syncScenarioControls() {
  $('#fire-growth').value = state.evacScenario.growth;
  $('#smoke-level').value = state.evacScenario.smokeLevel;
  $('#alarm-coverage').value = state.evacScenario.alarmCoverage;
  $('#interconnected').checked = state.evacScenario.interconnected;
  $('#visual-alerts').checked = state.evacScenario.visualAlerts;
  $('#sprinklers').checked = state.evacScenario.sprinklers;
  $('#practiced').checked = state.evacScenario.practiced;
  renderFireOriginSelect();
  $('#fire-origin').value = state.evacScenario.fireOrigin;
}

function renderOccupantTable() {
  const tbody = $('#occupant-table tbody');
  clear(tbody);
  for (const occupant of state.occupants) {
    const tr = node('tr');
    const selectTd = node('td');
    const radio = node('input', {
      type: 'radio',
      name: 'selected-occupant',
      checked: state.selectedOccupantId === occupant.id,
      dataset: { selectOccupant: occupant.id },
      'aria-label': `Select ${occupant.label}`,
    });
    selectTd.appendChild(radio);
    tr.appendChild(selectTd);

    const labelTd = node('td');
    const labelInput = node('input', { type: 'text', value: occupant.label, maxlength: 24, dataset: { occField: 'label', occId: occupant.id }, 'aria-label': `Label for ${occupant.label}` });
    labelTd.appendChild(labelInput);
    tr.appendChild(labelTd);

    for (const [field, entries] of [
      ['room', state.floorPlan.rooms.map(room => ({ value: room.id, label: room.label }))],
      ['mobility', Object.entries(MOBILITY_PROFILES).map(([value, profile]) => ({ value, label: profile.label }))],
      ['sensory', [
        { value: 'none', label: 'No sensory accommodation' },
        { value: 'hearing', label: 'Deaf or hard of hearing' },
        { value: 'vision', label: 'Low vision or blind' },
      ]],
    ]) {
      const td = node('td');
      const select = node('select', { dataset: { occField: field, occId: occupant.id }, 'aria-label': `${field} for ${occupant.label}` });
      for (const entry of entries) select.appendChild(node('option', { value: entry.value, selected: occupant[field] === entry.value }, entry.label));
      td.appendChild(select);
      tr.appendChild(td);
    }

    const asleepTd = node('td');
    asleepTd.appendChild(node('input', { type: 'checkbox', checked: occupant.asleep, dataset: { occField: 'asleep', occId: occupant.id }, 'aria-label': `${occupant.label} asleep` }));
    tr.appendChild(asleepTd);

    const helperTd = node('td');
    const helperSelect = node('select', { dataset: { occField: 'helper', occId: occupant.id }, 'aria-label': `Helper for ${occupant.label}` });
    helperSelect.appendChild(node('option', { value: '', selected: !occupant.helper }, 'No assigned helper'));
    for (const helper of state.occupants.filter(item => item.id !== occupant.id)) {
      helperSelect.appendChild(node('option', { value: helper.id, selected: occupant.helper === helper.id }, helper.label));
    }
    helperTd.appendChild(helperSelect);
    tr.appendChild(helperTd);

    const removeTd = node('td');
    removeTd.appendChild(node('button', { type: 'button', class: 'remove-small', dataset: { removeOccupant: occupant.id } }, 'Remove'));
    tr.appendChild(removeTd);
    tbody.appendChild(tr);
  }

  tbody.querySelectorAll('[data-select-occupant]').forEach(input => {
    input.addEventListener('change', () => {
      state.selectedOccupantId = input.dataset.selectOccupant;
      renderEvacuation();
    });
  });
  tbody.querySelectorAll('[data-occ-field]').forEach(input => {
    input.addEventListener('change', () => {
      const occupant = state.occupants.find(item => item.id === input.dataset.occId);
      if (!occupant) return;
      const field = input.dataset.occField;
      occupant[field] = input.type === 'checkbox' ? input.checked : input.value;
      renderEvacuation();
      renderImpactAndChecklist();
    });
  });
  tbody.querySelectorAll('[data-remove-occupant]').forEach(button => {
    button.addEventListener('click', () => {
      const id = button.dataset.removeOccupant;
      state.occupants = state.occupants.filter(occupant => occupant.id !== id);
      for (const occupant of state.occupants) if (occupant.helper === id) occupant.helper = '';
      if (state.selectedOccupantId === id) state.selectedOccupantId = state.occupants[0]?.id || null;
      renderEvacuation();
      renderImpactAndChecklist();
    });
  });
}

function renderExitTable() {
  const tbody = $('#exit-table tbody');
  clear(tbody);
  for (const exit of state.floorPlan.exits) {
    const current = state.evacScenario.exits[exit.id] || exit;
    const tr = node('tr');
    tr.appendChild(node('th', { scope: 'row' }, exit.label));
    const widthTd = node('td');
    widthTd.appendChild(node('input', { type: 'number', min: 20, max: 48, step: 1, value: current.widthIn, dataset: { exitField: 'widthIn', exitId: exit.id }, 'aria-label': `${exit.label} width in inches` }));
    tr.appendChild(widthTd);
    for (const field of ['blocked', 'stairs']) {
      const td = node('td');
      td.appendChild(node('input', { type: 'checkbox', checked: Boolean(current[field]), dataset: { exitField: field, exitId: exit.id }, 'aria-label': `${exit.label} ${field}` }));
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  tbody.querySelectorAll('[data-exit-field]').forEach(input => {
    input.addEventListener('change', () => {
      const exitId = input.dataset.exitId;
      const field = input.dataset.exitField;
      state.evacScenario.exits[exitId] = {
        ...state.evacScenario.exits[exitId],
        [field]: input.type === 'checkbox' ? input.checked : Number(input.value),
      };
      state.evacScenario = normalizeScenario(state.floorPlan, state.evacScenario);
      renderEvacuation();
      renderImpactAndChecklist();
    });
  });
}

function renderEvacSummary(evaluation) {
  const target = $('#evac-summary');
  clear(target);
  const total = node('div', { class: 'evac-total' });
  total.appendChild(node('strong', {}, formatSeconds(evaluation.householdTimeS)));
  total.appendChild(node('span', {}, `modeled household escape time; smoke hazard threshold ${formatSeconds(evaluation.hazard.timeS)}`));
  target.appendChild(total);
  const marginClass = evaluation.marginS < 0 ? 'low' : evaluation.marginS < 20 ? 'mid' : '';
  const pill = node('span', { class: `status-pill ${marginClass}` }, `${formatSeconds(evaluation.marginS)} margin`);
  target.appendChild(pill);
  target.appendChild(node('p', {}, `${evaluation.evacuationBand}. Redundancy: ${evaluation.redundancyPercent}% of household members have at least two available modeled routes.`));
  const plume = evaluation.plume;
  target.appendChild(node('p', {}, `Fire origin ${plume.origin.roomLabel}. Wind drift ${round(plume.wind.speedMph, 0)} mph toward ${round(plume.wind.towardDeg, 0)} degrees. ${plume.summary.blockedRoutes} of ${plume.summary.totalRoutes} modeled corridors are smoke-blocked in the conservative plume screening.`));
  if (evaluation.limitingOccupant) {
    target.appendChild(node('p', {}, `Limiting case: ${evaluation.limitingOccupant.label}, ${evaluation.limitingOccupant.factor}.`));
  }
}

function renderRoomSafety(evaluation) {
  const target = $('#room-safety');
  clear(target);
  for (const room of evaluation.plume.rooms) {
    const card = node('div', { class: `room-safety-card ${percentScoreClass(room.safetyScore)}` });
    card.appendChild(node('strong', {}, `${room.label} ${round(room.safetyScore, 0)}/100`));
    card.appendChild(node('span', {}, room.status));
    target.appendChild(card);
  }
}

function renderTimeline(evaluation) {
  const target = $('#evac-timeline');
  clear(target);
  const scaleMax = Math.max(evaluation.hazard.timeS * 1.15, ...evaluation.occupants.map(result => Number.isFinite(result.totalS) ? result.totalS : 0), 60);
  for (const result of evaluation.occupants) {
    const row = node('div', { class: `timeline-row ${Number.isFinite(result.totalS) && result.totalS <= evaluation.hazard.timeS ? '' : 'over'}` });
    row.appendChild(node('span', {}, result.label));
    const track = node('div', { class: 'timeline-track' });
    const width = Number.isFinite(result.totalS) ? clamp((result.totalS / scaleMax) * 100, 0, 100) : 100;
    track.appendChild(node('span', { class: 'timeline-fill', style: { width: `${width}%` } }));
    const hazardX = clamp((evaluation.hazard.timeS / scaleMax) * 100, 0, 100);
    track.appendChild(node('span', { class: 'hazard-line', style: { left: `${hazardX}%` } }));
    row.appendChild(track);
    row.appendChild(node('strong', {}, formatSeconds(result.totalS)));
    target.appendChild(row);
  }
}

function renderEvacDetails(evaluation) {
  const target = $('#evac-occupant-details');
  clear(target);
  for (const result of evaluation.occupants) {
    const card = node('div', { class: 'detail-card' });
    card.appendChild(node('strong', {}, `${result.label}: ${result.limitingFactor}`));
    const route = result.routeInfo?.selected;
    const routeText = route
      ? `${route.exitLabel}, ${route.distanceFt} ft, clear width ${route.effectiveWidthIn} in${route.stairs ? ', includes stairs' : ''}`
      : 'No available modeled route';
    const hazardText = route?.hazard ? ` Smoke exposure ${route.hazard.exposure}/100, ${route.hazard.status}.` : '';
    card.appendChild(node('span', {}, `${routeText}.${hazardText} ${result.assistanceNote}.`));
    card.appendChild(node('span', {}, `Segments: start ${round(result.startS, 1)} s, assistance wait ${round(result.assistanceDelayS || 0, 1)} s, travel ${round(result.travelS || 0, 1)} s, queue ${round(result.queueS || 0, 1)} s.`));
    target.appendChild(card);
  }
}

function renderEvacuation() {
  state.evacScenario = normalizeScenario(state.floorPlan, scenarioControlValues());
  syncScenarioControls();
  renderOccupantTable();
  renderExitTable();
  const evaluation = evaluateEvacuation(state.floorPlan, state.occupants, state.evacScenario);
  renderEvacSummary(evaluation);
  renderRoomSafety(evaluation);
  renderTimeline(evaluation);
  renderEvacDetails(evaluation);
  renderFloorplan($('#floorplan-canvas'), state.floorPlan, state.occupants, evaluation, state.selectedOccupantId);
  return evaluation;
}

function attachEvacEvents() {
  $('#floorplan-preset').addEventListener('change', event => {
    state.floorPlanKey = event.target.value;
    state.floorPlan = cloneState(FLOORPLAN_PRESETS[state.floorPlanKey]);
    state.occupants = cloneState(state.floorPlan.occupants);
    state.selectedOccupantId = state.occupants[0]?.id || null;
    state.evacScenario = normalizeScenario(state.floorPlan, { ...defaultEvacScenario(), fireOrigin: state.floorPlan.rooms.find(room => room.id === 'kitchen')?.id || state.floorPlan.rooms[0].id });
    state.selectedEvacActions = defaultActionSelection(rankYardActions(state.yard), state.floorPlan, state.occupants, state.evacScenario).evacIds;
    renderEvacuation();
    renderImpactAndChecklist();
    announce(`${state.floorPlan.label} loaded`);
  });
  $('#reset-evac').addEventListener('click', () => {
    state.floorPlan = cloneState(FLOORPLAN_PRESETS[state.floorPlanKey]);
    state.occupants = cloneState(state.floorPlan.occupants);
    state.selectedOccupantId = state.occupants[0]?.id || null;
    state.evacScenario = normalizeScenario(state.floorPlan, defaultEvacScenario());
    renderEvacuation();
    renderImpactAndChecklist();
    announce('Evacuation plan reset');
  });
  for (const selector of ['#fire-growth', '#fire-origin', '#smoke-level', '#alarm-coverage']) {
    $(selector).addEventListener('change', () => {
      renderEvacuation();
      renderImpactAndChecklist();
    });
  }
  $('#smoke-wind-speed').addEventListener('input', event => {
    state.yard.environment.windSpeedMph = Number(event.target.value);
    renderScenarioControls();
    renderYard();
    renderEvacuation();
  });
  $('#smoke-wind-speed').addEventListener('change', renderImpactAndChecklist);
  $('#smoke-wind-direction').addEventListener('change', event => {
    state.yard.environment.windTowardDeg = normalizeDeg(Number(event.target.value) || 0);
    renderScenarioControls();
    renderYard();
    renderEvacuation();
    renderImpactAndChecklist();
  });
  for (const selector of ['#interconnected', '#visual-alerts', '#sprinklers', '#practiced']) {
    $(selector).addEventListener('change', () => {
      renderEvacuation();
      renderImpactAndChecklist();
    });
  }
  $('#add-occupant').addEventListener('click', () => {
    const id = `occ-custom-${Date.now().toString(36)}`;
    state.occupants.push({
      id,
      label: $('#new-occ-label').value.trim() || `Member ${state.occupants.length + 1}`,
      room: state.floorPlan.rooms[0].id,
      mobility: $('#new-occ-mobility').value,
      sensory: 'none',
      asleep: false,
      helper: '',
    });
    state.selectedOccupantId = id;
    renderEvacuation();
    renderImpactAndChecklist();
    announce('Household member added');
  });
}

function actionCheckbox(action, selected, type, applies, detail) {
  const id = `impact-${type}-${action.id}`;
  const label = node('label', { class: 'action-check', for: id });
  const input = node('input', { type: 'checkbox', id, checked: selected, disabled: !applies, dataset: { impactType: type, actionId: action.id } });
  const span = node('span');
  span.appendChild(document.createTextNode(action.label));
  span.appendChild(node('small', {}, detail));
  label.appendChild(input);
  label.appendChild(span);
  return label;
}

function renderImpactControls() {
  const yardTarget = $('#impact-yard-actions');
  clear(yardTarget);
  for (const action of YARD_ACTIONS) {
    const applies = action.applies(state.yard);
    const estimate = action.estimate(state.yard);
    yardTarget.appendChild(actionCheckbox(action, state.selectedYardActions.includes(action.id), 'yard', applies, `${money(estimate.costUsd)}, ${minutes(estimate.minutes)}`));
  }
  const evacTarget = $('#impact-evac-actions');
  clear(evacTarget);
  for (const action of EVAC_ACTIONS) {
    const applies = action.applies(state.floorPlan, state.evacScenario, state.occupants);
    const estimate = action.estimate(state.floorPlan, state.evacScenario, state.occupants);
    evacTarget.appendChild(actionCheckbox(action, state.selectedEvacActions.includes(action.id), 'evac', applies, `${money(estimate.costUsd)}, ${minutes(estimate.minutes)}`));
  }
  $$('#panel-impact [data-impact-type]').forEach(input => {
    input.addEventListener('change', () => {
      const listKey = input.dataset.impactType === 'yard' ? 'selectedYardActions' : 'selectedEvacActions';
      const id = input.dataset.actionId;
      state[listKey] = input.checked ? [...new Set([...state[listKey], id])] : state[listKey].filter(item => item !== id);
      renderImpactAndChecklist();
    });
  });
  $('#household-count').value = state.householdCount;
}

function impactRows(model) {
  return [
    ['Ignition risk index', model.yard.before.riskIndex, model.yard.after.riskIndex, `${model.yard.riskReductionPoints} points lower`],
    ['Clearance score', model.yard.before.clearanceScore, model.yard.after.clearanceScore, `${model.yard.clearanceGainPoints} points higher`],
    ['Household escape time', formatSeconds(model.evac.before.householdTimeS), formatSeconds(model.evac.after.householdTimeS), `${model.evac.timeReductionS} s lower`],
    ['Evacuation margin', formatSeconds(model.evac.before.marginS), formatSeconds(model.evac.after.marginS), `${model.evac.marginGainS} s gained`],
    ['Evacuation score', model.evac.before.score, model.evac.after.score, `${model.evac.scoreGain} points higher`],
    ['Preparedness score', model.protectedScoreBefore, model.protectedScoreAfter, `${model.scoreGain} points higher`],
    ['Implementation estimate', '', '', `${money(model.totalCostUsd)} and ${minutes(model.totalMinutes)}`],
    ['Community scale', `${model.households} households`, `${model.community.modeledHouseholdsImproved} improved`, `${model.community.aggregateMarginGainS} aggregate margin seconds`],
  ];
}

function renderImpactTable(model) {
  const tbody = $('#impact-table tbody');
  clear(tbody);
  for (const row of impactRows(model)) {
    const tr = node('tr');
    tr.appendChild(node('th', { scope: 'row' }, row[0]));
    tr.appendChild(node('td', {}, String(row[1])));
    tr.appendChild(node('td', {}, String(row[2])));
    tr.appendChild(node('td', {}, String(row[3])));
    tbody.appendChild(tr);
  }
  const interpretation = $('#impact-interpretation');
  clear(interpretation);
  for (const text of model.interpretation) interpretation.appendChild(node('p', {}, text));
}

function renderSensitivity(data) {
  const target = $('#sensitivity-charts');
  clear(target);
  const groups = [
    ['Ignition risk by wind speed', data.windRows, 100, 'points'],
    ['Ignition risk by fuel moisture', data.moistureRows, 100, 'points'],
    ['Evacuation margin by fire growth', data.growthRows, null, 's'],
    ['Evacuation margin by alarm coverage', data.alarmRows, null, 's'],
  ];
  for (const [title, rows, fixedMax, unit] of groups) {
    const group = node('div', { class: 'sensitivity-group' });
    group.appendChild(node('h3', {}, title));
    const max = fixedMax ?? Math.max(1, ...rows.map(row => Math.abs(Number.isFinite(row.value) ? row.value : 0)));
    for (const row of rows) {
      const line = node('div', { class: 'sens-row' });
      line.appendChild(node('span', {}, row.label));
      const track = node('div', { class: 'sens-track' });
      const value = Number.isFinite(row.value) ? row.value : 0;
      const width = clamp((Math.abs(value) / max) * 100, 2, 100);
      track.appendChild(node('span', { class: 'sens-fill', style: { width: `${width}%`, background: value < 0 ? 'var(--bad)' : 'var(--safe)' } }));
      line.appendChild(track);
      line.appendChild(node('strong', {}, `${round(value, 1)} ${unit}`));
      group.appendChild(line);
    }
    target.appendChild(group);
  }
}

function renderAssumptions() {
  const target = $('#assumption-list');
  clear(target);
  const list = node('ol');
  const assumptions = [
    'Defensible-space distances follow the 0 to 5 ft, 5 to 30 ft and 30 to 100 ft screening zones. They are not a substitute for local law or parcel inspection.',
    'Ember transport decays exponentially with distance, while direct flame exposure uses an inverse-square-inspired radiant proxy. Wind and uphill alignment amplify both.',
    'Fuel moisture is a dimensionless condition input, not a measured dead fuel moisture value.',
    'Structure vulnerability is a weighted screening sum for vent protection, roof class, gutter litter and attached wood fencing.',
    'Evacuation time is detection plus perception plus response plus assistance plus travel plus shared-exit queueing.',
    'Smoke hazard time uses NIST t-squared fire growth coefficients and a simplified critical heat release rate scaled by compartment volume, ventilation and sprinklers. It is not a CFAST or CFD simulation.',
    'Fire-origin smoke drift uses a deterministic directional plume in floor-plan coordinates. Wind speed lengthens the plume and wind direction rotates it. It is a screening proxy, not a CFD plume.',
    'Room safety scores combine center and corner smoke exposure. Corridors reaching the conservative plume threshold are treated as unavailable so a lower-exposure alternate can be selected. Immediate egress from the fire-origin room remains available through the initial contiguous plume with a smoke penalty.',
    'Movement speeds are planning assumptions informed by published evacuation research. Real occupants may be faster or slower.',
    'Costs and minutes are rough consumer-level planning estimates. They do not include permits, labor market variation or accessibility retrofits requiring a professional.',
    'Impact estimates are counterfactual comparisons within the same synthetic scenario. They are not probabilities, avoided-loss claims or guarantees.',
  ];
  for (const text of assumptions) list.appendChild(node('li', {}, text));
  target.appendChild(list);
}

function currentAnalyses() {
  const yardEvaluation = evaluateYard(state.yard);
  const evacEvaluation = evaluateEvacuation(state.floorPlan, state.occupants, state.evacScenario);
  return { yardEvaluation, evacEvaluation };
}

function renderImpactAndChecklist() {
  renderImpactControls();
  const model = buildImpactModel({
    yardPreset: state.yard,
    floorPlan: state.floorPlan,
    occupants: state.occupants,
    evacScenario: state.evacScenario,
    yardActionIds: state.selectedYardActions,
    evacActionIds: state.selectedEvacActions,
    households: state.householdCount,
  });
  renderImpactTable(model);
  renderSensitivity(sensitivityAnalysis({
    yardPreset: state.yard,
    floorPlan: state.floorPlan,
    occupants: state.occupants,
    evacScenario: state.evacScenario,
  }));
  renderAssumptions();
  renderChecklist(model);
}

function renderChecklist() {
  const { yardEvaluation, evacEvaluation } = currentAnalyses();
  const checklist = generateChecklist({
    yardPreset: state.yard,
    yardEvaluation,
    evacPlan: state.floorPlan,
    occupants: state.occupants,
    evacEvaluation,
    selectedYardActions: state.selectedYardActions,
    selectedEvacActions: state.selectedEvacActions,
  });
  const sheet = $('#print-sheet');
  clear(sheet);
  sheet.appendChild(node('h2', { id: 'print-title' }, checklist.title));
  sheet.appendChild(node('p', { class: 'print-meta' }, `${checklist.generatedFrom}. Generated locally with no personal data.`));
  for (const groupName of checklist.groups) {
    const section = node('section', { class: 'print-section' });
    section.appendChild(node('h3', {}, groupName));
    for (const item of checklist.items.filter(entry => entry.category === groupName)) {
      const row = node('div', { class: 'print-item' });
      row.appendChild(node('span', { class: 'box', 'aria-hidden': 'true' }));
      row.appendChild(node('span', {}, item.text));
      row.appendChild(node('span', { class: 'priority' }, item.priority));
      section.appendChild(row);
    }
    sheet.appendChild(section);
  }
  const blankSection = node('section', { class: 'print-section' });
  blankSection.appendChild(node('h3', {}, 'Write in the household plan'));
  const blanks = node('div', { class: 'print-blanks' });
  for (const blank of checklist.blanks) blanks.appendChild(node('div', {}, blank));
  blankSection.appendChild(blanks);
  sheet.appendChild(blankSection);
  const disclaimer = node('div', { class: 'disclaimer-box' }, 'Safety boundary: this checklist is generated from synthetic scenarios and screening assumptions. Use it to prepare and practice, not to decide what to do during an active emergency. Follow local officials and the guidance of the fire department.');
  sheet.appendChild(disclaimer);
}

function plainSummary() {
  const { yardEvaluation, evacEvaluation } = currentAnalyses();
  const lines = [
    'EmberReady synthetic household fire readiness summary',
    `Ignition risk index: ${yardEvaluation.riskIndex}/100 (${yardEvaluation.riskBand})`,
    `Clearance score: ${yardEvaluation.clearanceScore}/100`,
    `Household escape time: ${formatSeconds(evacEvaluation.householdTimeS)}`,
    `Smoke hazard threshold: ${formatSeconds(evacEvaluation.hazard.timeS)}`,
    `Evacuation margin: ${formatSeconds(evacEvaluation.marginS)} (${evacEvaluation.evacuationBand})`,
    'Safety boundary: planning prototype only, not a prediction or certification.',
  ];
  return lines.join('\n');
}

function attachImpactAndDocumentEvents() {
  $('#household-count').addEventListener('change', event => {
    state.householdCount = clamp(Number(event.target.value) || 1, 1, 10000);
    renderImpactAndChecklist();
  });
  const print = () => window.print();
  $('#print-checklist').addEventListener('click', print);
  $('#print-checklist-top').addEventListener('click', print);
  $('#copy-summary').addEventListener('click', async () => {
    const status = $('#copy-status');
    try {
      await navigator.clipboard.writeText(plainSummary());
      status.textContent = 'Summary copied';
    } catch {
      status.textContent = 'Clipboard unavailable in this browser';
    }
    setTimeout(() => { status.textContent = ''; }, 2400);
  });
  $('#export-json').addEventListener('click', () => {
    const payload = {
      product: 'EmberReady',
      synthetic: true,
      exportedAt: new Date().toISOString(),
      yard: state.yard,
      floorPlan: state.floorPlan,
      occupants: state.occupants,
      evacScenario: state.evacScenario,
      selectedYardActions: state.selectedYardActions,
      selectedEvacActions: state.selectedEvacActions,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = node('a', { href: url, download: 'emberready-synthetic-scenario.json' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  });
}

function activateTab(id) {
  state.activeTab = id;
  for (const tab of $$('[role="tab"]')) {
    const selected = tab.dataset.tab === id;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const panel = $(`#panel-${tab.dataset.tab}`);
    panel.hidden = !selected;
  }
  if (id === 'yard') yardRenderer.render(state.yard, evaluateYard(state.yard), state.selectedHazardId);
  if (id === 'evac') renderEvacuation();
}

function attachTabs() {
  $$('[role="tab"]').forEach(tab => {
    tab.addEventListener('click', () => activateTab(tab.dataset.tab));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const tabs = $$('[role="tab"]');
      const index = tabs.indexOf(tab);
      let next = index;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabs.length - 1;
      tabs[next].focus();
      activateTab(tabs[next].dataset.tab);
      event.preventDefault();
    });
  });
}

function init() {
  setupStaticControls();
  renderScenarioControls();
  attachTabs();
  attachYardEvents();
  attachEvacEvents();
  attachImpactAndDocumentEvents();
  renderYard();
  renderEvacuation();
  renderImpactAndChecklist();
  window.addEventListener('resize', () => {
    if (state.activeTab === 'yard') yardRenderer.render(state.yard, evaluateYard(state.yard), state.selectedHazardId);
    if (state.activeTab === 'evac') renderEvacuation();
  });
}

init();
