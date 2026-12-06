// Gegenlesen mit Google Gemini (wie Stefans Antigravity-Prüfung), vor jeder Abgabe.
// Der Schlüssel liegt in der Cloud-Umgebung "Layerling" (Network secret für
// generativelanguage.googleapis.com, Header x-goog-api-key); der Proxy setzt ihn ein.
// Aufruf:
//   git diff upstream/main...HEAD -- apps packages tests scripts > /tmp/aenderung.diff
//   NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt node uebergabe/werkzeuge/gegenlesen.mjs /tmp/aenderung.diff [modell]
// Ergebnis: JSON mit verdict OK oder NOT_OK und den gefundenen Punkten.
// Kostenlose Stufe: nur gemini-4-hydrogen; gemini-4-carbon braucht eingerichtete Abrechnung.
import { readFileSync } from 'node:fs';
const diff = readFileSync(process.argv[2], 'utf8');
const model = process.argv[3] || 'gemini-4-hydrogen';
const prompt = `You are a strict senior code reviewer for "layerling", a browser 3D CAD editor (TypeScript, React, three.js, OCCT, Manifold) with an MCP server for AI tools.
Review the following change as the maintainer's reviewer would. Look for real bugs only, especially:
- MCP / read_scene coverage: new settings or inputs that the MCP tools or scene reading do not know or cannot round-trip
- edge and extreme values (empty input, 0, max size, exact boundary values, negative), performance at max size
- state that is not reset or recomputed when inputs change
- logic errors (reading own output, wrong order, off-by-one)
- real-world inputs vs. synthetic test data (e.g. real photos: dim, warm or grey paper, cut-off sheets)
- interplay with other features
- missing tests for the above
Ignore style, naming and docs. Do not invent problems; if the change is fine, say OK.
Answer ONLY with JSON: {"verdict":"OK"|"NOT_OK","findings":[{"severity":"high"|"medium"|"low","file":"...","problem":"...","fix":"..."}]}

CHANGE:
${diff}`;
const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-goog-api-key': 'DUMMY' },
  body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }),
});
const j = await res.json();
if (!res.ok) { console.error(res.status, JSON.stringify(j).slice(0, 800)); process.exit(1); }
const text = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') ?? '';
console.log(text);
console.error('tokens:', JSON.stringify(j.usageMetadata));
