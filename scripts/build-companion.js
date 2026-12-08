// Builds the phone companion (a Claude artifact) from companion/template.html,
// inlining public/costs.js and public/models.js so both apps share the same cost maths and car list.
//   npm run build:companion   ->  companion/index.html
// Then ask Claude to publish companion/index.html to the artifact (see README).

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const template = fs.readFileSync(path.join(root, 'companion', 'template.html'), 'utf8');
const read = (f) => fs.readFileSync(path.join(root, 'public', f), 'utf8').replace(/<\/script/gi, '<\\/script');
const costs = read('costs.js');
const models = read('models.js');

for (const ph of ['/*__COSTS_JS__*/', '/*__MODELS_JS__*/']) {
  if (!template.includes(ph)) throw new Error(`Placeholder ${ph} missing from companion/template.html`);
}
const out = template
  .replace('/*__COSTS_JS__*/', () => `// ---- public/costs.js (inlined by scripts/build-companion.js) ----\n${costs}`)
  .replace('/*__MODELS_JS__*/', () => `// ---- public/models.js (inlined by scripts/build-companion.js) ----\n${models}`);
fs.writeFileSync(path.join(root, 'companion', 'index.html'), out);
console.log(`companion/index.html written (${(out.length / 1024).toFixed(1)} KB)`);
