import assert from 'node:assert';
import { applyEdits, lock, newPassword, parseValue, unlock } from './panel.js';

assert.deepStrictEqual(['', '1,200', '0', '-5', '1.5', '1e9', 'abc', ' 7 '].map(parseValue), [null, 1200, 0, undefined, undefined, undefined, undefined, 7]);
assert.deepStrictEqual(applyEdits({ 1: 5, 2: 6, 9: 9 }, new Map([[1, null], [2, 0], [3, 7]])), { 2: 0, 3: 7, 9: 9 });

const [a, b] = [newPassword(), newPassword()];
assert.match(a, /^[0-9a-hjkmnp-tv-z]{6}(-[0-9a-hjkmnp-tv-z]{6}){3}$/);
assert.notStrictEqual(a, b);
const entries = { Broken: 'not a key', Ana: await lock('secret', a), Bo: await lock('secret', b) };
assert(!JSON.stringify(entries).includes('secret'));
assert.deepStrictEqual(await unlock(entries, b), { name: 'Bo', secret: 'secret' });
assert.deepStrictEqual(await unlock(entries, ` ${a.toUpperCase().replaceAll('-', ' ')} `), { name: 'Ana', secret: 'secret' });
assert.strictEqual(await unlock(entries, newPassword()), undefined);
assert.strictEqual(await unlock(entries, ''), undefined);
console.log('panel ok');
