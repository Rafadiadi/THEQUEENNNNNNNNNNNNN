// Preferences of this device. Everything here takes effect at once and is
// stored in the browser; unknown or damaged values fall back to the defaults.
const KEY = 'pion-settings';
export const DEFAULTS = { sound: false, volume: 50, celebrate: true, showMoves: true, autoQueen: false, learn: true, savePgn: true };

export class Settings {
  constructor(storage = null) {
    this.storage = storage;
    Object.assign(this, DEFAULTS);
    try {
      const saved = JSON.parse(storage?.getItem(KEY) || 'null') || {};
      for (const [name, value] of Object.entries(DEFAULTS)) if (typeof saved[name] === typeof value) this[name] = saved[name];
      this.volume = Math.max(0, Math.min(100, Math.round(this.volume) || 0));
    } catch {}
  }
  set(name, value) {
    if (!Object.hasOwn(DEFAULTS, name)) return;
    this[name] = value;
    try { this.storage?.setItem(KEY, JSON.stringify(Object.fromEntries(Object.keys(DEFAULTS).map(key => [key, this[key]])))); } catch {}
  }
}

// The game in progress, the chosen engine and what the coach learned stay.
const PREFERENCES = [KEY, 'pion-board-view', 'pion-hints-enabled', 'pion-hint-level', 'pion-hint-style', 'pion-bot-level', 'pion-favor-bottom'];
export function resetPreferences(storage) {
  for (const key of PREFERENCES) try { storage?.removeItem(key); } catch {}
}

// Wires the dialog. `invoke` exists only in the Windows app.
export function setupSettings({ settings, invoke = null, onView, currentView, onChange, forgetLines, forgetLessons, reload, storage }) {
  const $ = id => document.getElementById(id);
  const switches = { setSound: 'sound', setCelebrate: 'celebrate', setShowMoves: 'showMoves', setAutoQueen: 'autoQueen', setLearn: 'learn', setSavePgn: 'savePgn' };
  const show = () => {
    for (const [id, name] of Object.entries(switches)) $(id).checked = settings[name];
    $('setView').value = currentView();
    $('setVolume').value = settings.volume;
    $('setVolume').disabled = !settings.sound;
    $('volumeText').textContent = `${settings.volume}%`;
  };
  for (const [id, name] of Object.entries(switches)) $(id).onchange = () => { settings.set(name, $(id).checked); show(); onChange(name); };
  $('setView').onchange = () => onView($('setView').value);
  $('setVolume').oninput = () => { settings.set('volume', Number($('setVolume').value)); show(); };
  $('setVolume').onchange = () => onChange('volume');
  $('forgetLines').onclick = () => { forgetLines(); $('forgetStatus').textContent = 'Sudah dilupakan.'; };
  // Deleting and resetting need a second click on the same button.
  let armed = false, erasing = false;
  const disarm = () => { armed = erasing = false; $('resetSettings').textContent = 'Kembalikan'; $('forgetLessons').textContent = 'Hapus'; };
  $('forgetLessons').onclick = () => {
    if (!erasing) { erasing = true; $('forgetLessons').textContent = 'Klik lagi untuk yakin'; return; }
    forgetLessons(); disarm(); $('lessonStatus').textContent = 'Riwayat dan pelajaran sudah dihapus.';
  };
  $('resetSettings').onclick = () => {
    if (!armed) { armed = true; $('resetSettings').textContent = 'Klik lagi untuk yakin'; return; }
    resetPreferences(storage); reload();
  };
  $('settingsBtn').onclick = () => { disarm(); $('forgetStatus').textContent = ''; $('lessonStatus').textContent = ''; $('updateStatus').textContent = ''; show(); $('settingsDialog').showModal(); };

  if (!invoke) return;
  $('appSettings').hidden = false;
  invoke('games_folder').then(folder => { $('gamesFolder').textContent = folder; }).catch(() => {});
  $('openGames').onclick = () => invoke('open_games').catch(() => { $('gamesFolder').textContent = 'Folder partai tidak bisa dibuka.'; });
  invoke('app_info').then(({ version, autoUpdate }) => { $('appVersion').textContent = `Versi ${version}`; $('setAutoUpdate').checked = autoUpdate; }).catch(() => {});
  $('setAutoUpdate').onchange = () => invoke('set_auto_update', { enabled: $('setAutoUpdate').checked }).catch(() => { $('updateStatus').textContent = 'Pilihan ini gagal disimpan.'; });
  $('checkUpdate').onclick = async () => {
    $('checkUpdate').disabled = true;
    $('updateStatus').textContent = 'Mengecek…';
    try { $('updateStatus').textContent = await invoke('check_update') ? 'Pembaruan ditunda.' : 'Ini sudah versi terbaru.'; }
    catch { $('updateStatus').textContent = 'Pembaruan tidak bisa dicek. Bisa karena internet terputus atau GitHub sedang tidak menjawab.'; }
    $('checkUpdate').disabled = false;
  };
}
