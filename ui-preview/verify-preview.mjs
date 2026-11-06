import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import postcss from 'postcss';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
const script = readFileSync(new URL('./preview.js', import.meta.url), 'utf8');
assert.ok(html.includes('<meta name="viewport"'));
assert.ok(html.includes('./styles.css') && html.includes('./preview.js'));
assert.ok(css.includes('@media(max-width:700px)'));
postcss.parse(css);

const cases = [
  ['supplier', 'home', 'Good morning'], ['supplier', 'voice', 'Voice to order'],
  ['supplier', 'orders', 'Orders made simple'], ['supplier', 'calls', 'A call that feels familiar'],
  ['supplier', 'retailers', 'Connected retailers'], ['supplier', 'settings', 'Business settings'],
  ['retailer', 'home', 'Hello, SS Retailer'], ['retailer', 'bills', 'Your bills, all together'],
  ['retailer', 'calls', 'A call that feels familiar'], ['retailer', 'settings', 'Business settings']
];
for (const [role, view, title] of cases) {
  const root = { innerHTML: '' };
  const context = vm.createContext({
    document: { getElementById: () => root, addEventListener: () => {} },
    location: { search: `?role=${role}&view=${view}`, href: `https://preview.local/?role=${role}&view=${view}` },
    history: { replaceState: () => {} }, URL, URLSearchParams, Intl, Number, String, Array,
    setTimeout, clearTimeout, scrollTo: () => {}
  });
  vm.runInContext(script, context, { filename: 'preview.js' });
  assert.ok(root.innerHTML.includes(title), `${role}/${view} did not render`);
  if (view === 'voice') {
    const total = vm.runInContext('voiceTotals().total', context);
    assert.equal(total, 1077.3);
    assert.ok(root.innerHTML.includes('Confirm order'));
  }
  if (view === 'calls') assert.ok(root.innerHTML.includes('Earpiece'));
  if (view === 'bills') assert.ok(root.innerHTML.includes('Invoice INV-042'));
}
console.log(`Preview verified: ${cases.length} screens, CSS parsed, live total calculated.`);
