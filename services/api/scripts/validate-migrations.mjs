import fs from 'node:fs/promises';
import path from 'node:path';

const directory = path.resolve('database/migrations');
const entries = (await fs.readdir(directory)).filter(name => /\.sql$/.test(name)).sort();
if (entries.length === 0) throw new Error('No SQL migrations found');

let previous = -1;
for (const entry of entries) {
  const match = entry.match(/^([0-9]{4})_/);
  if (!match) throw new Error(`Migration lacks 4-digit prefix: ${entry}`);
  const sequence = Number(match[1]);
  if (sequence <= previous) throw new Error(`Migration sequence is not increasing: ${entry}`);
  previous = sequence;

  const sql = await fs.readFile(path.join(directory, entry), 'utf8');
  if (/\bUPDATE\s+inventory_ledger\b/i.test(sql) || /\bDELETE\s+FROM\s+inventory_ledger\b/i.test(sql)) {
    throw new Error(`Ledger mutation is forbidden in migration: ${entry}`);
  }
}

console.log(`Validated ${entries.length} migration(s): ${entries.join(', ')}`);
