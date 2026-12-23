// Run: node live.test.mjs
import assert from 'node:assert';
import { turn, standings } from './live.mjs';

for (const many of [0, 3, 199, 220, 221, 500]) { // everyone is checked once a round, never too many at a time
  const ids = Array.from({ length: many }, (_, i) => i + 1), runs = Math.max(5, Math.ceil(many / 44));
  const rounds = Array.from({ length: runs }, (_, i) => turn(ids, 1000 + i));
  assert.deepStrictEqual(rounds.flat().sort((a, b) => a - b), ids);
  assert(rounds.every((r) => r.length <= 44));
}
const player = (id, items) => ({ id, name: `p${id}`, verified: 0, items: JSON.stringify(items) });
assert.deepStrictEqual(
  standings([player(1, [7, 7]), player(2, [8]), player(3, []), player(4, [9]), player(5, [8])], [{ id: 7, rap: 100 }, { id: 8, rap: 50 }, { id: 9, rap: 40 }], { 8: 500, 9: 0 }, { 2: 'pic' })
    .map((p) => [p.id, p.value, p.rap, p.avatar]),
  [[2, 500, 50, 'pic'], [5, 500, 50, ''], [1, 200, 200, ''], [4, 0, 40, '']]);
console.log('live ok');
