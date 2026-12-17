export const CLIP_TYPES = ['quote', 'page'];

export const DEFAULT_SETTINGS = {
  badgeColor: '#1f1f1f',
  maxItems: 50,
  autoMarkRead: true
};

export const MAX_ITEMS_RANGE = { min: 10, max: 200 };

const SYSTEM_URL_PREFIXES = [
  'chrome:', 'chrome-extension:', 'chrome-search:', 'edge:', 'about:', 'devtools:',
  'view-source:', 'brave:', 'vivaldi:', 'opera:', 'browser:', 'chrome-untrusted:'
];

let queue = Promise.resolve();

function withLock(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

export function isSystemUrl(url) {
  if (typeof url !== 'string' || url.length === 0) return true;
  const lower = url.trim().toLowerCase();
  if (SYSTEM_URL_PREFIXES.some((p) => lower.startsWith(p))) return true;
  try {
    new URL(url);
    return false;
  } catch {
    return true;
  }
}

export async function getSettings() {
  const { settings } = await chrome.storage.sync.get({ settings: {} });
  return normalizeSettings({ ...DEFAULT_SETTINGS, ...settings });
}

export function normalizeSettings(raw) {
  const color = typeof raw.badgeColor === 'string' && /^#[0-9a-f]{6}$/i.test(raw.badgeColor)
    ? raw.badgeColor
    : DEFAULT_SETTINGS.badgeColor;
  let max = Math.round(Number(raw.maxItems));
  if (!Number.isFinite(max)) max = DEFAULT_SETTINGS.maxItems;
  max = Math.min(MAX_ITEMS_RANGE.max, Math.max(MAX_ITEMS_RANGE.min, max));
  const auto = typeof raw.autoMarkRead === 'boolean' ? raw.autoMarkRead : DEFAULT_SETTINGS.autoMarkRead;
  return { badgeColor: color, maxItems: max, autoMarkRead: auto };
}

export async function saveSettings(settings) {
  const current = await getSettings();
  const next = normalizeSettings({ ...current, ...settings });
  await chrome.storage.sync.set({ settings: next });
  return next;
}

export async function getClips() {
  const { clips = [] } = await chrome.storage.local.get({ clips: [] });
  return clips;
}

export function addClip(data) {
  return withLock(async () => {
    if (!data || !CLIP_TYPES.includes(data.type)) {
      throw new Error(`type должен быть одним из: ${CLIP_TYPES.join(', ')}`);
    }
    const text = typeof data.text === 'string' ? data.text : '';
    const url = typeof data.url === 'string' ? data.url : '';
    if (data.type === 'quote' && text.trim() === '') throw new Error('Пустая цитата');
    if (data.type === 'page' && url === '') throw new Error('У страницы нет URL');

    const clips = await getClips();
    if (clips.some((c) => c.url === url && c.text === text)) {
      return { added: false, reason: 'duplicate' };
    }
    const clip = {
      id: crypto.randomUUID(),
      type: data.type,
      text,
      title: typeof data.title === 'string' ? data.title : '',
      url,
      createdAt: new Date().toISOString(),
      read: false
    };
    const { maxItems } = await getSettings();
    const next = [clip, ...clips].slice(0, maxItems);
    await chrome.storage.local.set({ clips: next });
    return { added: true, clip };
  });
}

export function removeClip(id) {
  return withLock(async () => {
    const clips = await getClips();
    const next = clips.filter((c) => c.id !== id);
    if (next.length === clips.length) return false;
    await chrome.storage.local.set({ clips: next });
    return true;
  });
}

export function setClipRead(id, read) {
  return withLock(async () => {
    const clips = await getClips();
    const clip = clips.find((c) => c.id === id);
    if (!clip) return null;
    if (clip.read !== read) {
      clip.read = read;
      await chrome.storage.local.set({ clips });
    }
    return clip;
  });
}

export function toggleClipRead(id) {
  return withLock(async () => {
    const clips = await getClips();
    const clip = clips.find((c) => c.id === id);
    if (!clip) return null;
    clip.read = !clip.read;
    await chrome.storage.local.set({ clips });
    return clip;
  });
}

export function clearReadClips() {
  return withLock(async () => {
    const clips = await getClips();
    const next = clips.filter((c) => !c.read);
    const removed = clips.length - next.length;
    if (removed > 0) await chrome.storage.local.set({ clips: next });
    return removed;
  });
}
