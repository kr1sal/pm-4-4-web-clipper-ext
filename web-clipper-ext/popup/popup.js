import {
  getClips, getSettings, removeClip, toggleClipRead, setClipRead,
  clearReadClips, addClip, isSystemUrl
} from '../utils/storage.js';
import { filterClips, hostnameOf } from '../utils/filter.js';

const els = {
  saveTab: document.getElementById('save-tab'),
  notice: document.getElementById('notice'),
  search: document.getElementById('search'),
  filter: document.getElementById('filter'),
  list: document.getElementById('list'),
  empty: document.getElementById('empty'),
  clearRead: document.getElementById('clear-read'),
  exportBtn: document.getElementById('export'),
  openOptions: document.getElementById('open-options')
};

let clips = [];
let noticeTimer = null;

function showNotice(text, warn = false) {
  els.notice.textContent = text;
  els.notice.className = warn ? 'notice warn' : 'notice';
  els.notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { els.notice.hidden = true; }, 3000);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function actionButton(action, label) {
  const btn = el('button', '', label);
  btn.type = 'button';
  btn.dataset.action = action;
  return btn;
}

function renderClip(clip) {
  const li = el('li', clip.read ? 'clip read' : 'clip');
  li.dataset.id = clip.id;

  const head = el('div', 'clip-head');
  head.append(el('span', clip.type === 'quote' ? 'type quote' : 'type page', clip.type === 'quote' ? 'Цитата' : 'Страница'));
  const link = el('a', 'title', clip.title || clip.url);
  link.href = clip.url;
  link.dataset.action = 'open';
  head.append(link);
  li.append(head);

  if (clip.type === 'quote') li.append(el('blockquote', 'quote', clip.text));

  const meta = el('div', 'meta');
  const date = new Date(clip.createdAt).toLocaleString('ru-RU');
  meta.textContent = `${hostnameOf(clip.url)} · ${date}`;
  li.append(meta);

  const actions = el('div', 'actions');
  actions.append(
    actionButton('toggle-read', clip.read ? 'Не прочитано' : 'Прочитано'),
    actionButton('copy', 'Копировать'),
    actionButton('delete', 'Удалить')
  );
  li.append(actions);
  return li;
}

function render() {
  const visible = filterClips(clips, els.search.value, els.filter.value);
  els.list.replaceChildren(...visible.map(renderClip));
  els.empty.hidden = visible.length > 0;
}

async function refresh() {
  clips = await getClips();
  render();
}

async function onSaveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || isSystemUrl(tab.url)) {
    showNotice('Эту страницу нельзя сохранить: это системная страница браузера.', true);
    return;
  }
  const result = await addClip({ type: 'page', text: '', title: tab.title || '', url: tab.url });
  showNotice(result.added ? 'Страница сохранена' : 'Эта страница уже сохранена', !result.added);
  await refresh();
}

async function onListClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const item = target.closest('[data-id]');
  const clip = clips.find((c) => c.id === item?.dataset.id);
  if (!clip) return;

  switch (target.dataset.action) {
    case 'open': {
      event.preventDefault();
      await chrome.tabs.create({ url: clip.url });
      const settings = await getSettings();
      if (settings.autoMarkRead && !clip.read) await setClipRead(clip.id, true);
      break;
    }
    case 'toggle-read':
      await toggleClipRead(clip.id);
      break;
    case 'copy': {
      const value = clip.type === 'quote' ? clip.text : clip.url;
      await navigator.clipboard.writeText(value);
      showNotice('Скопировано в буфер обмена');
      break;
    }
    case 'delete':
      await removeClip(clip.id);
      break;
  }
  await refresh();
}

async function onClearRead() {
  const removed = await clearReadClips();
  showNotice(removed > 0 ? `Удалено прочитанных: ${removed}` : 'Прочитанных записей нет');
  await refresh();
}

function onExport() {
  const blob = new Blob([JSON.stringify(clips, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'web-clipper-export.json';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

els.saveTab.addEventListener('click', onSaveTab);
els.search.addEventListener('input', render);
els.filter.addEventListener('change', render);
els.list.addEventListener('click', onListClick);
els.clearRead.addEventListener('click', onClearRead);
els.exportBtn.addEventListener('click', onExport);
els.openOptions.addEventListener('click', (event) => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.clips) refresh();
});

await refresh();
