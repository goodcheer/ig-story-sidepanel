import { run } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const files = [
  'dnr-and-companion.prop.test.mjs',
  'orientation-and-file-hook.prop.test.mjs',
  'caption-and-comment.prop.test.mjs',
].map((f) => path.join(__dirname, f));

const results = [];
const stream = run({ files, concurrency: false });

for await (const event of stream) {
  if (
    (event.type === 'test:pass' || event.type === 'test:fail') &&
    event.data.nesting === 0 &&
    !event.data.name.endsWith('.test.mjs')
  ) {
    results.push({
      name: event.data.name,
      status: event.type === 'test:pass' ? 'PASS' : 'FAIL',
      ms: event.data.details.duration_ms,
    });
  }
}

results.sort((a, b) => b.ms - a.ms);
const total = results.reduce((sum, r) => sum + r.ms, 0);
console.log('\nSorted test timings (slowest first):');
for (const r of results) {
  const pct = total > 0 ? ((r.ms / total) * 100).toFixed(1) : '0.0';
  console.log(`  [${r.status}] ${r.ms.toFixed(1).padStart(7)} ms (${pct.padStart(4)}%)  ${r.name}`);
}
console.log(`\nTotal: ${total.toFixed(1)} ms across ${results.length} tests\n`);
if (results.some((r) => r.status === 'FAIL')) process.exit(1);
