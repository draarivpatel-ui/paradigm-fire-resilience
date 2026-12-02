import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const scanDirs = ['src', 'scripts', 'tests'];
const files = ['index.html', 'styles.css', 'README.md', 'PRODUCT.md', 'DESIGN.md', 'package.json'];
for (const dir of scanDirs) {
  for (const name of readdirSync(join(root, dir))) {
    if (statSync(join(root, dir, name)).isFile()) files.push(`${dir}/${name}`);
  }
}

test('no em dash or en dash characters appear in project files', () => {
  const em = Buffer.from([0xe2, 0x80, 0x94]);
  const en = Buffer.from([0xe2, 0x80, 0x93]);
  const offenders = [];
  for (const file of files) {
    const bytes = readFileSync(join(root, file));
    if (bytes.includes(em) || bytes.includes(en)) offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});

test('Markdown docs do not contain absolute machine paths', () => {
  const offenders = [];
  for (const file of files.filter(name => name.endsWith('.md'))) {
    const text = readFileSync(join(root, file), 'utf8');
    if (/\/Users\/|~\/Hub|[A-Za-z]:\\\\/.test(text)) offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});

test('project contains no secret-looking values or real vendor key prefixes', () => {
  const forbidden = [/sk-[A-Za-z0-9_-]{20,}/, /ghp_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/, /AKIA[0-9A-Z]{16}/, /nvapi-[A-Za-z0-9_-]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
  const offenders = [];
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8');
    if (forbidden.some(pattern => pattern.test(text))) offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});

test('app copy consistently identifies the data as synthetic and the model as a planning proxy', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const product = readFileSync(join(root, 'PRODUCT.md'), 'utf8');
  assert.match(html, /Synthetic data only/);
  assert.match(html, /not an emergency prediction/);
  assert.match(product, /fully synthetic/);
  assert.match(product, /not an engineering certification/);
});

test('no persistence or account behavior is built into the static application', () => {
  const source = files.filter(file => file.endsWith('.js') && (file.startsWith('src/') || file.startsWith('scripts/'))).map(file => readFileSync(join(root, file), 'utf8')).join('\n');
  assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|signin|sign in|log in|login/i);
});
