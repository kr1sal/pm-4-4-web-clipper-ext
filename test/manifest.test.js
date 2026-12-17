import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web-clipper-ext');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const exists = (p) => fs.existsSync(path.join(root, p));

test('manifest V3: обязательные поля и разрешения', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'Web Clipper');
  assert.deepEqual([...manifest.permissions].sort(), ['activeTab', 'contextMenus', 'storage']);
  assert.equal(manifest.background.service_worker, 'background.js');
  assert.equal(manifest.background.type, 'module');
  assert.equal(manifest.action.default_popup, 'popup/popup.html');
  assert.equal(manifest.options_ui.page, 'options/options.html');
});

test('manifest: команда save-current-tab с Alt+Shift+S', () => {
  const cmd = manifest.commands['save-current-tab'];
  assert.equal(cmd.suggested_key.default, 'Alt+Shift+S');
  assert.ok(cmd.description);
});

test('все файлы из manifest существуют, иконка PNG 128x128', () => {
  for (const p of [manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page, ...Object.values(manifest.icons)]) {
    assert.ok(exists(p), p);
  }
  const png = fs.readFileSync(path.join(root, 'icons/icon.png'));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 128);
  assert.equal(png.readUInt32BE(20), 128);
});

test('страницы расширения соответствуют CSP: нет inline-скриптов и onclick', () => {
  for (const p of ['popup/popup.html', 'options/options.html']) {
    const html = fs.readFileSync(path.join(root, p), 'utf8');
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), `${p}: inline script`);
    assert.ok(!/\son[a-z]+\s*=/i.test(html), `${p}: inline handler`);
    assert.match(html, /<script type="module" src="[^"]+">/);
  }
});

test('JS: нет innerHTML, localStorage и глобального состояния в background.js', () => {
  for (const f of ['popup/popup.js', 'options/options.js', 'background.js', 'utils/storage.js', 'utils/filter.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/innerHTML/.test(src), `${f}: innerHTML`);
    assert.ok(!/localStorage/.test(src), `${f}: localStorage`);
  }
  const bg = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
  assert.ok(!/^(let|var)\s/m.test(bg), 'background.js: глобальные переменные состояния');
});

test('background.js: слушатели регистрируются на верхнем уровне, не внутри onInstalled', () => {
  const bg = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
  const installed = bg.match(/chrome\.runtime\.onInstalled\.addListener\(\(\) => \{([\s\S]*?)\n\}\);/)[1];
  assert.ok(!/addListener/.test(installed));
  for (const ev of ['contextMenus.onClicked', 'commands.onCommand', 'storage.onChanged', 'runtime.onStartup']) {
    assert.match(bg, new RegExp(`^chrome\\.${ev.replace('.', '\\.')}\\.addListener`, 'm'));
  }
});

test('options.js читает и пишет через storage.js (sync)', () => {
  const src = fs.readFileSync(path.join(root, 'options/options.js'), 'utf8');
  assert.match(src, /saveSettings/);
  assert.match(src, /getSettings/);
});
