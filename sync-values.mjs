// Copies the Value Team's files into this repository, cleaned, so the daily build and the site's fallback use them.
// A missing or broken file is skipped: the last good copy stays. Run: node sync-values.mjs
import { writeFileSync } from 'node:fs';
import './skid-values.js';

const { cleanValues, cleanTags } = globalThis.skidValues;
const FROM = process.env.VALUES_FROM || 'https://raw.githubusercontent.com/Qrdz0/skidmons-team-values/main/';
for (const [file, clean] of [['values.json', cleanValues], ['tags.json', cleanTags]]) {
  try {
    const r = await fetch(FROM + file, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    writeFileSync(file, JSON.stringify(clean(await r.json()), null, 1) + '\n');
  } catch (err) { console.log(`::warning::kept the last ${file}: ${err.message}`); }
}
