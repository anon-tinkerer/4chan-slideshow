// Loads the following (or earlier) pages of a thread in the background, one at a time.
// The page behind the slideshow and the address bar never change: pages are fetched as HTML
// from the same site (with the user's login cookies), read for media, then let go.
(() => {
  const CS = (globalThis.ContentSlideshow ??= {});

  const POLITE_DELAY_MS = 800; // wait before every page request, so the site isn't hammered
  const RETRY_DELAYS_MS = [2500, 6000]; // after a failure, retry twice
  const MAX_RETRY_AFTER_MS = 30000;

  class LoadError extends Error {
    constructor(message, { status = 0, retry = true, retryAfterMs = 0 } = {}) {
      super(message);
      this.status = status;
      this.retry = retry;
      this.retryAfterMs = retryAfterMs;
    }
  }

  const sleep = (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      const timer = setTimeout(resolve, ms);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(signal.reason);
        },
        { once: true },
      );
    });

  function retryAfterMs(res) {
    const value = res.headers.get('retry-after');
    if (!value) return 0;
    const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
    return Math.min(Math.max(ms || 0, 0), MAX_RETRY_AFTER_MS);
  }

  function httpError(res) {
    const status = res.status;
    if (status === 429) {
      return new LoadError('The site is limiting requests (HTTP 429). Wait a little, then try again.', {
        status,
        retryAfterMs: retryAfterMs(res),
      });
    }
    if (status >= 500) return new LoadError(`The site returned an error (HTTP ${status}).`, { status, retryAfterMs: retryAfterMs(res) });
    if (status === 403) return new LoadError('The site refused the request (HTTP 403).', { status });
    return new LoadError(`The site returned an error (HTTP ${status}).`, { status, retry: false });
  }

  // Decode with the page's own character set; many older forums aren't UTF-8.
  async function readText(res) {
    const bytes = await res.arrayBuffer();
    let charset = /charset\s*=\s*["']?([\w-]+)/i.exec(res.headers.get('content-type') || '')?.[1];
    if (!charset) {
      const head = new TextDecoder('windows-1252').decode(bytes.slice(0, 4096));
      charset = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1];
    }
    try {
      return new TextDecoder(charset || 'utf-8').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }

  const isBrowserCheck = (doc) =>
    /just a moment|attention required|checking your browser|ddos-guard/i.test(doc.title) ||
    !!doc.querySelector('#challenge-form, #challenge-running, #cf-challenge-running, .cf-browser-verification');

  async function fetchOnce(url, signal) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      signal,
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
    if (!res.ok) throw httpError(res);
    const type = res.headers.get('content-type') || '';
    if (type && !/html|xml/i.test(type)) throw new LoadError("The next page isn't a web page.", { retry: false });
    const doc = new DOMParser().parseFromString(await readText(res), 'text/html');
    if (isBrowserCheck(doc)) {
      throw new LoadError('The site wants a browser check. Open the page in a normal tab once, then try again.', {
        status: res.status,
      });
    }
    return { doc, url: res.url || url };
  }

  CS.PageLoader = class PageLoader {
    constructor(startUrl, startDoc) {
      const url = CS.stripHash(startUrl);
      // pages, in thread order: { url, number, live, next, prev }, where next/prev are { url, guessed } or null.
      // Items point at their page object. live marks the page the slideshow was opened on.
      this.pages = [
        {
          url,
          number: CS.pageNumberFromUrl(url) ?? CS.currentPageNumber(startDoc) ?? 1,
          live: true,
          next: CS.findNextPage(startDoc, url),
          prev: CS.findPrevPage(startDoc, url),
        },
      ];
      this.visited = new Set([url]);
      this.aborter = new AbortController();
      this.queue = Promise.resolve(); // one page request at a time, whichever direction
    }

    get first() {
      return this.pages[0];
    }

    get last() {
      return this.pages[this.pages.length - 1];
    }

    // The page a load in this direction starts from: the last page going forward, the first going back.
    edge(dir) {
      return dir === 'next' ? this.last : this.first;
    }

    canLoad(dir) {
      const link = this.edge(dir)[dir];
      return !!link && !this.visited.has(link.url);
    }

    hasNext() {
      return this.canLoad('next');
    }

    hasPrev() {
      return this.canLoad('prev');
    }

    // Number of the page a load in this direction would get, for "Going to page 7…".
    numberFor(dir) {
      const edge = this.edge(dir);
      return CS.pageNumberFromUrl(edge[dir]?.url) ?? Math.max(1, edge.number + (dir === 'next' ? 1 : -1));
    }

    nextNumber() {
      return this.numberFor('next');
    }

    abort() {
      this.aborter.abort();
    }

    // Load the next (or previous) page. Resolves to { page, items }, or null when there is none.
    // Throws a LoadError (with a user-facing message) after retries fail.
    loadNext(seen) {
      return this.enqueue(() => this.load('next', seen));
    }

    loadPrev(seen) {
      return this.enqueue(() => this.load('prev', seen));
    }

    // A thread that keeps growing (4chan): fetch the last page again. Resolves to { page, items } with only
    // media not seen before. One try, no retries: a failed check just means no new posts this time.
    refresh(seen) {
      return this.enqueue(async () => {
        const page = this.last;
        const res = await this.fetchPage(page.url, { retry: false });
        return { page, items: CS.extractMedia(res.doc, page.url, { page, seen }) };
      });
    }

    enqueue(task) {
      const run = this.queue.then(task);
      this.queue = run.catch(() => {});
      return run;
    }

    async load(dir, seen) {
      if (!this.canLoad(dir)) return null;
      const edge = this.edge(dir);
      const { url, guessed } = edge[dir];
      const expected = this.numberFor(dir);
      const stopHere = () => {
        edge[dir] = null;
        return null;
      };

      let res;
      try {
        res = await this.fetchPage(url);
      } catch (err) {
        // A guessed address that doesn't exist simply means the thread ends (or starts) here.
        if (guessed && err.status >= 400 && err.status < 500 && err.status !== 429) return stopHere();
        throw err;
      }

      const finalUrl = CS.stripHash(res.url);
      if (this.visited.has(finalUrl)) return stopHere(); // redirected to a page we already have
      const number = CS.pageNumberFromUrl(finalUrl) ?? CS.currentPageNumber(res.doc) ?? expected;
      if (guessed && number !== expected) return stopHere();

      const page = {
        url: finalUrl,
        number,
        live: false,
        next: CS.findNextPage(res.doc, finalUrl),
        prev: CS.findPrevPage(res.doc, finalUrl),
      };
      const items = CS.extractMedia(res.doc, finalUrl, { page, seen });
      if (guessed && !items.length && items.duplicates) return stopHere(); // the site served a page we have again

      this.visited.add(url);
      this.visited.add(finalUrl);
      if (dir === 'next') this.pages.push(page);
      else this.pages.unshift(page);
      return { page, items };
    }

    async fetchPage(url, { retry = true } = {}) {
      const signal = this.aborter.signal;
      let error = null;
      const attempts = retry ? RETRY_DELAYS_MS.length + 1 : 1;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const wait = attempt === 0 ? POLITE_DELAY_MS : Math.max(RETRY_DELAYS_MS[attempt - 1], error?.retryAfterMs || 0);
        await sleep(wait, signal);
        try {
          return await fetchOnce(url, signal);
        } catch (err) {
          if (signal.aborted) throw err;
          error = err instanceof LoadError ? err : new LoadError('Network error. Check the connection, then try again.');
          if (!error.retry) break;
        }
      }
      throw error;
    }
  };
})();
