// Finds the next and previous pages of a thread, and reads page numbers.
// Order: the site's own rule, rel="next"/"prev", known buttons, labels in the pagination,
// the number after (or before) the current one, and as a last resort the page number in the address ± 1.
(() => {
  const CS = (globalThis.ContentSlideshow ??= {});

  const DIRECTIONS = {
    next: {
      siteRule: 'nextPage',
      rel: 'link[rel~="next" i][href], a[rel~="next" i][href]',
      selectors: 'nextLinks',
      labels: 'nextLabels',
      anywhereLabel: /^next\s*page$/i, // accepted outside a pagination block too
      step: 1,
    },
    prev: {
      siteRule: 'prevPage',
      rel: 'link[rel~="prev" i][href], a[rel~="prev" i][href], link[rel~="previous" i][href], a[rel~="previous" i][href]',
      selectors: 'prevLinks',
      labels: 'prevLabels',
      anywhereLabel: /^prev(?:ious)?\s*page$/i,
      step: -1,
    },
  };

  const textOf = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();

  // "7" or "[7]" → 7, anything else → null.
  const numberIn = (el) => {
    const text = textOf(el).replace(/^\[\s*|\s*\]$/g, '');
    return /^\d{1,5}$/.test(text) ? Number(text) : null;
  };

  const labelsOf = (a) => [textOf(a), a.getAttribute('aria-label') || '', a.getAttribute('title') || ''];

  // "Next thread", "Previous topic" lead somewhere else.
  const leadsElsewhere = (a) => /\b(thread|topic)\b/i.test(labelsOf(a).join(' '));

  CS.pageNumberFromUrl = (href) => {
    for (const pattern of CS.SITE_RULES.pageNumberInUrl) {
      const match = pattern.exec(href || '');
      if (match) return Number(match[2]);
    }
    return null;
  };

  function guessUrl(href, step) {
    for (const pattern of CS.SITE_RULES.pageNumberInUrl) {
      const match = pattern.exec(href);
      if (!match) continue;
      const number = Number(match[2]) + step;
      return number >= 1 ? href.replace(pattern, (_, prefix) => prefix + number) : null;
    }
    return null;
  }

  function currentNumberIn(box) {
    const rules = CS.SITE_RULES;
    for (const el of box.querySelectorAll(rules.currentPageMarkers)) {
      const number = numberIn(el);
      if (number) return number;
    }
    for (const el of box.querySelectorAll(rules.currentPagePlainMarkers)) {
      if (el.closest('a')) continue;
      const number = numberIn(el);
      if (number) return number;
    }
    return null;
  }

  CS.currentPageNumber = (doc) => {
    for (const box of doc.querySelectorAll(CS.SITE_RULES.paginationContainers)) {
      const number = currentNumberIn(box);
      if (number) return number;
    }
    return null;
  };

  function* candidates(doc, pageUrl, site, dir) {
    const rules = CS.SITE_RULES;

    const fromSite = site[dir.siteRule]?.(doc);
    if (fromSite) yield { href: fromSite };

    for (const el of doc.querySelectorAll(dir.rel)) {
      if (el.localName === 'link' || !leadsElsewhere(el)) yield { href: el.getAttribute('href') };
    }

    for (const selector of rules[dir.selectors]) {
      for (const a of doc.querySelectorAll(selector)) {
        if (a.hasAttribute('href') && !leadsElsewhere(a)) yield { href: a.getAttribute('href') };
      }
    }

    for (const a of doc.querySelectorAll('a[href]')) {
      if (leadsElsewhere(a)) continue;
      const labels = labelsOf(a);
      const anywhere = labels.some((label) => dir.anywhereLabel.test(label));
      const inPagination = labels.some((label) => rules[dir.labels].test(label)) && a.closest(rules.paginationContainers);
      if (anywhere || inPagination) yield { href: a.getAttribute('href') };
    }

    for (const box of doc.querySelectorAll(rules.paginationContainers)) {
      const current = currentNumberIn(box);
      if (!current) continue;
      for (const a of box.querySelectorAll('a[href]')) {
        if (numberIn(a) === current + dir.step) yield { href: a.getAttribute('href') };
      }
    }

    const guess = guessUrl(pageUrl, dir.step);
    if (guess) yield { href: guess, guessed: true };
  }

  // { url, guessed } or null. Only pages on the same site, never the page itself.
  function findPage(doc, pageUrl, dir) {
    const site = CS.siteFor(pageUrl);
    if (site.listFiles) return null; // not a thread: its other pages can't be read in the background
    const base = CS.baseUrlOf(doc, pageUrl);
    const here = new URL(pageUrl);
    const herePage = CS.stripHash(here.href);
    for (const candidate of candidates(doc, herePage, site, dir)) {
      const url = CS.resolveUrl(candidate.href, base);
      if (!url || url.origin !== here.origin) continue;
      url.hash = '';
      if (url.href === herePage) continue;
      return { url: url.href, guessed: !!candidate.guessed };
    }
    return null;
  }

  CS.findNextPage = (doc, pageUrl) => findPage(doc, pageUrl, DIRECTIONS.next);
  CS.findPrevPage = (doc, pageUrl) => findPage(doc, pageUrl, DIRECTIONS.prev);
})();
