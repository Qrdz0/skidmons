import assert from 'node:assert';
import { parseValue } from './panel.js';

assert.deepStrictEqual(['', '1,200', '0', '-5', '1.5', '1e9', 'abc', ' 7 '].map(parseValue), [null, 1200, 0, undefined, undefined, undefined, undefined, 7]);
console.log('panel ok');
