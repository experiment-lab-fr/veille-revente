import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quantile, echelle } from '../src/prix.js';

test('quantiles et part des prix cassés', () => {
  assert.equal(quantile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(quantile([10, 20], 0.25), 12.5);
  const e = echelle([2, 10, 10, 10, 10, 10, 10, 10, 10, 30, null, 0]);
  assert.equal(e.n, 10);
  assert.equal(e.q[2], 10);
  assert.equal(e.casses, 0.1); // 2 € < moitié de 10 €
});
