// Makes a new random owner password, stores only its hash on the server, and writes the password to a file for the owner.
// Run in this folder: node make-owner.mjs <file for the password> [--local]
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { hash } from './worker.mjs';

const [file, where = '--remote'] = process.argv.slice(2);
if (!file || !['--remote', '--local'].includes(where)) throw new Error('Usage: node make-owner.mjs <file for the password> [--local]');
const password = [...randomBytes(36)].map((b) => '0123456789abcdefghjkmnpqrstvwxyz'[b & 31]).join('').replace(/.{6}(?=.)/g, '$&-');
writeFileSync(file, `${password}\n`, { mode: 0o600 }); // first, so a password that is live is never lost
const sql = `INSERT INTO people VALUES ('Owner', '${await hash(password)}', 1) ON CONFLICT (name) DO UPDATE SET hash = excluded.hash, owner = 1`;
execFileSync(`npx --yes wrangler d1 execute skidmons-panel ${where} --yes --command "${sql}"`, { shell: true, stdio: ['ignore', 'ignore', 'inherit'] });
console.log(`Owner password saved to ${file}`);
