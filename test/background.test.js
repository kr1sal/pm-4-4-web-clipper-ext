import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createChrome, settle } from './helpers/chromeMock.js';

const env = createChrome();
globalThis.chrome = env.chrome;
const storage = await import('../web-clipper-ext/utils/storage.js');

let instance = 0;
async function loadBackground() {
  env.sleep();
  await import(`../web-clipper-ext/background.js?i=${++instance}`);
}

beforeEach(async () => {
  mock.timers.reset();
  await chrome.storage.local.clear();
  await chrome.storage.sync.clear();
  env.state.badgeText = '';
  env.state.badgeColor = null;
  env.state.activeTab = null;
  await loadBackground();
  await settle();
  env.state.badgeText = '';
});

const tab = { title: 'Страница', url: 'https://example.com/page' };

test('обработчики регистрируются синхронно на верхнем уровне', () => {
  assert.equal(chrome.runtime.onInstalled.listeners.length, 1);
  assert.equal(chrome.runtime.onStartup.listeners.length, 1);
  assert.equal(chrome.contextMenus.onClicked.listeners.length, 1);
  assert.equal(chrome.commands.onCommand.listeners.length, 1);
  assert.equal(chrome.storage.onChanged.listeners.length, 1);
});

test('onInstalled создаёт два пункта меню и не дублирует при повторе', async () => {
  await chrome.runtime.onInstalled.fire({ reason: 'install' });
  assert.deepEqual(env.state.menus.map((m) => [m.id, m.contexts]), [
    ['save-selection', ['selection']],
    ['save-page', ['page']]
  ]);
  await chrome.runtime.onInstalled.fire({ reason: 'update' });
  assert.equal(env.state.menus.length, 2);
});

test('меню: сохранение выделенного текста как quote', async () => {
  await chrome.contextMenus.onClicked.fire({ menuItemId: 'save-selection', selectionText: 'Важная цитата' }, tab);
  const clips = await storage.getClips();
  assert.equal(clips.length, 1);
  assert.deepEqual([clips[0].type, clips[0].text, clips[0].title, clips[0].url], ['quote', 'Важная цитата', tab.title, tab.url]);
  assert.equal(env.state.badgeText, 'OK');
});

test('меню: сохранение страницы как page', async () => {
  await chrome.contextMenus.onClicked.fire({ menuItemId: 'save-page' }, tab);
  const [clip] = await storage.getClips();
  assert.deepEqual([clip.type, clip.title, clip.url], ['page', tab.title, tab.url]);
});

test('меню: без selectionText и чужой id ничего не сохраняют', async () => {
  await chrome.contextMenus.onClicked.fire({ menuItemId: 'save-selection', selectionText: '' }, tab);
  await chrome.contextMenus.onClicked.fire({ menuItemId: 'other', selectionText: 'x' }, tab);
  assert.equal((await storage.getClips()).length, 0);
});

test('бейдж: счётчик непрочитанных после сохранения', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  await chrome.contextMenus.onClicked.fire({ menuItemId: 'save-selection', selectionText: 'один' }, tab);
  assert.equal(env.state.badgeText, 'OK');
  mock.timers.tick(800);
  await settle();
  assert.equal(env.state.badgeText, '1');
});

test('бейдж: после "OK" через 800 мс возвращается актуальный счётчик', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  await chrome.contextMenus.onClicked.fire({ menuItemId: 'save-selection', selectionText: 'a' }, tab);
  await chrome.contextMenus.onClicked.fire({ menuItemId: 'save-selection', selectionText: 'b' }, tab);
  mock.timers.tick(799);
  await settle();
  assert.equal(env.state.badgeText, 'OK');
  mock.timers.tick(1);
  await settle();
  assert.equal(env.state.badgeText, '2');
});

test('бейдж: прочитанные не считаются, 0 даёт пустую строку', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { clip } = await storage.addClip({ type: 'quote', text: 'a', title: '', url: 'https://a.b' });
  await settle();
  assert.equal(env.state.badgeText, '1');
  await storage.setClipRead(clip.id, true);
  await settle();
  assert.equal(env.state.badgeText, '');
});

test('бейдж: больше 99 показывает 99+', async () => {
  const clips = Array.from({ length: 120 }, (_, i) => ({ id: String(i), type: 'quote', text: String(i), title: '', url: 'https://a.b', createdAt: new Date().toISOString(), read: false }));
  await chrome.storage.local.set({ clips });
  await settle();
  assert.equal(env.state.badgeText, '99+');
});

test('бейдж: смена цвета в настройках применяется мгновенно', async () => {
  await storage.saveSettings({ badgeColor: '#ff5500' });
  await settle();
  assert.equal(env.state.badgeColor, '#ff5500');
});

test('onStartup и onInstalled обновляют бейдж', async () => {
  await chrome.storage.local.set({ clips: [{ id: '1', type: 'quote', text: 'a', title: '', url: 'https://a.b', createdAt: '', read: false }] });
  await settle();
  env.state.badgeText = '?';
  await chrome.runtime.onStartup.fire();
  await settle();
  assert.equal(env.state.badgeText, '1');
  env.state.badgeText = '?';
  await chrome.runtime.onInstalled.fire({ reason: 'update' });
  await settle();
  assert.equal(env.state.badgeText, '1');
});

test('хоткей save-current-tab сохраняет активную вкладку и мигает OK', async () => {
  env.state.activeTab = tab;
  await chrome.commands.onCommand.fire('save-current-tab');
  const [clip] = await storage.getClips();
  assert.deepEqual([clip.type, clip.url], ['page', tab.url]);
  assert.equal(env.state.badgeText, 'OK');
});

test('хоткей: повтор даёт DUP и не создаёт дубль', async () => {
  env.state.activeTab = tab;
  await chrome.commands.onCommand.fire('save-current-tab');
  await chrome.commands.onCommand.fire('save-current-tab');
  assert.equal((await storage.getClips()).length, 1);
  assert.equal(env.state.badgeText, 'DUP');
});

test('хоткей: системная страница не сохраняется (ERR)', async () => {
  env.state.activeTab = { title: 'Расширения', url: 'chrome://extensions' };
  await chrome.commands.onCommand.fire('save-current-tab');
  assert.equal((await storage.getClips()).length, 0);
  assert.equal(env.state.badgeText, 'ERR');
});

test('хоткей: другая команда и отсутствие вкладки игнорируются', async () => {
  env.state.activeTab = tab;
  await chrome.commands.onCommand.fire('other');
  assert.equal((await storage.getClips()).length, 0);
  env.state.activeTab = null;
  await chrome.commands.onCommand.fire('save-current-tab');
  assert.equal((await storage.getClips()).length, 0);
});

test('отказоустойчивость: после "сна" Service Worker состояние берётся из storage', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  await chrome.contextMenus.onClicked.fire({ menuItemId: 'save-selection', selectionText: 'до сна' }, tab);
  await loadBackground();
  await chrome.contextMenus.onClicked.fire({ menuItemId: 'save-selection', selectionText: 'после сна' }, tab);
  mock.timers.tick(800);
  await settle();
  assert.equal((await storage.getClips()).length, 2);
  assert.equal(env.state.badgeText, '2');
});
