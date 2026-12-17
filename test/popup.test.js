import { test, beforeEach, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createChrome, settle } from './helpers/chromeMock.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web-clipper-ext');
const env = createChrome();
globalThis.chrome = env.chrome;

const html = fs.readFileSync(path.join(root, 'popup', 'popup.html'), 'utf8');
const dom = new JSDOM(html, { url: 'chrome-extension://abc/popup/popup.html' });
globalThis.document = dom.window.document;
globalThis.window = dom.window;
const written = [];
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => { written.push(t); } } }, configurable: true });
const downloads = [];
globalThis.URL.createObjectURL = (blob) => { downloads.push(blob); return 'blob:test'; };
globalThis.URL.revokeObjectURL = () => {};
dom.window.HTMLAnchorElement.prototype.click = function () { downloads.push({ href: this.href, download: this.download }); };

const storage = await import('../web-clipper-ext/utils/storage.js');

async function seed() {
  await chrome.storage.local.clear();
  await chrome.storage.sync.clear();
  await storage.addClip({ type: 'quote', text: 'Первая <b>цитата</b>', title: 'Заголовок 1', url: 'https://one.example.com/a' });
  await storage.addClip({ type: 'page', text: '', title: 'Статья про Node', url: 'https://two.example.org/b' });
  await storage.addClip({ type: 'quote', text: 'Третья', title: 'Заголовок 3', url: 'https://three.example.net/c' });
}

before(async () => {
  await seed();
  await import('../web-clipper-ext/popup/popup.js');
  await settle();
});

beforeEach(async () => {
  await seed();
  env.state.activeTab = null;
  env.state.createdTabs.length = 0;
  written.length = 0;
  downloads.length = 0;
  document.getElementById('search').value = '';
  document.getElementById('filter').value = 'all';
  document.getElementById('notice').hidden = true;
  document.getElementById('list').dispatchEvent(new dom.window.Event('x'));
  await chrome.storage.local.set({ clips: await storage.getClips() });
  await settle();
});

const items = () => [...document.querySelectorAll('#list > li')];
const click = async (el) => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })); await settle(); await settle(); };

test('popup.html: нет inline-скриптов и onclick, скрипт подключён как module', () => {
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html));
  assert.ok(!/\son[a-z]+\s*=/i.test(html));
  assert.match(html, /<script type="module" src="popup\.js">/);
});

test('popup.css задаёт фиксированную ширину 380px', () => {
  assert.match(fs.readFileSync(path.join(root, 'popup', 'popup.css'), 'utf8'), /width:\s*380px/);
});

test('список: типы, заголовки, домены; текст вставляется как текст, а не HTML', () => {
  const list = items();
  assert.equal(list.length, 3);
  const quote = list.find((li) => li.textContent.includes('Первая'));
  assert.equal(quote.querySelector('blockquote').textContent, 'Первая <b>цитата</b>');
  assert.equal(quote.querySelector('blockquote b'), null);
  assert.match(quote.textContent, /Цитата/);
  assert.match(quote.textContent, /one\.example\.com/);
  const page = list.find((li) => li.textContent.includes('Статья про Node'));
  assert.match(page.textContent, /Страница/);
  assert.equal(page.querySelector('blockquote'), null);
});

test('поиск и фильтры', async () => {
  const search = document.getElementById('search');
  search.value = 'NODE';
  search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(items().length, 1);
  search.value = '';
  const filter = document.getElementById('filter');
  filter.value = 'quotes';
  filter.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(items().length, 2);
  search.value = 'zzzz';
  search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.equal(items().length, 0);
  assert.equal(document.getElementById('empty').hidden, false);
});

test('кнопка «Прочитано» переключает статус и фильтр «Непрочитанные»', async () => {
  const li = items().find((x) => x.textContent.includes('Третья'));
  await click(li.querySelector('[data-action="toggle-read"]'));
  assert.equal((await storage.getClips()).find((c) => c.text === 'Третья').read, true);
  const filter = document.getElementById('filter');
  filter.value = 'unread';
  filter.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(items().length, 2);
});

test('ссылка открывает вкладку и помечает прочитанной при autoMarkRead', async () => {
  const li = items().find((x) => x.textContent.includes('Статья про Node'));
  await click(li.querySelector('a.title'));
  assert.deepEqual(env.state.createdTabs, [{ url: 'https://two.example.org/b' }]);
  assert.equal((await storage.getClips()).find((c) => c.title === 'Статья про Node').read, true);
});

test('ссылка не помечает прочитанной при выключенном autoMarkRead', async () => {
  await storage.saveSettings({ autoMarkRead: false });
  const li = items().find((x) => x.textContent.includes('Статья про Node'));
  await click(li.querySelector('a.title'));
  assert.equal(env.state.createdTabs.length, 1);
  assert.equal((await storage.getClips()).find((c) => c.title === 'Статья про Node').read, false);
});

test('копирование: цитата копирует текст, страница копирует URL', async () => {
  const q = items().find((x) => x.textContent.includes('Третья'));
  await click(q.querySelector('[data-action="copy"]'));
  const p = items().find((x) => x.textContent.includes('Статья про Node'));
  await click(p.querySelector('[data-action="copy"]'));
  assert.deepEqual(written, ['Третья', 'https://two.example.org/b']);
});

test('удаление записи', async () => {
  const li = items().find((x) => x.textContent.includes('Третья'));
  await click(li.querySelector('[data-action="delete"]'));
  assert.equal((await storage.getClips()).length, 2);
  assert.equal(items().length, 2);
});

test('«Сохранить текущую вкладку»: сохраняет, повтор сообщает о дубле', async () => {
  env.state.activeTab = { title: 'Новая', url: 'https://new.example.com/' };
  await click(document.getElementById('save-tab'));
  assert.equal((await storage.getClips()).length, 4);
  assert.match(document.getElementById('notice').textContent, /сохранена/);
  await click(document.getElementById('save-tab'));
  assert.equal((await storage.getClips()).length, 4);
  assert.match(document.getElementById('notice').textContent, /уже сохранена/);
});

test('«Сохранить текущую вкладку»: системная страница выдаёт предупреждение и не сохраняется', async () => {
  for (const url of ['chrome://extensions', 'edge://settings']) {
    env.state.activeTab = { title: 'Sys', url };
    await click(document.getElementById('save-tab'));
    assert.match(document.getElementById('notice').textContent, /нельзя сохранить/);
    assert.ok(document.getElementById('notice').classList.contains('warn'));
  }
  assert.equal((await storage.getClips()).length, 3);
});

test('«Очистить прочитанные»', async () => {
  const li = items().find((x) => x.textContent.includes('Третья'));
  await click(li.querySelector('[data-action="toggle-read"]'));
  await click(document.getElementById('clear-read'));
  assert.equal((await storage.getClips()).length, 2);
  assert.match(document.getElementById('notice').textContent, /Удалено прочитанных: 1/);
});

test('«Экспорт JSON» скачивает web-clipper-export.json', async () => {
  await click(document.getElementById('export'));
  const link = downloads.find((d) => d.download);
  assert.equal(link.download, 'web-clipper-export.json');
  const blob = downloads.find((d) => d.size !== undefined);
  assert.equal(blob.type, 'application/json');
  assert.equal(JSON.parse(await blob.text()).length, 3);
});

test('«Настройки» открывает страницу опций', async () => {
  const before = env.state.optionsOpened;
  await click(document.getElementById('open-options'));
  assert.equal(env.state.optionsOpened, before + 1);
});

test('изменение storage из другого контекста обновляет список', async () => {
  await storage.addClip({ type: 'quote', text: 'Из фона', title: '', url: 'https://bg.example.com' });
  await settle();
  assert.equal(items().length, 4);
});
