// Settings page. Every change is saved right away and picked up by open slideshows.
(async () => {
  const CS = globalThis.ContentSlideshow;
  const $ = (id) => document.getElementById(id);
  const IGNORED_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'Tab', 'CapsLock', 'Dead', 'Unidentified']);

  let settings = await CS.loadSettings();
  let capturing = null; // action waiting for a key press
  let statusTimer = 0;

  function showStatus(text) {
    $('status').textContent = text;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => ($('status').textContent = ''), 2500);
  }

  async function save(patch, note = 'Saved') {
    Object.assign(settings, patch);
    await CS.saveSettings(patch);
    showStatus(note);
  }

  function render() {
    for (const name of ['imageSeconds', 'skipSeconds']) {
      if (document.activeElement !== $(name)) $(name).value = settings[name];
    }
    for (const name of ['videoEnd', 'controlBar']) {
      for (const radio of document.querySelectorAll(`input[name="${name}"]`)) radio.checked = radio.value === settings[name];
    }
    $('defaultFilter').value = settings.defaultFilter;
    $('volume').textContent = `${Math.round(settings.volume * 100)}%`;
    renderKeys();
  }

  function renderKeys() {
    const rows = Object.entries(CS.HOTKEY_LABELS).map(([action, label]) => {
      const row = document.createElement('tr');
      const name = document.createElement('th');
      name.scope = 'row';
      name.textContent = label;
      const cell = document.createElement('td');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'key';
      const waiting = capturing === action;
      button.classList.toggle('waiting', waiting);
      button.textContent = waiting ? 'Press a key…' : CS.keyLabel(settings.hotkeys[action]);
      button.setAttribute('aria-label', `${label}: ${waiting ? 'press a key' : CS.keyLabel(settings.hotkeys[action])}`);
      button.addEventListener('click', () => {
        capturing = capturing === action ? null : action;
        renderKeys();
        if (capturing) document.querySelector('.key.waiting')?.focus();
      });
      cell.append(button);
      row.append(name, cell);
      return row;
    });
    $('hotkeys').replaceChildren(...rows);
  }

  for (const name of ['imageSeconds', 'skipSeconds']) {
    $(name).addEventListener('change', (event) => {
      const seconds = Math.min(600, Math.max(1, parseFloat(event.target.value) || CS.DEFAULT_SETTINGS[name]));
      event.target.value = seconds;
      save({ [name]: seconds });
    });
  }

  for (const radio of document.querySelectorAll('input[name="videoEnd"], input[name="controlBar"]')) {
    radio.addEventListener('change', () => save({ [radio.name]: radio.value }));
  }

  $('defaultFilter').addEventListener('change', (event) => save({ defaultFilter: event.target.value }));

  $('resetKeys').addEventListener('click', () => {
    capturing = null;
    save({ hotkeys: { ...CS.DEFAULT_HOTKEYS } }, 'Keys reset').then(renderKeys);
  });

  window.addEventListener(
    'keydown',
    (event) => {
      if (!capturing || IGNORED_KEYS.has(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const action = capturing;
      capturing = null;
      const key = event.key === 'Backspace' || event.key === 'Delete' ? '' : CS.keyOf(event);
      const hotkeys = { ...settings.hotkeys };
      let note = 'Saved';
      if (key) {
        for (const [other, otherKey] of Object.entries(hotkeys)) {
          if (other !== action && otherKey === key) {
            hotkeys[other] = '';
            note = `Saved. ${CS.keyLabel(key)} no longer does “${CS.HOTKEY_LABELS[other]}”.`;
          }
        }
      }
      hotkeys[action] = key;
      save({ hotkeys }, note).then(renderKeys);
    },
    true,
  );

  // Clicking anywhere else cancels waiting for a key.
  document.addEventListener('click', (event) => {
    if (capturing && !event.target.closest('.key')) {
      capturing = null;
      renderKeys();
    }
  });

  CS.onSettingsChanged((latest) => {
    settings = latest;
    render();
  });

  render();
})();
