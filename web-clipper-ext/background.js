import { addClip, getClips, getSettings, isSystemUrl } from './utils/storage.js';
import { badgeTextFor } from './utils/filter.js';

const FLASH_MS = 800;
const OK_COLOR = '#2e7d32';
const WARN_COLOR = '#b00020';

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'save-selection',
      title: 'Сохранить цитату в Web Clipper',
      contexts: ['selection']
    });
    chrome.contextMenus.create({
      id: 'save-page',
      title: 'Сохранить страницу в Web Clipper',
      contexts: ['page']
    });
  });
}

async function updateBadge() {
  const [clips, settings] = await Promise.all([getClips(), getSettings()]);
  const unread = clips.filter((clip) => !clip.read).length;
  await chrome.action.setBadgeText({ text: badgeTextFor(unread) });
  await chrome.action.setBadgeBackgroundColor({ color: settings.badgeColor });
}

async function flashBadge(text, color = OK_COLOR) {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
  setTimeout(() => {
    updateBadge();
  }, FLASH_MS);
}

async function saveAndReport(data) {
  if (data.type === 'page' && isSystemUrl(data.url)) {
    await flashBadge('ERR', WARN_COLOR);
    return { added: false, reason: 'system-url' };
  }
  const result = await addClip(data);
  if (result.added) {
    await flashBadge('OK');
  } else {
    await flashBadge('DUP', WARN_COLOR);
  }
  return result;
}

chrome.runtime.onInstalled.addListener(() => {
  createMenus();
  updateBadge();
});

chrome.runtime.onStartup.addListener(() => {
  updateBadge();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const url = tab?.url || info.pageUrl || '';
  const title = tab?.title || '';
  if (info.menuItemId === 'save-selection' && info.selectionText) {
    return saveAndReport({ type: 'quote', text: info.selectionText, title, url });
  }
  if (info.menuItemId === 'save-page') {
    return saveAndReport({ type: 'page', text: '', title, url });
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'save-current-tab') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  return saveAndReport({ type: 'page', text: '', title: tab.title || '', url: tab.url || '' });
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if ((areaName === 'local' && changes.clips) || (areaName === 'sync' && changes.settings)) {
    updateBadge();
  }
});
