// The viewer's screen: stage, timer bar, control bar, messages. Builds the DOM and offers small
// methods to update it; all decisions are made in viewer.js.
(() => {
  const CS = (globalThis.ContentSlideshow ??= {});

  const IDLE_MS = 2500; // the control bar fades out after this long without mouse movement

  const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  const ICONS = {
    prev: svg('<path d="M15 5l-7 7 7 7"/>'),
    next: svg('<path d="M9 5l7 7-7 7"/>'),
    pause: svg('<rect class="solid" x="6" y="5" width="4" height="14" rx="1"/><rect class="solid" x="14" y="5" width="4" height="14" rx="1"/>'),
    play: svg('<path class="solid" d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.6-6.8a.8.8 0 0 0 0-1.4L9.2 4.5a.8.8 0 0 0-1.2.7z"/>'),
    showPost: svg('<path d="M14 4h6v6M20 4l-8 8M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>'),
    download: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
    settings: svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
    fullscreen: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
    exitFullscreen: svg('<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>'),
    exit: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    volume: svg('<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>'),
    muted: svg('<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M16 10l4 4M20 10l-4 4"/>'),
  };

  const TEMPLATE = `
<div class="root" tabindex="-1" role="dialog" aria-label="Slideshow">
  <div class="stage"></div>
  <div class="timer"><div class="timer-fill"></div></div>
  <div class="spinner"></div>
  <div class="flash"></div>
  <div class="loading" hidden><span class="dot"></span><span class="loading-text"></span></div>
  <div class="toast" role="status" aria-live="polite"></div>
  <div class="mini-count" aria-hidden="true"></div>
  <div class="panel-wrap"><div class="panel" role="alertdialog"><h2></h2><p></p><div class="actions"></div></div></div>
  <div class="bar">
    <div class="row seek-row">
      <span class="time time-cur">0:00</span>
      <input class="seek" type="range" min="0" max="1000" value="0" aria-label="Position in video">
      <span class="time time-dur">0:00</span>
    </div>
    <div class="row">
      <button data-action="prev">${ICONS.prev}</button>
      <button data-action="pause" class="pause-btn">${ICONS.pause}</button>
      <button data-action="next">${ICONS.next}</button>
      <span class="counter"></span>
      <span class="sep"></span>
      <div class="filters" role="group" aria-label="Show">
        <button data-action="filterAll" data-filter="all">All <span class="count"></span></button>
        <button data-action="filterImages" data-filter="image">Images <span class="count"></span></button>
        <button data-action="filterVideos" data-filter="video">Videos <span class="count"></span></button>
      </div>
      <div class="volume">
        <button data-action="mute" class="mute-btn">${ICONS.volume}</button>
        <input class="vol" type="range" min="0" max="100" value="100" aria-label="Volume">
      </div>
      <span class="sep"></span>
      <button data-action="showPost">${ICONS.showPost}</button>
      <button data-action="download">${ICONS.download}</button>
      <button data-action="settings">${ICONS.settings}</button>
      <button data-action="fullscreen" class="fs-btn">${ICONS.fullscreen}</button>
      <button data-action="exit">${ICONS.exit}</button>
    </div>
  </div>
</div>`;

  const BUTTON_TITLES = {
    prev: 'Previous',
    pause: 'Pause',
    next: 'Next',
    filterAll: 'Show all',
    filterImages: 'Images only',
    filterVideos: 'Videos only',
    mute: 'Mute',
    download: 'Download',
    settings: 'Settings',
    fullscreen: 'Fullscreen',
    exit: 'Close',
  };

  const clock = (seconds) => {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const s = Math.floor(seconds % 60).toString().padStart(2, '0');
    const m = Math.floor(seconds / 60) % 60;
    const h = Math.floor(seconds / 3600);
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  };

  /**
   * Builds the viewer inside `shadow` and returns its controller.
   * on.action(name)   a button was clicked (same names as the hotkey actions, plus 'settings')
   * on.seek(fraction) the video position slider moved
   * on.volume(value)  the volume slider moved (0..1)
   */
  CS.buildViewerUI = (shadow, on) => {
    shadow.innerHTML = `<style>${CS.VIEWER_CSS}</style>${TEMPLATE}`;
    const $ = (selector) => shadow.querySelector(selector);
    const root = $('.root');
    const stage = $('.stage');
    const timerFill = $('.timer-fill');
    const bar = $('.bar');
    const seek = $('.seek');
    const vol = $('.vol');
    const toastEl = $('.toast');
    const loading = $('.loading');
    const spinner = $('.spinner');
    const flashEl = $('.flash');
    const panelTitle = $('.panel h2');
    const panelText = $('.panel p');
    const panelActions = $('.actions');
    const showPostBtn = $('[data-action="showPost"]');
    let idleTimer = 0;
    let toastTimer = 0;
    let spinnerTimer = 0;
    let seeking = false;

    const setFill = (input) => input.style.setProperty('--fill', `${((input.value - input.min) / (input.max - input.min)) * 100}%`);

    bar.addEventListener('click', (event) => {
      event.stopPropagation(); // clicks on the bar never count as clicks on the picture
      const button = event.target.closest('[data-action]');
      if (!button) return;
      button.blur();
      on.action(button.dataset.action);
    });
    seek.addEventListener('input', () => {
      seeking = true;
      setFill(seek);
      on.seek(seek.value / 1000);
    });
    seek.addEventListener('change', () => {
      seeking = false;
    });
    vol.addEventListener('input', () => {
      setFill(vol);
      on.volume(vol.value / 100);
    });

    const ui = {
      root,
      stage,

      // Mouse movement or a click: show the control bar and cursor, then fade them out.
      wake() {
        root.classList.remove('idle');
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          if (!bar.matches(':hover')) root.classList.add('idle');
          else ui.wake();
        }, IDLE_MS);
      },

      // Start, key presses, messages: show the bar too, unless it is set to appear only for the mouse.
      nudge() {
        if (!ui.onDemand) ui.wake();
      },

      // 'auto': shown at the start, on keys and with messages. 'hidden': only on mouse movement or a click.
      setBarMode(mode) {
        ui.onDemand = mode === 'hidden';
        root.classList.toggle('on-demand', ui.onDemand);
      },

      showMedia(el, type) {
        stage.replaceChildren(el);
        root.classList.toggle('is-video', type === 'video');
      },

      clearMedia() {
        stage.replaceChildren();
        root.classList.remove('is-video');
      },

      // Fraction of the current item's time that is left (1 = all of it).
      setProgress(fraction) {
        timerFill.style.transform = `scaleX(${Math.min(1, Math.max(0, fraction))})`;
      },

      // Video position, or an image's timer (not draggable), so the bar looks the same for both.
      setTimeline(current, duration, seekable) {
        $('.time-cur').textContent = clock(current);
        $('.time-dur').textContent = clock(duration);
        seek.disabled = !seekable;
        if (!seeking) {
          seek.value = duration ? Math.round((current / duration) * 1000) : 0;
          setFill(seek);
        }
      },

      setCounter(position, total, pageNumber) {
        const counter = $('.counter');
        counter.textContent = total ? `${position || '–'} / ${total}` : '0 / 0';
        $('.mini-count').textContent = total ? `${position || '–'} / ${total}` : '';
        if (pageNumber != null) {
          const page = document.createElement('span');
          page.className = 'page';
          page.textContent = ` · Page ${pageNumber}`;
          counter.append(page);
        }
      },

      setCounts(counts) {
        $('[data-filter="all"] .count').textContent = counts.all;
        $('[data-filter="image"] .count').textContent = counts.image;
        $('[data-filter="video"] .count').textContent = counts.video;
      },

      setActiveFilter(filter) {
        for (const button of shadow.querySelectorAll('[data-filter]')) {
          button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
        }
      },

      setPaused(paused) {
        const button = $('.pause-btn');
        button.innerHTML = paused ? ICONS.play : ICONS.pause;
        button.dataset.label = paused ? 'Play' : 'Pause';
        ui.refreshTitle(button);
      },

      setVolume(volume, muted) {
        vol.value = Math.round(volume * 100);
        setFill(vol);
        const button = $('.mute-btn');
        const silent = muted || volume === 0;
        button.innerHTML = silent ? ICONS.muted : ICONS.volume;
        button.dataset.label = silent ? 'Unmute' : 'Mute';
        ui.refreshTitle(button);
      },

      setFullscreen(isFullscreen) {
        const button = $('.fs-btn');
        button.innerHTML = isFullscreen ? ICONS.exitFullscreen : ICONS.fullscreen;
        button.dataset.label = isFullscreen ? 'Exit fullscreen' : 'Fullscreen';
        ui.refreshTitle(button);
      },

      setPostTooltip(text) {
        showPostBtn.title = text;
        showPostBtn.setAttribute('aria-label', text);
        showPostBtn.disabled = !text;
      },

      // Shows each button's hotkey in its tooltip, e.g. "Next (→)".
      setKeyHints(hotkeys) {
        ui.hotkeys = hotkeys;
        for (const button of bar.querySelectorAll('[data-action]')) ui.refreshTitle(button);
      },

      refreshTitle(button) {
        const action = button.dataset.action;
        if (action === 'showPost') return;
        const label = button.dataset.label || BUTTON_TITLES[action];
        const key = ui.hotkeys?.[action];
        button.title = key ? `${label} (${CS.keyLabel(key)})` : label;
        button.setAttribute('aria-label', label);
      },

      showSpinner(show, delayMs = 0) {
        clearTimeout(spinnerTimer);
        if (!show) return spinner.classList.remove('on');
        spinnerTimer = setTimeout(() => spinner.classList.add('on'), delayMs);
      },

      setLoading(text) {
        loading.hidden = !text;
        $('.loading-text').textContent = text || '';
      },

      toast(text, ms = 2200) {
        toastEl.textContent = text;
        toastEl.classList.add('on');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toastEl.classList.remove('on'), ms);
      },

      // A big play/pause symbol that fades out in the middle of the screen.
      flash(icon) {
        flashEl.innerHTML = ICONS[icon];
        flashEl.classList.remove('on');
        void flashEl.offsetWidth; // restart the animation
        flashEl.classList.add('on');
      },

      // actions: [{ label, primary, run }]
      showPanel({ title, text = '', actions = [] }) {
        panelTitle.textContent = title;
        panelText.textContent = text;
        panelActions.replaceChildren(
          ...actions.map((action) => {
            const button = document.createElement('button');
            button.textContent = action.label;
            if (action.primary) button.className = 'primary';
            button.addEventListener('click', (event) => {
              event.stopPropagation();
              action.run();
            });
            return button;
          }),
        );
        root.classList.add('has-panel');
        ui.nudge();
      },

      hidePanel() {
        root.classList.remove('has-panel');
      },

      panelVisible() {
        return root.classList.contains('has-panel');
      },
    };

    root.addEventListener('pointermove', () => ui.wake());
    root.addEventListener('pointerdown', () => ui.wake());
    root.classList.add('idle'); // hidden until the settings say whether to show it at the start
    ui.setKeyHints(CS.DEFAULT_HOTKEYS);
    ui.setPaused(false);
    ui.setFullscreen(false);
    return ui;
  };
})();
