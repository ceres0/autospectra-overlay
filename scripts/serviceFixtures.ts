// Fixed developer-authored inputs only. No browser state, files or CLI prompts.
import { loadSuite } from './agentSuites.ts';
import { cloudIntent } from '../src/engine/intent.ts';

const batches = ['all', 'blind', 'transfer', 'contrast'];
const cases = [];
for (const batch of batches) {
  const { cases: items } = await loadSuite(batch);
  for (const { caseId, text, expected } of items) {
    const preview = cloudIntent(text);
    cases.push({ batch, caseId, text, expected, preview: preview.ok ? preview.intent : null });
  }
}
if (cases.length !== 253 || new Set(cases.map(row => row.caseId)).size !== 253) {
  throw new Error('历史题集不完整。');
}
process.stdout.write(JSON.stringify(cases));
