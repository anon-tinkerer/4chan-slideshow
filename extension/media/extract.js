// Finds the images and videos on a page, in the order they appear.
// Works on the live page and on pages fetched in the background (parsed, never rendered).
// Junk rules: skip-rules.js. Forum-specific knowledge: site-patterns.js.
(() => {
  const CS = (globalThis.ContentSlideshow ??= {});

  const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp']);
  const VIDEO_EXT = new Set(['webm', 'mp4', 'm4v', 'mov', 'ogv']);
  // Scripts that serve an image (attachment.php?id=…) end in these; an <img> pointing at one is fine.
  const SCRIPT_EXT = new Set(['php', 'asp', 'aspx', 'ashx', 'cgi', 'jsp', 'pl']);
  const NO_SITE = Object.freeze({});

  CS.typeOfExt = (ext) => (IMAGE_EXT.has(ext) ? 'image' : VIDEO_EXT.has(ext) ? 'video' : null);

  const extOfPath = (path) => (/\.([a-z][a-z0-9]{1,4})$/i.exec(path)?.[1] || '').toLowerCase();

  // First media extension mentioned in a text such as "photo.jpg (1.2 MB)".
  const mediaTypeInText = (text) => {
    for (const match of (text || '').matchAll(/\.([a-z][a-z0-9]{1,4})(?![a-z0-9])/gi)) {
      const type = CS.typeOfExt(match[1].toLowerCase());
      if (type) return type;
    }
    return null;
  };

  CS.resolveUrl = (raw, base) => {
    const value = (raw || '').trim();
    if (!value || /^(javascript|data|blob|about|mailto):/i.test(value)) return null;
    try {
      const url = new URL(value, base);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
    } catch {
      return null;
    }
  };

  CS.stripHash = (href) => href.split('#')[0];

  CS.baseUrlOf = (doc, pageUrl) => {
    const href = doc.querySelector('base[href]')?.getAttribute('href');
    if (href) {
      try {
        return new URL(href, pageUrl).href;
      } catch {}
    }
    return pageUrl;
  };

  CS.siteFor = (pageUrl) => {
    const host = new URL(pageUrl).hostname;
    return CS.SITE_RULES.sites.find((site) => site.hosts.test(host)) || NO_SITE;
  };

  // Post an element belongs to: { anchor, el } or null. The anchor is the part after # in a link to the post.
  CS.findPost = (el) => {
    const rules = CS.SITE_RULES;
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      for (const rule of rules.posts) {
        if (node.matches(rule.selector)) {
          const anchor = rule.anchor(node);
          if (anchor) return { anchor, el: node };
        }
      }
      if (node.id && rules.postIdPattern.test(node.id)) return { anchor: node.id, el: node };
    }
    return null;
  };

  // The skip rules, prepared once per site. Selectors that don't parse are dropped with a warning,
  // so a typo while editing skip-rules.js doesn't break the whole slideshow.
  const compiled = new WeakMap();
  function skipRulesFor(site) {
    let rules = compiled.get(site);
    if (rules) return rules;
    const base = CS.SKIP_RULES;
    const scratch = document.createDocumentFragment();
    const validSelectors = [...base.inside, ...(site.skip || [])].filter((selector) => {
      try {
        scratch.querySelector(selector);
        return true;
      } catch {
        console.warn('[Slideshow] Ignoring invalid skip selector:', selector);
        return false;
      }
    });
    rules = {
      inside: validSelectors.join(', '),
      urlParts: [...base.urlParts, ...(site.skipUrlParts || [])].map((part) => part.toLowerCase()),
      words: new RegExp(`(?:^|[^a-z])(?:${base.words.join('|')})s?(?:[^a-z]|$)`, 'i'),
      minSize: base.minSize,
      minSide: base.minSide,
    };
    compiled.set(site, rules);
    return rules;
  }

  const isAttachment = (url) => CS.SITE_RULES.attachmentLinks.some((rule) => rule.test.test(url.href));

  const isJunkUrl = (url, skip) => {
    const href = url.href.toLowerCase();
    return skip.urlParts.some((part) => href.includes(part));
  };

  function isJunkImage(img, url, skip) {
    // User attachments can be named anything ("logo-draft.png"), so only their class and id are checked.
    const fileName = isAttachment(url) ? '' : decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '');
    const subject = `${img.getAttribute('class') || ''} ${img.id || ''} ${fileName}`.replace(/([a-z])([A-Z])/g, '$1 $2');
    return skip.words.test(subject);
  }

  const pixels = (value) => (/^\s*\d+(\.\d+)?\s*(px)?\s*$/i.test(value || '') ? parseFloat(value) : 0);

  function isTiny(img, url, skip, live) {
    let width = 0;
    let height = 0;
    if (live && img.naturalWidth && img.currentSrc === url.href) {
      width = img.naturalWidth;
      height = img.naturalHeight;
    } else {
      width = pixels(img.getAttribute('width'));
      height = pixels(img.getAttribute('height'));
    }
    if (width && height && width < skip.minSize && height < skip.minSize) return true;
    return (width > 0 && width < skip.minSide) || (height > 0 && height < skip.minSide);
  }

  function largestInSrcset(srcset) {
    let best = null;
    let bestSize = -1;
    for (const candidate of (srcset || '').split(/,\s+/)) {
      const [address, descriptor = '1x'] = candidate.trim().split(/\s+/);
      if (!address || /^data:/i.test(address)) continue;
      const size = parseFloat(descriptor) || 1;
      if (size > bestSize) {
        best = address;
        bestSize = size;
      }
    }
    return best;
  }

  function imageSource(img) {
    const rules = CS.SITE_RULES;
    for (const attr of [...rules.fullSizeImageAttrs, ...rules.lazyImageAttrs]) {
      const value = img.getAttribute(attr);
      if (value && !/^\s*data:/i.test(value)) return value;
    }
    for (const attr of rules.lazySrcsetAttrs) {
      const best = largestInSrcset(img.getAttribute(attr));
      if (best) return best;
    }
    const src = img.getAttribute('src');
    if (src && !/^\s*data:/i.test(src)) return src;
    for (const attr of rules.lastResortImageAttrs) {
      const value = img.getAttribute(attr);
      if (value) return value;
    }
    return null;
  }

  function isImageAddress(url) {
    const ext = extOfPath(url.pathname);
    return !ext || IMAGE_EXT.has(ext) || SCRIPT_EXT.has(ext) || isAttachment(url);
  }

  let probe = null;
  function videoSource(video) {
    const own = video.getAttribute('src') || video.getAttribute('data-src');
    if (own && !/^\s*blob:/i.test(own)) return own;
    let fallback = null;
    for (const source of video.querySelectorAll('source')) {
      const src = source.getAttribute('src') || source.getAttribute('data-src');
      if (!src || /^\s*blob:/i.test(src)) continue;
      const type = source.getAttribute('type');
      probe ??= document.createElement('video');
      if (!type || probe.canPlayType(type)) return src;
      fallback ??= src;
    }
    return fallback;
  }

  // Type of the file a link (or lightbox wrapper) points to, or null if it isn't a media file.
  function linkType(el, url) {
    const byExt = CS.typeOfExt(extOfPath(url.pathname));
    if (byExt) return byExt;
    const rule = CS.SITE_RULES.attachmentLinks.find((r) => r.test.test(url.href));
    if (!rule) return null;
    return (
      rule.typeHint?.(url) ||
      mediaTypeInText(el.getAttribute('title')) ||
      mediaTypeInText(el.textContent) ||
      (el.querySelector('img') ? 'image' : null)
    );
  }

  // A video on a video host (site-patterns.js → videoHosts): { host, id } or null.
  function hostedVideo(url, kind = 'pages') {
    for (const host of CS.SITE_RULES.videoHosts) {
      const id = host[kind]?.exec(url.href)?.[1];
      if (id) return { host: host.name, id, page: new URL(host.page(id)) };
    }
    return null;
  }

  const FRAME_SRC_ATTRS = ['src', 'data-src', 'data-lazy-src', 'data-s9e-mediaembed-src'];

  const dedupeKey = (url, site) => `${site.sameFileHost?.(url.hostname) || url.hostname}${url.pathname}${url.search}`;

  /**
   * Media on a page, in page order, without junk or duplicates.
   * page: the loader's page object the items belong to (null until the loader exists; the viewer fills it in).
   * seen: shared set of files already collected (across pages), so a file linked twice appears once.
   * live: true for the page the user is on; only then do items keep their elements (for "Show this post").
   * The returned array also has a `duplicates` count: media found but already seen.
   */
  CS.extractMedia = (doc, pageUrl, { page = null, seen = new Set(), live = false } = {}) => {
    const rules = CS.SITE_RULES;
    const base = CS.baseUrlOf(doc, pageUrl);
    const site = CS.siteFor(pageUrl);
    const skip = skipRulesFor(site);
    const wrappers = rules.fullSizeWrappers;
    const query = ['a[href]', 'img', 'video', 'iframe', ...wrappers.map((w) => w.selector)].join(', ');
    const covered = new Set(); // thumbnails whose full-size link was already taken
    const items = [];
    let duplicates = 0;

    const add = (url, type, el, hosted = null, name = null) => {
      const key = dedupeKey(url, site);
      if (seen.has(key)) {
        duplicates++;
        return;
      }
      seen.add(key);
      const post = CS.findPost(el);
      items.push({
        url: url.href,
        type,
        page,
        anchor: post?.anchor || null,
        name: name || site.fileName?.(el) || null,
        hosted, // { host, id } for a video on a video host; the file's address is asked for later
        el: live ? el : null,
        postEl: live ? post?.el || null : null,
      });
    };
    const cover = (el) => el.querySelectorAll('img, video').forEach((media) => covered.add(media));

    // A site that lists its own files (gofile): those are all there is, the rest of the page is thumbnails.
    const listed = live ? site.listFiles?.(doc) : null;
    if (listed) {
      for (const file of listed) {
        const url = CS.resolveUrl(file.url, base);
        if (url) add(url, file.type, file.el, null, file.name);
      }
      items.duplicates = duplicates;
      return items;
    }

    for (const el of doc.querySelectorAll(query)) {
      if (covered.has(el) || (skip.inside && el.closest(skip.inside))) continue;
      const tag = el.localName;

      if (tag === 'iframe') {
        // A video host's player (turbo.cr): the video itself is played, not the player.
        // Lazy frames may keep the real address in data-src while src is about:blank.
        for (const attr of FRAME_SRC_ATTRS) {
          const url = CS.resolveUrl(el.getAttribute(attr), base);
          const hosted = url && hostedVideo(url);
          if (hosted) {
            add(hosted.page, 'video', el, hosted);
            break;
          }
        }
        continue;
      }

      if (tag === 'a') {
        // A link to a media file: prefer it over the thumbnail inside.
        const url = CS.resolveUrl(el.getAttribute('href'), base);
        const hosted = url && hostedVideo(url);
        // A link to a video host, unless its text names a picture ("photo.jpg").
        if (hosted && mediaTypeInText(el.textContent) !== 'image') {
          cover(el);
          add(hosted.page, 'video', el, hosted);
          continue;
        }
        const type = url && linkType(el, url);
        if (!type) continue;
        cover(el);
        if (!isJunkUrl(url, skip)) add(url, type, el);
      } else if (tag === 'img') {
        const url = CS.resolveUrl(imageSource(el), base);
        const hosted = url && hostedVideo(url, 'thumbnail');
        if (hosted) {
          add(hosted.page, 'video', el, hosted);
          continue;
        }
        if (!url || !isImageAddress(url) || isJunkUrl(url, skip)) continue;
        if (isJunkImage(el, url, skip) || isTiny(el, url, skip, live)) continue;
        add(url, 'image', el);
      } else if (tag === 'video') {
        const url = CS.resolveUrl(videoSource(el), base);
        cover(el);
        if (url && !isJunkUrl(url, skip)) add(url, 'video', el);
      } else {
        const wrapper = wrappers.find((w) => el.matches(w.selector));
        const url = wrapper && CS.resolveUrl(el.getAttribute(wrapper.attr), base);
        const type = url && (linkType(el, url) || (el.querySelector('img') ? 'image' : null));
        if (!type) continue;
        cover(el);
        if (!isJunkUrl(url, skip)) add(url, type, el);
      }
    }

    items.duplicates = duplicates;
    return items;
  };
})();
