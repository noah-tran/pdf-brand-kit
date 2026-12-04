// Network guard: fails when the built bundle contains any network API.
// Run after the production build: `npm run check:no-network`.
import { readFileSync } from 'node:fs';

const BUNDLE = 'main.js';
const FORBIDDEN = ['fetch(', 'XMLHttpRequest', 'requestUrl', 'WebSocket', 'sendBeacon', 'EventSource'];

let source;
try {
  source = readFileSync(BUNDLE, 'utf8');
} catch {
  console.error(`check:no-network: ${BUNDLE} not found. Run the build first.`);
  process.exit(1);
}

const found = FORBIDDEN.filter((token) => source.includes(token));
if (found.length > 0) {
  console.error(`check:no-network: ${BUNDLE} contains network APIs: ${found.join(', ')}`);
  process.exit(1);
}
console.log(`check:no-network: ok (${BUNDLE} has none of ${FORBIDDEN.join(', ')})`);
