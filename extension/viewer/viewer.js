// The slideshow: playback, navigation, filters, keys, loading more pages, closing cleanly.
// start.js calls ContentSlideshow.toggle() on every toolbar click.
(() => {
  const CS = (globalThis.ContentSlideshow ??= {});

  const HOST_ID = 'content-slideshow-host';
  const PRELOAD_AHEAD = 2; // items kept ready after the current one…
  const PRELOAD_BEHIND = 1; // …and before it. Everything else is released, so big threads stay light.
  const EMPTY_PAGES_LIMIT = 5; // stop after this many pages in a row with nothing matching the filter
  const BROKEN_SKIP_MS = 1500;
  const SKIP_SECONDS = 10; // Z / X
  const SPEED_STEP = 0.1; // S / D, like Video Speed Controller
  const MIN_SPEED = 0.1;
  const MAX_SPEED = 16;
  const NEW_POSTS_EVERY_MS = 10000;
  const HOSTED_FILE_MAX_AGE_MS = 60 * 60 * 1000; // turbo.cr's and bunkr's file addresses last 2 hours
  const RESUME_PAGES_LIMIT = 30; // pages loaded at most to get back to where the last slideshow was left // a thread is fetched again for new posts at most this often
  const FILTER_OF_ACTION = { filterAll: 'all', filterImages: 'image', filterVideos: 'video' };
  const NOUN = { all: 'images or videos', image: 'images', video: 'videos' };
  const FILTER_TOAST = { all: 'Showing images and videos', image: 'Images only', video: 'Videos only' };
  // Keys that would scroll the page behind the viewer.
  const SCROLL_KEYS = new Set([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']);
  // Mouse events stopped at the viewer, so page scripts never react to clicks on it.
  const POINTER_EVENTS = ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'wheel', 'contextmenu'];

  // Countdown for images. Pauses and resumes from where it stopped.
  class Countdown {
    constructor(onTick, onDone) {
      this.onTick = onTick;
      this.onDone = onDone;
      this.armed = false;
      this.running = false;
    }
    start(ms) {
      this.stop();
      this.total = this.left = ms;
      this.armed = true;
      this.onTick(1);
    }
    resume() {
      if (!this.armed || this.running) return;
      this.running = true;
      this.startedAt = performance.now();
      this.timeout = setTimeout(() => this.finish(), this.left);
      this.tick();
    }
    pause() {
      if (!this.running) return;
      this.left = Math.max(0, this.left - (performance.now() - this.startedAt));
      this.running = false;
      clearTimeout(this.timeout);
      cancelAnimationFrame(this.frame);
      this.onTick(this.fraction());
    }
    stop() {
      this.armed = false;
      this.running = false;
      clearTimeout(this.timeout);
      cancelAnimationFrame(this.frame);
    }
    fraction() {
      const left = this.running ? this.left - (performance.now() - this.startedAt) : this.left;
      return this.total ? Math.max(0, left / this.total) : 0;
    }
    tick() {
      this.onTick(this.fraction());
      if (this.running) this.frame = requestAnimationFrame(() => this.tick());
    }
    finish() {
      this.stop();
      this.onTick(0);
      this.onDone();
    }
  }

  function release(el) {
    if (el.localName === 'video') {
      el.pause();
      el.removeAttribute('src');
      el.load(); // frees the video's memory and network connection
    } else {
      el.removeAttribute('src');
    }
    el.remove();
  }

  // True when the element's file failed to load, for example while it was preloading in the background.
  function loadFailed(el) {
    return !!el && (el.localName === 'video' ? !!el.error : el.complete && !el.naturalWidth);
  }

  // Why a picture or video didn't load, as far as the browser says: "c1na-b.cdn.cr: network error".
  const MEDIA_ERRORS = { 1: 'loading stopped', 2: 'network error', 3: "couldn't decode it", 4: 'refused or not supported' };
  function mediaProblem(el) {
    let host = '';
    try {
      host = new URL(el.currentSrc || el.src).host;
    } catch {}
    const what = el.localName === 'video' ? MEDIA_ERRORS[el.error?.code] || 'unknown error' : "didn't load";
    return host ? `${host}: ${what}` : what;
  }

  class Viewer {
    // startItems: media already found on this page (toggle() checks there is some before opening).
    // seen: the files they came from, so the same files are skipped on other pages.
    constructor(startItems, seen) {
      this.startItems = startItems;
      this.items = []; // every item found so far, all types, in thread order (earlier pages are added in front)
      this.seen = seen; // files already collected, so duplicates are skipped across pages
      this.counts = { all: 0, image: 0, video: 0 };
      this.cache = new Map(); // item → <img>/<video>, only around the current item
      this.cur = -1; // index of the current item in this.items
      this.dir = 1; // direction of the last move, for skipping broken files the same way
      this.navSeq = 0; // bumped on every navigation, so stale async work can tell it is stale
      this.filter = 'all';
      this.settings = { ...CS.DEFAULT_SETTINGS, hotkeys: { ...CS.DEFAULT_HOTKEYS } };
      this.muted = false; // M key, for this slideshow only; every new slideshow starts with sound
      this.speed = 1; // video speed, for every video in this slideshow
      this.speedBeforeNormal = null; // R goes back to it
      this.soundBlocked = false; // the browser refused sound before the first click or key press
      this.userPaused = false;
      this.loading = null; // the forward page load in progress, shared by everyone waiting on it
      this.loadingEarlier = null; // the same, going back
      this.loadingLabels = { next: null, prev: null }; // "Going to page 7…" for each direction
      this.lastOutcome = null; // why the last load stopped (end, error, limit), until the user acts on it
      this.loops = false; // 4chan: at the end, check for new posts and start over at item 1
      this.lastNewPostsFetch = -Infinity;
      this.threadGone = false; // the thread returned 404 (deleted or archived): stop checking it
      this.panelPrimary = null; // the highlighted choice of the message on screen, for the Space key
      this.positionKey = CS.stripHash(location.href); // the page the slideshow was opened on
      this.closed = false;
      this.countdown = new Countdown(
        (fraction) => this.onImageTick(fraction),
        () => this.next(),
      );
      this.buildKeymap();
    }

    // ---- Opening and closing ----

    open() {
      const host = document.createElement('div');
      host.id = HOST_ID;
      host.style.cssText = 'all: initial !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; display: block !important;';
      const shadow = host.attachShadow({ mode: 'closed' });
      this.ui = CS.buildViewerUI(shadow, {
        action: (action) => this.run(action),
        seek: (fraction) => this.seek(fraction),
        volume: (value) => this.setVolume(value),
      });
      this.host = host;
      this.lockPage();
      document.documentElement.appendChild(host);

      // Works now if the toolbar click counts as a user gesture on the page; if not, the first key press or click does it.
      this.fullscreenPending = false;
      host.requestFullscreen({ navigationUI: 'hide' }).catch(() => {
        if (!this.closed) this.fullscreenPending = true;
      });

      this.listen();
      this.ui.root.focus({ preventScroll: true });
      this.start();
    }

    async start() {
      try {
        this.applySettings(await CS.loadSettings());
      } catch (err) {
        console.warn('[Slideshow] Using default settings:', err);
      }
      if (this.closed) return;
      this.ui.nudge(); // show the control bar for a moment, unless it is set to stay hidden
      this.filter = this.settings.defaultFilter;
      this.loader = new CS.PageLoader(location.href, document);
      this.loops = !!CS.siteFor(location.href).loopAtEnd;
      for (const item of this.startItems) item.page = this.loader.first;
      this.append(this.startItems);
      this.startItems = null;
      this.requestWakeLock();
      const saved = CS.lastPosition;
      if (saved?.key === this.positionKey && (await this.resume(saved))) return;
      if (this.closed) return;

      const first = this.findNext(-1);
      if (first !== -1) return this.show(first, 1);
      // There is media on this page, just none matching the starting filter: look further on.
      if (this.loader.hasNext()) {
        this.showPanel({ title: `No ${NOUN[this.filter]} on this page`, text: 'Looking on the next page…' });
      }
      this.next();
    }

    close({ reveal = null } = {}) {
      if (this.closed) return;
      this.saveNow();
      this.closed = true;
      this.navSeq++;
      this.leaveItem();
      this.countdown.stop();
      this.loader?.abort();
      for (const el of this.cache.values()) release(el);
      this.cache.clear();
      this.listeners.abort();
      this.unwatchSettings?.();
      this.flushVolume();
      if (document.fullscreenElement === this.host) document.exitFullscreen().catch(() => {});
      this.host.remove();
      this.unlockPage();
      this.wakeLock?.release().catch(() => {});
      this.wakeLock = null;
      if (CS.viewer === this) CS.viewer = null;
      if (reveal) this.reveal(reveal);
    }

    // Stops the page from scrolling behind the viewer; unlockPage puts everything back as it was.
    lockPage() {
      const html = document.documentElement;
      this.saved = {
        hadStyle: html.hasAttribute('style'),
        overflow: html.style.getPropertyValue('overflow'),
        overflowPriority: html.style.getPropertyPriority('overflow'),
        x: window.scrollX,
        y: window.scrollY,
        focus: document.activeElement,
      };
      html.style.setProperty('overflow', 'hidden', 'important');
    }

    unlockPage() {
      const html = document.documentElement;
      const saved = this.saved;
      if (saved.overflow) html.style.setProperty('overflow', saved.overflow, saved.overflowPriority);
      else html.style.removeProperty('overflow');
      if (!saved.hadStyle && !html.getAttribute('style')) html.removeAttribute('style');
      window.scrollTo({ left: saved.x, top: saved.y, behavior: 'instant' });
      if (saved.focus && saved.focus !== document.body && saved.focus.isConnected) saved.focus.focus?.({ preventScroll: true });
    }

    listen() {
      this.listeners = new AbortController();
      const signal = this.listeners.signal;
      // Capture on window runs before the page's own key handlers (4chan X and others), which never see the keys.
      for (const type of ['keydown', 'keyup', 'keypress']) {
        window.addEventListener(type, (event) => this.onKey(event), { capture: true, signal });
      }
      document.addEventListener('visibilitychange', () => this.onVisibility(), { signal });
      document.addEventListener('fullscreenchange', () => this.ui.setFullscreen(document.fullscreenElement === this.host), { signal });
      const root = this.ui.root;
      root.addEventListener('pointerdown', (event) => this.onGesture(null, event), { capture: true, signal });
      root.addEventListener('click', (event) => this.onStageClick(event), { signal });
      root.addEventListener('wheel', (event) => event.preventDefault(), { passive: false, signal });
      for (const type of POINTER_EVENTS) this.host.addEventListener(type, (event) => event.stopPropagation(), { signal });
      this.unwatchSettings = CS.onSettingsChanged((settings) => this.applySettings(settings));
    }

    // ---- Items and filter ----

    append(items) {
      this.items.push(...items);
      this.count(items);
    }

    // Items from an earlier page go in front; the current item keeps its place.
    prepend(items) {
      this.items.unshift(...items);
      if (this.cur >= 0) this.cur += items.length;
      this.count(items);
    }

    count(items) {
      for (const item of items) {
        this.counts.all++;
        this.counts[item.type]++;
      }
      this.updateBar();
    }

    matches(item) {
      return this.filter === 'all' || item.type === this.filter;
    }

    findNext(from) {
      for (let i = from + 1; i < this.items.length; i++) if (this.matches(this.items[i])) return i;
      return -1;
    }

    findPrev(from) {
      for (let i = from - 1; i >= 0; i--) if (this.matches(this.items[i])) return i;
      return -1;
    }

    nearest(from) {
      if (from < 0) return this.findNext(-1);
      for (let d = 1; from + d < this.items.length || from - d >= 0; d++) {
        if (from + d < this.items.length && this.matches(this.items[from + d])) return from + d;
        if (from - d >= 0 && this.matches(this.items[from - d])) return from - d;
      }
      return -1;
    }

    setFilter(filter) {
      if (filter === this.filter) return;
      this.filter = filter;
      this.navSeq++;
      if (this.lastOutcome?.kind !== 'end') this.lastOutcome = null; // "end" holds for every filter; the others don't
      this.ui.toast(FILTER_TOAST[filter]);
      const item = this.items[this.cur];
      if (item && this.matches(item)) {
        // Keep the current item.
        if (this.ui.panelVisible()) return this.show(this.cur, 1);
        this.updateBar();
        this.preloadAround();
        if (this.findNext(this.cur) === -1) this.loadMore();
        return;
      }
      const near = this.nearest(this.cur);
      if (near !== -1) return this.show(near, near >= this.cur ? 1 : -1);
      this.updateBar();
      this.next(); // nothing loaded matches: look on further pages
    }

    // ---- Showing an item ----

    show(index, dir = 1) {
      if (this.closed) return;
      this.ui.hidePanel();
      this.leaveItem();
      this.cur = index;
      this.dir = dir;
      this.userPaused = false;
      const item = this.items[index];
      this.pendingShow = null;
      // A file that failed before, or broke while preloading in the background, starts fresh when it comes up
      // (a new address for a hosted video), as reopening the slideshow would. If it fails again, it's skipped.
      if (item.broken || loadFailed(this.cache.get(item))) this.forget(item);
      if (item.hosted && !this.hostedFileReady(item)) return this.showWhenReady(item, dir);
      const el = this.elementFor(item);
      this.ui.showMedia(el, item.type);
      this.itemListeners = new AbortController();
      const options = { signal: this.itemListeners.signal };
      this.updateBar();
      if (item.type === 'image') this.playImage(item, el, options);
      else this.playVideo(item, el, options);
      this.preloadAround();
      // At the last item, fetch the next page in the background while this one plays.
      if (this.findNext(index) === -1) this.loadMore();
    }

    // ---- Videos on video hosts (turbo.cr) ----
    // The host gives a video's file address only on request, and it expires, so it is asked for (through
    // background.js) shortly before the video comes up: while preloading, or when it is shown.

    hostedFileReady(item) {
      return !!item.file && Date.now() - item.fileTime < HOSTED_FILE_MAX_AGE_MS;
    }

    askForHostedFile(item) {
      if (this.hostedFileReady(item)) return Promise.resolve();
      item.asking ??= chrome.runtime
        .sendMessage({ type: 'hosted-video', host: item.hosted.host, id: item.hosted.id })
        .then((reply) => {
          if (!reply?.ok) throw new Error(reply?.error || 'no answer');
          item.file = reply.url;
          item.fileTime = Date.now();
          item.name ||= reply.name || null;
        })
        .finally(() => (item.asking = null));
      return item.asking;
    }

    showWhenReady(item, dir) {
      this.ui.clearMedia();
      this.ui.showSpinner(true, 200);
      this.updateBar();
      const token = (this.pendingShow = {});
      this.askForHostedFile(item).then(
        () => {
          if (this.pendingShow === token && !this.closed) this.show(this.cur, dir);
        },
        (error) => {
          console.warn('[Slideshow] No file for', item.url, error.message);
          if (this.pendingShow === token) this.failed(item, error.message);
        },
      );
    }

    leaveItem() {
      this.itemListeners?.abort();
      this.itemListeners = null;
      this.countdown.stop();
      clearTimeout(this.brokenTimer);
      this.brokenTimer = 0;
      this.currentVideo()?.pause();
      this.ui.showSpinner(false);
    }

    playImage(item, img, options) {
      this.ui.setProgress(1);
      this.ui.setTimeline(0, this.settings.imageSeconds, false);
      const ready = () => {
        this.ui.showSpinner(false);
        this.countdown.start(this.settings.imageSeconds * 1000);
        this.syncCountdown();
      };
      if (img.complete) return img.naturalWidth ? ready() : this.failed(item);
      this.ui.showSpinner(true, 300);
      img.addEventListener('load', ready, options);
      img.addEventListener('error', () => this.failed(item, mediaProblem(img)), options);
    }

    playVideo(item, video, options) {
      if (video.error) return this.failed(item, mediaProblem(video));
      video.loop = this.settings.videoEnd === 'loop';
      video.volume = this.settings.volume;
      video.muted = this.muted;
      video.defaultPlaybackRate = video.playbackRate = this.speed;
      video.preload = 'auto';
      if (video.currentTime) video.currentTime = 0;
      const time = () => {
        const duration = Number.isFinite(video.duration) ? video.duration : 0;
        this.ui.setTimeline(video.currentTime, duration, true);
        this.ui.setProgress(duration ? 1 - video.currentTime / duration : 1);
      };
      time();
      video.addEventListener('timeupdate', time, options);
      video.addEventListener('durationchange', time, options);
      video.addEventListener('ended', () => this.next(), options);
      video.addEventListener('error', () => this.failed(item, mediaProblem(video)), options);
      video.addEventListener('waiting', () => this.ui.showSpinner(true, 400), options);
      video.addEventListener('playing', () => this.ui.showSpinner(false), options);
      video.addEventListener('canplay', () => this.ui.showSpinner(false), options);
      if (video.readyState < 3) this.ui.showSpinner(true, 400);
      this.startVideo(video);
    }

    async startVideo(video) {
      try {
        await video.play();
      } catch (err) {
        if (video !== this.currentVideo() || this.closed) return;
        if (err.name === 'NotAllowedError' && !video.muted) {
          // The browser only allows sound after a click or key press on the page. Play muted until then.
          this.soundBlocked = true;
          video.muted = true;
          this.ui.setVolume(this.settings.volume, true);
          this.ui.toast('Click or press any key to turn the sound on', 4000);
          video.play().catch(() => {});
        }
        // AbortError means the video was paused or replaced while starting: nothing to do.
        // Unplayable files also fire an 'error' event, handled by failed().
      }
    }

    // Broken or unsupported file: say so briefly, then move on in the same direction.
    // reason: what went wrong, when known ("bunkr.cr answered HTTP 503").
    failed(item, reason = '') {
      if (this.items[this.cur] !== item || this.brokenTimer) return;
      item.broken = true; // not preloaded again; going back to it starts it fresh (see show)
      this.ui.showSpinner(false);
      this.cache.get(item)?.classList.add('broken');
      this.ui.toast(`This file can't be shown${reason ? ` (${reason})` : ''}. Skipping it.`, 3500);
      const goBack = this.dir < 0 && (this.findPrev(this.cur) !== -1 || this.loader?.hasPrev());
      this.brokenTimer = setTimeout(() => {
        this.brokenTimer = 0;
        if (this.items[this.cur] === item) goBack ? this.prev() : this.next();
      }, BROKEN_SKIP_MS);
    }

    // Drops what was loaded for an item, so showing it next starts from scratch.
    forget(item) {
      const el = this.cache.get(item);
      if (el) {
        release(el);
        this.cache.delete(item);
      }
      item.broken = false;
      if (item.hosted) item.file = null;
    }

    elementFor(item) {
      let el = this.cache.get(item);
      if (!el) {
        if (item.type === 'image') {
          el = new Image();
          el.decoding = 'async';
          el.alt = '';
          el.draggable = false;
        } else {
          el = document.createElement('video');
          el.playsInline = true;
          el.preload = 'metadata';
        }
        el.src = item.file || item.url;
        this.cache.set(item, el);
      }
      return el;
    }

    // Keeps a couple of items ready around the current one and releases the rest.
    preloadAround() {
      if (this.cur < 0) return;
      const keep = [this.cur];
      for (let i = this.cur, n = 0; n < PRELOAD_AHEAD && (i = this.findNext(i)) !== -1; n++) keep.push(i);
      for (let i = this.cur, n = 0; n < PRELOAD_BEHIND && (i = this.findPrev(i)) !== -1; n++) keep.push(i);
      const keepItems = keep.map((index) => this.items[index]);
      for (const [item, el] of this.cache) {
        if (!keepItems.includes(item)) {
          release(el);
          this.cache.delete(item);
        }
      }
      keepItems.forEach((item, position) => {
        if (item.hosted && !this.hostedFileReady(item)) {
          if (!item.broken) this.askForHostedFile(item).catch(() => {}); // ready by the time it comes up
          return;
        }
        const el = this.elementFor(item);
        // Buffer the very next video; for the others, just their length and first frame.
        if (position > 0 && el.localName === 'video') el.preload = position === 1 ? 'auto' : 'metadata';
      });
    }

    currentVideo() {
      const el = this.cache.get(this.items[this.cur]);
      return el?.localName === 'video' ? el : null;
    }

    // ---- Navigation ----

    async next() {
      if (this.closed) return;
      const seq = ++this.navSeq;
      const following = this.findNext(this.cur);
      if (following !== -1) return this.show(following, 1);
      const outcome = await this.loadMore();
      if (this.closed || seq !== this.navSeq) return;
      if (outcome.kind === 'found') {
        const found = this.findNext(this.cur);
        if (found !== -1) return this.show(found, 1);
      }
      if (outcome.kind === 'end' && this.loops) {
        const first = this.findNext(-1);
        if (first !== -1) {
          this.ui.toast('Back to the first item');
          return this.show(first, 1);
        }
      }
      if (outcome.kind !== 'aborted') this.showOutcome(outcome);
    }

    // Before the first item, the page before this one is loaded (only on request, never in advance).
    async prev() {
      if (this.closed) return;
      const seq = ++this.navSeq;
      const previous = this.findPrev(this.cur);
      if (previous !== -1) return this.show(previous, -1);
      const outcome = await this.loadEarlier();
      if (this.closed || seq !== this.navSeq) return;
      if (outcome.kind === 'found') {
        const found = this.findPrev(this.cur < 0 ? this.items.length : this.cur);
        if (found !== -1) return this.show(found, -1);
      }
      if (outcome.kind === 'start') {
        // A looping thread (4chan) goes round the other way too: from the first item to the last.
        const last = this.loops ? this.findPrev(this.items.length) : -1;
        if (last !== -1 && last !== this.cur) {
          this.ui.toast('Jumped to the last item');
          return this.show(last, -1); // showing the last item also checks for new posts
        }
        this.ui.toast('This is the first item');
      } else if (outcome.kind === 'limit') {
        this.ui.toast(`No ${NOUN[this.filter]} on the ${outcome.pages} pages before this one. Press ← again to keep looking.`, 4500);
      } else if (outcome.kind === 'error') {
        this.ui.toast(`Couldn't load page ${outcome.number}. ${outcome.error.message}`, 5000);
      }
    }

    // ---- Where the slideshow was left ----

    // Opens at the item the last slideshow on this page was left on, with the same filter, loading pages until
    // that item is there. Resolves to false if it isn't found (the slideshow then starts at the beginning).
    async resume(saved) {
      if (saved.filter in NOUN) this.filter = saved.filter;
      const seq = this.navSeq;
      const find = () => this.items.findIndex((item) => item.url === saved.url);
      let index = find();
      const here = this.loader.first.number;
      const dir = saved.number > here ? 'next' : saved.number < here ? 'prev' : null;
      if (index === -1 && dir) {
        this.ui.showSpinner(true);
        this.ui.toast(`Going back to where you left off (page ${saved.number})…`, 4000);
        for (let pages = 0; index === -1 && pages < RESUME_PAGES_LIMIT; pages++) {
          const before = this.loader.pages.length;
          const outcome = await (dir === 'next' ? this.loadMore() : this.loadEarlier());
          if (this.closed || seq !== this.navSeq) return true; // closed, or the user moved on: leave it
          if (outcome.kind === 'limit') this.lastOutcome = null; // pages without a match don't stop this
          index = find();
          if (this.loader.pages.length === before) break; // nothing more to load
          const edge = dir === 'next' ? this.loader.last.number : this.loader.first.number;
          if (dir === 'next' ? edge >= saved.number : edge <= saved.number) break; // past its page
        }
        this.ui.showSpinner(false);
      }
      if (index === -1) {
        this.ui.toast("Couldn't find where you left off. Starting from the beginning.", 3500);
        return false;
      }
      if (!this.matches(this.items[index])) this.filter = 'all';
      this.show(index, 1);
      if (index !== this.findNext(-1)) {
        const home = this.settings.hotkeys.first;
        this.ui.toast(`Continuing where you left off${home ? ` · ${CS.keyLabel(home)} goes to the first item` : ''}`, 3500);
      }
      return true;
    }

    // Kept in the page's memory only (the files are injected again on each click, but this stays):
    // reopening continues here, and reloading the page starts from the first item again.
    saveNow() {
      const item = this.items[this.cur];
      if (!item || this.closed) return;
      CS.lastPosition = { key: this.positionKey, url: item.url, number: item.page.number, filter: this.filter };
    }

    restart() {
      const first = this.findNext(-1);
      if (first !== -1) this.show(first, 1);
    }

    // A click on the picture or video pauses or resumes it. Moving between items is for keys and the bar.
    onStageClick(event) {
      // composedPath is fixed when the click happens, so this holds even if the clicked icon was replaced since.
      if (!event.composedPath().includes(this.ui.stage)) return;
      if (performance.now() < this.swallowClickUntil) {
        this.swallowClickUntil = 0; // that click was spent on going fullscreen or turning the sound on
        return;
      }
      this.togglePause();
    }

    onImageTick(fraction) {
      if (!this.ui) return;
      const total = this.countdown.total / 1000;
      this.ui.setProgress(fraction);
      this.ui.setTimeline(total * (1 - fraction), total, false);
    }

    // ---- Loading more pages ----

    // Loads pages until one has something matching the filter. Resolves to an outcome:
    // found | end (no next page) | limit (EMPTY_PAGES_LIMIT pages without a match) | error | aborted.
    loadMore() {
      if (this.loading) return this.loading;
      if (this.lastOutcome) return Promise.resolve(this.lastOutcome);
      if (!this.loader) return Promise.resolve({ kind: 'aborted' });
      let number = this.loader.nextNumber();
      this.loading = (async () => {
        let emptyPages = 0;
        try {
          while (!this.closed) {
            if (!this.loader.hasNext()) return this.loops ? await this.checkForNewPosts() : { kind: 'end' };
            number = this.loader.nextNumber();
            this.setLoadingLabel('next', `Going to page ${number}…`);
            let result;
            try {
              result = await this.loader.loadNext(this.seen);
            } catch (error) {
              if (this.closed) return { kind: 'aborted' };
              return { kind: 'error', number, error };
            }
            if (!result) return { kind: 'end' };
            this.append(result.items);
            if (result.items.some((item) => this.matches(item))) return { kind: 'found' };
            if (++emptyPages >= EMPTY_PAGES_LIMIT) return { kind: 'limit', pages: emptyPages };
          }
          return { kind: 'aborted' };
        } finally {
          this.setLoadingLabel('next', null);
        }
      })()
        .catch((error) => {
          console.error('[Slideshow] Loading the next page failed:', error);
          return this.closed ? { kind: 'aborted' } : { kind: 'error', number, error };
        })
        .then((outcome) => {
          this.loading = null;
          // A looping thread checks again every time it reaches the end, so its "end" isn't kept.
          const keep = outcome.kind !== 'found' && outcome.kind !== 'aborted' && !(outcome.kind === 'end' && this.loops);
          if (keep) this.lastOutcome = outcome;
          if (!this.closed) {
            this.updateBar();
            if (outcome.kind === 'found') this.preloadAround();
          }
          return outcome;
        });
      return this.loading;
    }

    // End of a thread that keeps growing (4chan). New posts come from the page itself (4chan X may have added
    // them) and from a fresh copy of the thread, fetched at most every NEW_POSTS_EVERY_MS. From that copy only
    // posts that aren't on the page count, so posts hidden on the page stay hidden. Resolves to found or end.
    async checkForNewPosts() {
      const page = this.loader.last;
      if (!page.live) return { kind: 'end' }; // later pages were loaded after this one: just start over
      const found = CS.extractMedia(document, location.href, { page, seen: this.seen, live: true });
      this.append(found);
      if (!this.threadGone && performance.now() - this.lastNewPostsFetch >= NEW_POSTS_EVERY_MS) {
        this.lastNewPostsFetch = performance.now();
        this.setLoadingLabel('next', 'Checking for new posts…');
        try {
          const result = await this.loader.refresh(this.seen);
          if (this.closed) return { kind: 'aborted' };
          const fresh = result.items.filter((item) => !item.anchor || !document.getElementById(item.anchor));
          this.append(fresh);
          found.push(...fresh);
        } catch (error) {
          if (this.closed) return { kind: 'aborted' };
          if (error.status === 404) this.threadGone = true;
          console.warn('[Slideshow] Checking for new posts failed:', error.message);
        }
      }
      return found.some((item) => this.matches(item)) ? { kind: 'found' } : { kind: 'end' };
    }

    // Going back past the first item: loads earlier pages until one has something matching the filter.
    // Resolves to: found | start (no earlier page) | limit | error | aborted.
    // Nothing is remembered, so every ← press on the first item tries again.
    loadEarlier() {
      if (this.loadingEarlier) return this.loadingEarlier;
      if (!this.loader) return Promise.resolve({ kind: 'aborted' });
      let number = this.loader.numberFor('prev');
      this.loadingEarlier = (async () => {
        let emptyPages = 0;
        try {
          while (!this.closed) {
            if (!this.loader.hasPrev()) return { kind: 'start' };
            number = this.loader.numberFor('prev');
            this.setLoadingLabel('prev', `Going to page ${number}…`);
            let result;
            try {
              result = await this.loader.loadPrev(this.seen);
            } catch (error) {
              if (this.closed) return { kind: 'aborted' };
              return { kind: 'error', number, error };
            }
            if (!result) return { kind: 'start' };
            this.prepend(result.items);
            if (result.items.some((item) => this.matches(item))) return { kind: 'found' };
            if (++emptyPages >= EMPTY_PAGES_LIMIT) return { kind: 'limit', pages: emptyPages };
          }
          return { kind: 'aborted' };
        } finally {
          this.setLoadingLabel('prev', null);
        }
      })()
        .catch((error) => {
          console.error('[Slideshow] Loading the previous page failed:', error);
          return this.closed ? { kind: 'aborted' } : { kind: 'error', number, error };
        })
        .then((outcome) => {
          this.loadingEarlier = null;
          if (!this.closed) {
            this.updateBar();
            if (outcome.kind === 'found') this.preloadAround();
          }
          return outcome;
        });
      return this.loadingEarlier;
    }

    // "Going to page 7…" while a page loads. Going back wins when both directions are loading.
    setLoadingLabel(dir, text) {
      this.loadingLabels[dir] = text;
      this.ui?.setLoading(this.loadingLabels.prev || this.loadingLabels.next);
    }

    showOutcome(outcome) {
      this.countdown.stop();
      this.ui.setProgress(0);
      this.currentVideo()?.pause();
      const anyMatch = this.findNext(-1) !== -1;
      const restart = anyMatch ? [{ label: 'Restart from the first item', run: () => this.restart() }] : [];
      const retry = () => {
        this.lastOutcome = null;
        this.next();
      };

      if (outcome.kind === 'end') {
        if (!this.items.length) {
          return this.showPanel({ title: 'No images or videos found', actions: [{ label: 'Close', primary: true, run: () => this.close() }] });
        }
        if (!anyMatch) {
          return this.showPanel({
            title: `No ${NOUN[this.filter]} found`,
            text: 'Nothing on the loaded pages matches this filter.',
            actions: [{ label: 'Show everything', primary: true, run: () => this.setFilter('all') }],
          });
        }
        restart[0].primary = true;
        return this.showPanel({ title: 'No more pages', text: 'That was the last item.', actions: restart });
      }
      if (outcome.kind === 'limit') {
        return this.showPanel({
          title: `No ${NOUN[this.filter]} on the next ${outcome.pages} pages`,
          text: 'Keep looking on the pages after that?',
          actions: [{ label: 'Keep looking', primary: true, run: retry }, ...restart],
        });
      }
      if (outcome.kind === 'error') {
        return this.showPanel({
          title: `Couldn't load page ${outcome.number}`,
          text: outcome.error.message,
          actions: [{ label: 'Try again', primary: true, run: retry }, ...restart],
        });
      }
    }

    // ---- Controls ----

    run(action) {
      switch (action) {
        case 'next':
          return this.next();
        case 'prev':
          return this.prev();
        case 'first':
          this.navSeq++;
          return this.restart();
        case 'pause':
          return this.togglePause();
        case 'exit':
          return this.close();
        case 'fullscreen':
          return this.toggleFullscreen();
        case 'mute':
          return this.toggleMute();
        case 'volumeUp':
          return this.setVolume(this.settings.volume + 0.1, true);
        case 'volumeDown':
          return this.setVolume(this.settings.volume - 0.1, true);
        case 'back10':
          return this.skip(-SKIP_SECONDS);
        case 'forward10':
          return this.skip(SKIP_SECONDS);
        case 'slower':
          return this.setSpeed(this.speed - SPEED_STEP);
        case 'faster':
          return this.setSpeed(this.speed + SPEED_STEP);
        case 'normalSpeed':
          return this.toggleNormalSpeed();
        case 'filterAll':
        case 'filterImages':
        case 'filterVideos':
          return this.setFilter(FILTER_OF_ACTION[action]);
        case 'showPost':
          return this.showPost();
        case 'download':
          return this.download();
        case 'settings':
          return this.openSettings();
      }
    }

    togglePause() {
      const item = this.items[this.cur];
      if (!item || this.ui.panelVisible()) return;
      this.userPaused = !this.userPaused;
      if (item.type === 'video') {
        const video = this.currentVideo();
        if (this.userPaused) video.pause();
        else this.startVideo(video);
      } else {
        this.syncCountdown();
      }
      this.ui.setPaused(this.userPaused);
      this.ui.flash(this.userPaused ? 'pause' : 'play');
    }

    // The image countdown runs only while not paused, the tab is visible, and no message is up.
    syncCountdown() {
      if (!this.userPaused && !document.hidden && !this.ui.panelVisible()) this.countdown.resume();
      else this.countdown.pause();
    }

    toggleMute() {
      if (this.soundBlocked) {
        this.soundBlocked = false;
        this.muted = false;
      } else {
        this.muted = !this.muted;
      }
      const video = this.currentVideo();
      if (video) video.muted = this.muted;
      this.ui.setVolume(this.settings.volume, this.muted);
      this.ui.toast(this.muted ? 'Muted' : 'Sound on');
    }

    skip(seconds) {
      const video = this.currentVideo();
      if (!video || this.ui.panelVisible()) return;
      const duration = Number.isFinite(video.duration) ? video.duration : Infinity;
      video.currentTime = Math.min(duration, Math.max(0, video.currentTime + seconds)); // past the end: next item
      this.ui.toast(`${seconds > 0 ? '+' : '−'}${Math.abs(seconds)} s`, 900);
    }

    // The speed carries over to every later video in this slideshow; it can be changed while an image is up too.
    setSpeed(value) {
      const speed = Math.round(Math.min(MAX_SPEED, Math.max(MIN_SPEED, value)) * 100) / 100;
      this.speed = speed;
      const video = this.currentVideo();
      if (video) video.defaultPlaybackRate = video.playbackRate = speed;
      this.ui.toast(`Video speed ${speed}×`, 1200);
    }

    // Normal speed; pressed again, back to the speed before (like Video Speed Controller's R).
    toggleNormalSpeed() {
      if (this.speed !== 1) {
        this.speedBeforeNormal = this.speed;
        this.setSpeed(1);
      } else {
        this.setSpeed(this.speedBeforeNormal || 1);
      }
    }

    // Volume is saved and used for every later video, on every site.
    setVolume(value, announce = false) {
      const volume = Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
      this.settings.volume = volume;
      if (volume > 0) this.muted = false;
      const video = this.currentVideo();
      if (video) {
        video.volume = volume;
        if (!this.soundBlocked) video.muted = this.muted;
      }
      this.ui.setVolume(volume, this.muted);
      if (announce) this.ui.toast(`Volume ${Math.round(volume * 100)}%`);
      clearTimeout(this.volumeTimer);
      this.volumeTimer = setTimeout(() => this.flushVolume(), 400);
    }

    flushVolume() {
      if (!this.volumeTimer) return;
      clearTimeout(this.volumeTimer);
      this.volumeTimer = 0;
      CS.saveSettings({ volume: this.settings.volume }).catch(() => {});
    }

    seek(fraction) {
      const video = this.currentVideo();
      if (video && Number.isFinite(video.duration)) video.currentTime = fraction * video.duration;
    }

    enterFullscreen() {
      this.host.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    }

    toggleFullscreen() {
      this.fullscreenPending = false;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else this.enterFullscreen();
    }

    // First key press or click in the viewer: the browser now allows fullscreen and sound.
    onGesture(action, event) {
      const button = event?.target?.closest?.('[data-action]')?.dataset.action;
      const what = action || button;
      let used = false;
      if (this.fullscreenPending && what !== 'exit' && what !== 'fullscreen') {
        this.fullscreenPending = false;
        this.enterFullscreen();
        used = true;
      }
      if (this.soundBlocked && what !== 'mute' && what !== 'exit') {
        this.soundBlocked = false;
        const video = this.currentVideo();
        if (video) video.muted = this.muted;
        this.ui.setVolume(this.settings.volume, this.muted);
        used = true;
      }
      // A click on the picture that did one of these shouldn't also pause.
      if (used && event?.composedPath().includes(this.ui.stage)) this.swallowClickUntil = performance.now() + 1000;
    }

    onKey(event) {
      if (this.closed) return;
      event.stopImmediatePropagation(); // the page's own hotkeys never see keys while the viewer is open
      if (event.ctrlKey || event.metaKey || event.altKey) return; // browser shortcuts keep working
      const action = this.keymap.get(CS.keyOf(event));
      if (action || SCROLL_KEYS.has(event.key)) event.preventDefault();
      if (event.type !== 'keydown' || !action) return;
      this.ui.nudge();
      this.onGesture(action, null);
      // While a message with choices is up, the pause key (Space) picks the highlighted one.
      if (action === 'pause' && this.ui.panelVisible() && this.panelPrimary) return this.panelPrimary();
      this.run(action);
    }

    showPanel(panel) {
      this.panelPrimary = panel.actions?.find((action) => action.primary)?.run || null;
      this.ui.showPanel(panel);
    }

    onVisibility() {
      this.syncCountdown();
      if (document.hidden) return;
      this.requestWakeLock();
      if (this.pausedForSettings) {
        this.pausedForSettings = false;
        const video = this.currentVideo();
        if (video && this.userPaused) this.togglePause();
      }
    }

    buildKeymap() {
      this.keymap = new Map();
      for (const [action, key] of Object.entries(this.settings.hotkeys)) if (key) this.keymap.set(key, action);
      this.ui?.setKeyHints(this.settings.hotkeys);
    }

    applySettings(settings) {
      if (this.volumeTimer) settings.volume = this.settings.volume; // a change not saved yet wins
      this.settings = settings;
      this.buildKeymap();
      this.ui?.setBarMode(settings.controlBar);
      const video = this.currentVideo();
      if (video) {
        video.loop = settings.videoEnd === 'loop';
        video.volume = settings.volume;
      }
      this.ui?.setVolume(settings.volume, this.muted);
    }

    // ---- Download, show post, settings ----

    download() {
      const item = this.items[this.cur];
      if (!item) return;
      chrome.runtime
        .sendMessage({ type: 'download', url: item.file || item.url, filename: item.name })
        .then((reply) => this.ui.toast(reply?.ok ? 'Downloading…' : "Couldn't download this file"))
        .catch(() => this.ui.toast("Couldn't download this file"));
    }

    // Whether the item's post is on the page behind the slideshow. New posts found by fetching the thread
    // again aren't, unless 4chan X added them too.
    postOnPage(item) {
      if (!item.page.live) return false;
      return [item.postEl, item.el].some((el) => el?.isConnected) || !!(item.anchor && document.getElementById(item.anchor));
    }

    postTooltip(item) {
      if (this.postOnPage(item)) return 'Show this post on the page';
      if (item.page.live) return item.anchor ? 'Open this post in a new tab' : 'Open this page in a new tab';
      const number = item.page.number;
      return item.anchor ? `Open page ${number} in a new tab at this post` : `Open page ${number} in a new tab`;
    }

    showPost() {
      const item = this.items[this.cur];
      if (!item) return;
      if (this.postOnPage(item)) return this.close({ reveal: item });
      const page = item.page;
      const url = item.anchor ? `${page.url}#${encodeURIComponent(item.anchor)}` : page.url;
      window.open(url, '_blank', 'noopener');
    }

    // After closing: scroll the page to the item's post and highlight it briefly.
    reveal(item) {
      const target = [item.postEl, item.anchor && document.getElementById(item.anchor), item.el].find((el) => el?.isConnected);
      if (!target) return;
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
      const hadStyle = target.hasAttribute('style');
      const oldStyle = target.getAttribute('style');
      target.style.setProperty('outline', '3px solid #f5b301', 'important');
      target.style.setProperty('outline-offset', '2px', 'important');
      target.style.setProperty('transition', 'outline-color 0.6s ease', 'important');
      setTimeout(() => target.style.setProperty('outline-color', 'transparent', 'important'), 1600);
      setTimeout(() => (hadStyle ? target.setAttribute('style', oldStyle) : target.removeAttribute('style')), 2300);
    }

    openSettings() {
      // Pause a playing video while the settings tab is open; it resumes when this tab is shown again.
      const video = this.currentVideo();
      if (video && !video.paused && !this.userPaused) {
        this.togglePause();
        this.pausedForSettings = true;
      }
      chrome.runtime.sendMessage({ type: 'open-settings' }).catch(() => {});
    }

    // ---- Bar and screen ----

    updateBar() {
      if (!this.ui) return;
      const item = this.items[this.cur];
      let position = 0;
      let total = 0;
      this.items.forEach((it, index) => {
        if (!this.matches(it)) return;
        total++;
        if (index <= this.cur) position++;
      });
      const multiplePages = (this.loader?.pages.length || 0) > 1;
      const pageNumber = item && multiplePages ? item.page.number : null;
      this.ui.setCounter(item && this.matches(item) ? position : null, total, pageNumber);
      this.ui.setCounts(this.counts);
      this.ui.setActiveFilter(this.filter);
      this.ui.setPostTooltip(item && this.loader ? this.postTooltip(item) : '');
      this.ui.setPaused(this.userPaused);
      this.ui.setVolume(this.settings.volume, this.muted || this.soundBlocked);
    }

    // Keeps the screen on while the slideshow is open.
    async requestWakeLock() {
      if (this.closed || this.wakeLock || document.hidden || !navigator.wakeLock) return;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (this.closed) return lock.release();
        this.wakeLock = lock;
        lock.addEventListener('release', () => {
          if (this.wakeLock === lock) this.wakeLock = null;
        });
      } catch {
        // Not allowed here (for example on a plain http page): the screen may dim as usual.
      }
    }
  }

  // Toolbar click (start.js calls it last). The return value goes back to background.js for the toolbar badge:
  // 'opened', 'closed' or 'empty'.
  CS.toggle = () => {
    if (CS.viewer && !CS.viewer.closed) {
      CS.viewer.close();
      return 'closed';
    }
    // A page without images or videos doesn't open the slideshow at all; the toolbar button says so briefly.
    const seen = new Set();
    const items = CS.extractMedia(document, location.href, { seen, live: true });
    if (!items.length) return 'empty';
    CS.viewer = new Viewer(items, seen);
    CS.viewer.open();
    return 'opened';
  };
})();
