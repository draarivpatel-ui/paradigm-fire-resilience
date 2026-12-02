import test from 'node:test';
import assert from 'node:assert/strict';
import { angularDifferenceDeg, distancePointToRect, feetToMeters, gapToHouse, rectBounds, sqFtToM2 } from '../src/geometry.js';
import { zoneForGap } from '../src/risk-model.js';

test('rectangle bounds and point distance use center-based coordinates', () => {
  const rect = { x: 10, y: 10, w: 10, d: 6 };
  assert.deepEqual(rectBounds(rect), { left: 5, right: 15, top: 7, bottom: 13 });
  assert.equal(distancePointToRect({ x: 10, y: 10 }, rect), 0);
  assert.equal(distancePointToRect({ x: 18, y: 10 }, rect), 3);
  assert.equal(distancePointToRect({ x: 18, y: 17 }, rect), 5);
});

test('hazard gap subtracts object radius and never goes negative', () => {
  const house = { x: 20, y: 20, w: 10, d: 10 };
  assert.equal(gapToHouse(house, { x: 30, y: 20, radius: 2 }), 3);
  assert.equal(gapToHouse(house, { x: 27, y: 20, radius: 4 }), 0);
});

test('defensible-space zone boundaries match the model definitions', () => {
  assert.equal(zoneForGap(0).id, 'zone0');
  assert.equal(zoneForGap(4.99).id, 'zone0');
  assert.equal(zoneForGap(5).id, 'zone1');
  assert.equal(zoneForGap(29.99).id, 'zone1');
  assert.equal(zoneForGap(30).id, 'zone2');
  assert.equal(zoneForGap(99.99).id, 'zone2');
  assert.equal(zoneForGap(100).id, 'outside');
});

test('angle and unit helpers are stable', () => {
  assert.equal(angularDifferenceDeg(350, 10), 20);
  assert.equal(angularDifferenceDeg(10, 350), 20);
  assert.equal(feetToMeters(1), 0.3048);
  assert.ok(Math.abs(sqFtToM2(100) - 9.290304) < 1e-9);
});
