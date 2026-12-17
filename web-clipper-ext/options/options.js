import { getSettings, saveSettings } from '../utils/storage.js';

const form = document.getElementById('settings-form');
const status = document.getElementById('status');
const fields = {
  badgeColor: document.getElementById('badgeColor'),
  maxItems: document.getElementById('maxItems'),
  autoMarkRead: document.getElementById('autoMarkRead')
};

function fill(settings) {
  fields.badgeColor.value = settings.badgeColor;
  fields.maxItems.value = settings.maxItems;
  fields.autoMarkRead.checked = settings.autoMarkRead;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const saved = await saveSettings({
    badgeColor: fields.badgeColor.value,
    maxItems: Number(fields.maxItems.value),
    autoMarkRead: fields.autoMarkRead.checked
  });
  fill(saved);
  status.textContent = 'Настройки сохранены';
  setTimeout(() => { status.textContent = ''; }, 2000);
});

fill(await getSettings());
