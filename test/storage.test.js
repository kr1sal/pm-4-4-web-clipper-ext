import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createChrome } from './helpers/chromeMock.js';

const env = createChrome();
globalThis.chrome = env.chrome;
const storage = await import('../web-clipper-ext/utils/storage.js');
const { filterClips, badgeTextFor, hostnameOf } = await import('../web-clipper-ext/utils/filter.js');

beforeEach(async () => {
  await chrome.storage.local.clear();
  await chrome.storage.sync.clear();
});

const quote = (text, url = 'https://example.com/a') => ({ type: 'quote', text, title: 'T', url });

test('addClip: структура записи', async () => {
  const res = await storage.addClip(quote('Привет'));
  assert.equal(res.added, true);
  const c = res.clip;
  assert.match(c.id, /^[0-9a-f-]{36}$/);
  assert.equal(c.type, 'quote');
  assert.equal(c.text, 'Привет');
  assert.equal(c.title, 'T');
  assert.equal(c.url, 'https://example.com/a');
  assert.equal(c.read, false);
  assert.ok(!Number.isNaN(Date.parse(c.createdAt)));
  assert.deepEqual(await storage.getClips(), [c]);
});

test('addClip: новые записи сверху', async () => {
  await storage.addClip(quote('one'));
  await storage.addClip(quote('two'));
  assert.deepEqual((await storage.getClips()).map((c) => c.text), ['two', 'one']);
});

test('addClip: дубль (url + text) не добавляется', async () => {
  await storage.addClip(quote('same'));
  const res = await storage.addClip(quote('same'));
  assert.deepEqual(res, { added: false, reason: 'duplicate' });
  assert.equal((await storage.getClips()).length, 1);
});

test('addClip: тот же url с другим text или тот же text с другим url не дубль', async () => {
  await storage.addClip(quote('same'));
  assert.equal((await storage.addClip(quote('other'))).added, true);
  assert.equal((await storage.addClip(quote('same', 'https://example.com/b'))).added, true);
});

test('addClip: страница дублируется по url', async () => {
  const page = { type: 'page', text: '', title: 'P', url: 'https://example.com/p' };
  assert.equal((await storage.addClip(page)).added, true);
  assert.deepEqual(await storage.addClip(page), { added: false, reason: 'duplicate' });
});

test('addClip: неверный type, пустая цитата, страница без url', async () => {
  await assert.rejects(storage.addClip({ type: 'note', text: 'x', url: 'https://a.b' }), /type/);
  await assert.rejects(storage.addClip(quote('   ')), /Пустая/);
  await assert.rejects(storage.addClip({ type: 'page', title: 'x', url: '' }), /URL/);
  await assert.rejects(storage.addClip(null), /type/);
});

test('addClip: лимит maxItems удаляет самые старые', async () => {
  await storage.saveSettings({ maxItems: 10 });
  for (let i = 1; i <= 13; i++) await storage.addClip(quote(`q${i}`));
  const clips = await storage.getClips();
  assert.equal(clips.length, 10);
  assert.equal(clips[0].text, 'q13');
  assert.equal(clips[9].text, 'q4');
});

test('addClip: параллельные вызовы не теряют записи', async () => {
  await Promise.all(Array.from({ length: 20 }, (_, i) => storage.addClip(quote(`p${i}`))));
  assert.equal((await storage.getClips()).length, 20);
});

test('removeClip', async () => {
  const { clip } = await storage.addClip(quote('a'));
  assert.equal(await storage.removeClip('nope'), false);
  assert.equal(await storage.removeClip(clip.id), true);
  assert.deepEqual(await storage.getClips(), []);
});

test('toggleClipRead и setClipRead', async () => {
  const { clip } = await storage.addClip(quote('a'));
  assert.equal((await storage.toggleClipRead(clip.id)).read, true);
  assert.equal((await storage.toggleClipRead(clip.id)).read, false);
  assert.equal((await storage.setClipRead(clip.id, true)).read, true);
  assert.equal((await storage.getClips())[0].read, true);
  assert.equal(await storage.toggleClipRead('nope'), null);
});

test('clearReadClips удаляет только прочитанные и возвращает число', async () => {
  const a = (await storage.addClip(quote('a'))).clip;
  await storage.addClip(quote('b'));
  const c = (await storage.addClip(quote('c'))).clip;
  await storage.setClipRead(a.id, true);
  await storage.setClipRead(c.id, true);
  assert.equal(await storage.clearReadClips(), 2);
  assert.deepEqual((await storage.getClips()).map((x) => x.text), ['b']);
  assert.equal(await storage.clearReadClips(), 0);
});

test('getSettings: значения по умолчанию', async () => {
  assert.deepEqual(await storage.getSettings(), { badgeColor: '#1f1f1f', maxItems: 50, autoMarkRead: true });
});

test('saveSettings: сохраняет в sync, а не в local', async () => {
  const saved = await storage.saveSettings({ badgeColor: '#ff0000', maxItems: 80, autoMarkRead: false });
  assert.deepEqual(saved, { badgeColor: '#ff0000', maxItems: 80, autoMarkRead: false });
  assert.deepEqual(env.data.sync.settings, saved);
  assert.equal(env.data.local.settings, undefined);
  assert.deepEqual(await storage.getSettings(), saved);
});

test('saveSettings: частичное обновление и нормализация', async () => {
  await storage.saveSettings({ maxItems: 5 });
  assert.equal((await storage.getSettings()).maxItems, 10);
  await storage.saveSettings({ maxItems: 999 });
  assert.equal((await storage.getSettings()).maxItems, 200);
  await storage.saveSettings({ maxItems: 'abc', badgeColor: 'red', autoMarkRead: 'yes' });
  assert.deepEqual(await storage.getSettings(), { badgeColor: '#1f1f1f', maxItems: 50, autoMarkRead: true });
});

test('isSystemUrl', () => {
  for (const u of ['chrome://extensions', 'edge://settings', 'about:blank', 'chrome-extension://abc/x.html', '', undefined, 'not a url', 'view-source:https://a.b']) {
    assert.equal(storage.isSystemUrl(u), true, String(u));
  }
  for (const u of ['https://example.com', 'http://localhost:3000/x']) assert.equal(storage.isSystemUrl(u), false, u);
});

test('filterClips: поиск без учёта регистра по тексту, заголовку и URL', () => {
  const clips = [
    { id: 1, type: 'quote', text: 'Hello World', title: 'A', url: 'https://x.io/1', read: false },
    { id: 2, type: 'page', text: '', title: 'Документация NODE', url: 'https://y.io/2', read: true },
    { id: 3, type: 'quote', text: 'другое', title: 'B', url: 'https://z.io/FOO', read: true }
  ];
  assert.deepEqual(filterClips(clips, 'hello').map((c) => c.id), [1]);
  assert.deepEqual(filterClips(clips, 'node').map((c) => c.id), [2]);
  assert.deepEqual(filterClips(clips, 'foo').map((c) => c.id), [3]);
  assert.deepEqual(filterClips(clips, '  ДРУГОЕ ').map((c) => c.id), [3]);
  assert.deepEqual(filterClips(clips, '', 'unread').map((c) => c.id), [1]);
  assert.deepEqual(filterClips(clips, '', 'quotes').map((c) => c.id), [1, 3]);
  assert.deepEqual(filterClips(clips, 'io', 'quotes').map((c) => c.id), [1, 3]);
  assert.deepEqual(filterClips(clips, 'zzz'), []);
});

test('badgeTextFor: 0 -> пусто, >99 -> 99+', () => {
  assert.equal(badgeTextFor(0), '');
  assert.equal(badgeTextFor(1), '1');
  assert.equal(badgeTextFor(99), '99');
  assert.equal(badgeTextFor(100), '99+');
  assert.equal(badgeTextFor(5000), '99+');
});

test('hostnameOf', () => {
  assert.equal(hostnameOf('https://sub.example.com:8080/p?q=1'), 'sub.example.com');
  assert.equal(hostnameOf('garbage'), '');
});
