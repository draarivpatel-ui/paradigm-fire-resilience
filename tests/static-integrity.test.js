import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const html = readFileSync(join(root, 'index.html'), 'utf8');
const css = readFileSync(join(root, 'styles.css'), 'utf8');

test('HTML references only existing local assets', () => {
  for (const match of html.matchAll(/(?:href|src)="\.\/([^"]+)"/g)) {
    assert.ok(existsSync(join(root, match[1])), `${match[1]} missing`);
  }
});

test('critical application ids are present exactly once', () => {
  const ids = ['yard-canvas', 'floorplan-canvas', 'risk-summary', 'zone-table', 'occupant-table', 'exit-table', 'impact-table', 'print-sheet', 'live-region'];
  for (const id of ids) {
    const count = html.split(`id="${id}"`).length - 1;
    assert.equal(count, 1, `${id} count ${count}`);
  }
});

test('content security policy forbids network dependencies and inline scripts', () => {
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /script-src 'self'/);
  assert.doesNotMatch(html, /onclick=|oninput=|onchange=/);
  assert.doesNotMatch(html, /https?:\/\//);
});

test('print stylesheet isolates the checklist and suppresses the app chrome', () => {
  assert.match(css, /@media print/);
  assert.match(css, /#print-sheet/);
  assert.match(css, /visibility: hidden/);
});

test('canvas touch rules do not block mobile page scrolling outside the yard editor', () => {
  assert.match(css, /#yard-canvas[\s\S]*touch-action: none/);
  assert.match(css, /#floorplan-canvas[\s\S]*touch-action: pan-y/);
});

test('all JavaScript module imports resolve to repository files', () => {
  const srcFiles = readdirSync(join(root, 'src')).filter(name => name.endsWith('.js'));
  for (const file of ['src/ui.js', ...srcFiles.map(name => `src/${name}`)]) {
    const text = readFileSync(join(root, file), 'utf8');
    for (const match of text.matchAll(/from '(\.[^']+)'/g)) {
      const target = join(root, file, '..', match[1]);
      assert.ok(existsSync(target), `${file} imports missing ${match[1]}`);
    }
  }
});
