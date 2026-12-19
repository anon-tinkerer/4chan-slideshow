// Settings shared by the slideshow and the options page.
// They live in the extension's own storage, so they are the same on every site.
(() => {
  const CS = (globalThis.ContentSlideshow ??= {});

  // Key names follow KeyboardEvent.key; letters are stored lowercase, '' means "no key".
  CS.DEFAULT_HOTKEYS = {
    next: 'ArrowRight',
    prev: 'ArrowLeft',
    first: 'Home',
    pause: ' ',
    exit: 'Escape',
    fullscreen: 'Enter',
    mute: 'm',
    volumeUp: 'ArrowUp',
    volumeDown: 'ArrowDown',
    // Same keys as the Video Speed Controller extension, which can't reach the slideshow's videos.
    back10: 'z', // these two skip by `skipSeconds`; the names stay, because changed keys are saved under them
    forward10: 'x',
    slower: 's',
    faster: 'd',
    normalSpeed: 'r',
    filterAll: '1',
    filterImages: '2',
    filterVideos: '3',
    showPost: '',
    download: '',
  };

  CS.HOTKEY_LABELS = {
    next: 'Next',
    prev: 'Previous',
    first: 'Go to the first item',
    pause: 'Pause / play',
    exit: 'Close the slideshow',
    fullscreen: 'Fullscreen on / off',
    mute: 'Mute on / off',
    volumeUp: 'Volume up',
    volumeDown: 'Volume down',
    back10: 'Video: skip back',
    forward10: 'Video: skip forward',
    slower: 'Video: slower',
    faster: 'Video: faster',
    normalSpeed: 'Video: normal speed (press again for the speed before)',
    filterAll: 'Show all',
    filterImages: 'Images only',
    filterVideos: 'Videos only',
    showPost: 'Show this post',
    download: 'Download',
  };

  CS.DEFAULT_SETTINGS = {
    imageSeconds: 5, // how long each image stays up
    skipSeconds: 5, // how far Z / X go back or forward in a video
    videoEnd: 'next', // 'next' or 'loop'
    volume: 1, // 0..1, saved whenever the user changes it on a video
    defaultFilter: 'all', // 'all', 'image' or 'video'
    controlBar: 'hidden', // 'hidden': only on mouse movement or a click. 'auto': also at the start and on keys, then fades
    hotkeys: CS.DEFAULT_HOTKEYS,
  };

  function withDefaults(stored) {
    const settings = { ...CS.DEFAULT_SETTINGS, ...stored };
    const saved = stored.hotkeys || {};
    const taken = new Set(Object.values(saved).filter(Boolean));
    settings.hotkeys = {};
    for (const [action, key] of Object.entries(CS.DEFAULT_HOTKEYS)) {
      // Keys the user saved win. An action added later gets its default key only if the user isn't using it.
      settings.hotkeys[action] = action in saved ? saved[action] : taken.has(key) ? '' : key;
    }
    return settings;
  }

  CS.loadSettings = async () => withDefaults(await chrome.storage.local.get(Object.keys(CS.DEFAULT_SETTINGS)));

  CS.saveSettings = (patch) => chrome.storage.local.set(patch);

  // Calls back with the full settings whenever any of them changes (in any tab). Returns an unsubscribe function.
  CS.onSettingsChanged = (callback) => {
    const listener = (changes, area) => {
      if (area === 'local' && Object.keys(changes).some((key) => key in CS.DEFAULT_SETTINGS)) {
        CS.loadSettings().then(callback);
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  };

  CS.keyOf = (event) => (event.key.length === 1 ? event.key.toLowerCase() : event.key);

  const KEY_NAMES = {
    ' ': 'Space',
    ArrowRight: '→',
    ArrowLeft: '←',
    ArrowUp: '↑',
    ArrowDown: '↓',
    Escape: 'Esc',
  };
  CS.keyLabel = (key) => (!key ? '—' : KEY_NAMES[key] || (key.length === 1 ? key.toUpperCase() : key));
})();
