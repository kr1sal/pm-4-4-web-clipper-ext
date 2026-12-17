export const FILTERS = ['all', 'unread', 'quotes'];

export function filterClips(clips, query = '', filter = 'all') {
  const q = query.trim().toLowerCase();
  return clips.filter((clip) => {
    if (filter === 'unread' && clip.read) return false;
    if (filter === 'quotes' && clip.type !== 'quote') return false;
    if (!q) return true;
    return [clip.text, clip.title, clip.url].some((field) => String(field || '').toLowerCase().includes(q));
  });
}

export function hostnameOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

export function badgeTextFor(unread) {
  if (unread <= 0) return '';
  return unread > 99 ? '99+' : String(unread);
}
