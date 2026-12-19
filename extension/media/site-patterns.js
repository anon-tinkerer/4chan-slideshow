// Known patterns: how common forum software marks full-size files, posts and the next page.
// Every forum gets the same generic rules; this file is the short, easy-to-extend list on top of them.
(() => {
  const CS = (globalThis.ContentSlideshow ??= {});

  // Text taken out of HTML with a regex (there's no HTML parser in background.js), with entities undone.
  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
  const htmlText = (raw) => raw?.trim().replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name]) || null;

  CS.SITE_RULES = {
    // Sites where the toolbar button does nothing: they build their pages with scripts or show only junk.
    // Matched against the host name; (^|\.) also covers subdomains such as old.reddit.com.
    turnedOffSites: [/(^|\.)reddit\.com$/i, /(^|\.)redd\.it$/i, /(^|\.)twitch\.tv$/i],

    // Video hosts whose videos forums show as the host's own player in a frame. The slideshow plays the file
    // itself: background.js asks the host for the file's address just before the video comes up (it expires).
    // Each host also needs its address in host_permissions in manifest.json, or the extension can't ask it.
    //   pages      addresses of a video's frame or page; the first group is the video's id
    //   thumbnail  address of a video's thumbnail picture, taken as the video itself
    //   page       the video's own page, used as its address in the slideshow
    //   findFile   run by background.js: asks the host and resolves to { url, name } (or null: no video file).
    //              text(url) and json(url) fetch an address; ids contain only letters, digits and ._~/-
    videoHosts: [
      {
        name: 'turbo.cr',
        // Video ids can have "-" and "_" in them.
        pages: /^https:\/\/(?:www\.)?turbo\.cr\/(?:embed|v)\/([A-Za-z0-9_-]+)/i,
        thumbnail: /^https:\/\/static\.scdn\.st\/[^/]+\/thumbs\/([A-Za-z0-9_-]+)\.jpg/i,
        page: (id) => `https://turbo.cr/v/${id}`,
        // turbo.cr hands out the file's address (signed for about 2 hours) as JSON.
        async findFile(id, { json }) {
          const info = await json(`https://turbo.cr/api/sign?v=${id}`);
          return info?.success && info.url ? { url: info.url, name: info.original_filename } : null;
        },
      },
      {
        name: 'bunkr',
        // Links to single files on any bunkr domain (bunkr.cr, bunkr.si, bunkrr.su…). Old domains are dead,
        // so files are always looked up on bunkr.cr. Albums (/a/) aren't played.
        pages: /^https?:\/\/(?:app\.)?bunkr+\.[a-z]{2,6}\/((?:f|v)\/[A-Za-z0-9._~-]+)/i,
        page: (id) => `https://bunkr.cr/${id.replace(/^v\//, 'f/')}`, // a /v/ link is the same file as /f/
        // The file page names the file on bunkr's CDN (jsCDN); a signing service (signUrl) adds a token that expires.
        async findFile(id, { text, json }) {
          const html = await text(`https://bunkr.cr/${id}`);
          const read = (name) => {
            const value = new RegExp(`var\\s+${name}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(html)?.[1];
            return value == null ? null : JSON.parse(`"${value}"`);
          };
          const [cdn, type, signUrl] = [read('jsCDN'), read('jsType'), read('signUrl')];
          if (!cdn || !type?.startsWith('video/')) return null; // images and other files aren't played
          const url = new URL(cdn);
          if (signUrl) {
            const { token, ex } = await json(`${signUrl}?path=${encodeURIComponent(decodeURIComponent(url.pathname))}`);
            url.searchParams.set('token', token);
            url.searchParams.set('ex', ex);
          }
          return { url: url.href, name: htmlText(/<h1[^>]*>([^<]+)<\/h1>/.exec(html)?.[1]) };
        },
      },
    ],

    // Extras for specific sites. To add one, copy an entry; every field except `hosts` is optional.
    //   skip          extra CSS selectors whose media is junk
    //   skipUrlParts  extra address parts that mark junk images
    //   sameFileHost  maps mirror hosts to one name, so the same file isn't shown twice
    //   fileName      the original file name for downloads
    //   nextPage      the next page's address when the site has an unusual "next" control
    //   prevPage      the same for "previous"
    //   loopAtEnd     a thread that keeps growing: at the last item, check it for new posts, then start over at item 1
    //   listFiles     for sites that aren't threads: the page's files as [{ url, type, name, el }], or null to search the
    //                 page as usual. Such a page is shown on its own: no next or previous pages are loaded
    sites: [
      {
        name: '4chan',
        hosts: /(^|\.)4chan(nel)?\.org$/i,
        loopAtEnd: true,
        skip: [
          '.boardBanner',
          '#boardNavDesktop',
          '#boardNavDesktopFoot',
          '.navLinks',
          '.postInfo',
          '.post-hidden',
          '.postContainer[hidden]',
          '.thread[hidden]',
          '.adl',
          '.adc-resp',
          '.adc-resp-bg',
          // 4chan X
          '#header-bar',
          '#qr',
          '#a-gallery',
          '#ihover',
          '#menu',
        ],
        skipUrlParts: ['s.4cdn.org/'], // 4chan's own UI images: flags, spoiler and "file deleted" pictures
        sameFileHost: (host) => (/^(i|is\d*)\.(4cdn|4chan|4channel)\.org$/i.test(host) ? 'i.4cdn.org' : host),
        fileName: (el) => {
          const info = el.closest('.file')?.querySelector('.fileText');
          const link = info?.querySelector('a');
          const name =
            info?.getAttribute('title') ||
            link?.getAttribute('title') ||
            link?.querySelector('.fnfull')?.textContent ||
            link?.textContent;
          return name?.trim() || null;
        },
        // Board index pages use form buttons for "Next" and "Previous".
        nextPage: (doc) => doc.querySelector('.pagelist .next form[action]')?.getAttribute('action'),
        prevPage: (doc) => doc.querySelector('.pagelist .prev form[action]')?.getAttribute('action'),
      },
      {
        name: 'gofile',
        hosts: /(^|\.)gofile\.io$/i,
        // A folder only shows thumbnails; a file's real address appears when its Preview is opened. So the Preview of
        // every picture and video is opened, read, emptied and closed again in one go, before the browser draws or
        // loads anything. Files without a Preview button (gofile won't show them) are left out.
        listFiles: (doc) => {
          const read = (box, el, name) => {
            const media = box?.querySelector('video, img');
            const url = (media?.querySelector('source') || media)?.getAttribute('src');
            return url ? [{ url, type: media.localName === 'video' ? 'video' : 'image', name: name?.trim() || null, el }] : [];
          };

          const single = doc.querySelector('#fm-file-preview'); // the page of one file shows it right there
          if (single) return read(single, single, single.parentElement.querySelector('h1')?.textContent);

          const rows = [...doc.querySelectorAll('.fm-row')];
          if (!rows.length) return null;
          const files = rows.filter((row) => row.querySelector('[data-lucide="file-image"], [data-lucide="file-video"]'));
          const dialogs = () => [...doc.querySelectorAll('[role="dialog"]')];
          // Each time a Preview opens, gofile redraws every marked icon on the page and hides the scrollbar, which takes
          // many seconds in a big folder. So the marks are taken off and the scrollbar is hidden once, meanwhile.
          const icons = [...doc.querySelectorAll('[data-lucide]')].map((el) => [el, el.getAttribute('data-lucide')]);
          icons.forEach(([el]) => el.removeAttribute('data-lucide'));
          const html = doc.documentElement;
          const style = html.getAttribute('style');
          html.style.setProperty('overflow', 'hidden', 'important');
          try {
            return files.flatMap((row) => {
              const open = new Set(dialogs());
              row.querySelector('[data-action="preview"]')?.click();
              const dialog = dialogs().find((el) => !open.has(el));
              const file = read(dialog?.querySelector('[data-body]'), row, row.querySelector('p')?.textContent);
              dialog?.querySelectorAll('[data-body] :is(video, img, source)').forEach((el) => el.removeAttribute('src'));
              dialog?.querySelector('[data-close]')?.click();
              return file;
            });
          } finally {
            icons.forEach(([el, name]) => el.setAttribute('data-lucide', name));
            if (style === null) html.removeAttribute('style');
            else html.setAttribute('style', style);
          }
        },
      },
    ],

    // Links to full-size files whose address has no file extension.
    // typeHint reads the type from the address when it can; otherwise the link's text, title or thumbnail decides.
    attachmentLinks: [
      {
        name: 'XenForo', // /attachments/photo-jpg.12345/
        test: /\/attachments\/[^/?#]+\.\d+\/?(?:[?#]|$)/i,
        typeHint: (url) => CS.typeOfExt(/-([a-z][a-z0-9]{1,4})\.\d+\/?$/i.exec(url.pathname)?.[1]?.toLowerCase()),
      },
      { name: 'vBulletin', test: /\/attachment\.php\?(?:[^#]*&)?attachmentid=\d+/i },
      { name: 'vBulletin 5', test: /\/filedata\/fetch\?(?:[^#]*&)?id=\d+/i },
      { name: 'MyBB', test: /\/attachment\.php\?(?:[^#]*&)?aid=\d+/i },
      { name: 'phpBB', test: /\/download\/file\.php\?(?:[^#]*&)?id=\d+/i },
      { name: 'SMF', test: /[?;&]action=dlattach/i },
      { name: 'Invision', test: /\/attachment\.php\?(?:[^#]*&)?id=\d+/i },
    ],

    // Elements (not links) that carry the full-size address in a data attribute, around a thumbnail.
    fullSizeWrappers: [
      { selector: '.js-lbImage[data-src]', attr: 'data-src' }, // XenForo lightbox
      { selector: '[data-full-src]:not(img)', attr: 'data-full-src' },
      { selector: '[data-fancybox][data-src]:not(img)', attr: 'data-src' },
    ],

    // Where an <img> keeps its address, best first. Lazy-loading sites put the real one in a data attribute.
    fullSizeImageAttrs: ['data-full-src', 'data-fullsrc', 'data-zoom-image', 'data-zoom-src', 'data-orig-file', 'data-original-src', 'data-hires'],
    lazyImageAttrs: ['data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-actualsrc', 'data-echo', 'data-ll-src'],
    lazySrcsetAttrs: ['data-srcset', 'data-lazy-srcset', 'srcset'],
    lastResortImageAttrs: ['data-url'],

    // How to find the post an item came from. First the rules below, then any ancestor whose id looks like a post id.
    posts: [
      { selector: 'article[data-content^="post-"]', anchor: (el) => el.getAttribute('data-content') }, // XenForo 2
    ],
    // p123 (4chan, phpBB), post_123 / post-123 (vBulletin, MyBB, XenForo 1), msg123 (SMF), elComment_123 (Invision)…
    postIdPattern: /^(?:js-|td_|el)?(?:p|pc|post|pid|msg|message|reply|comment|entry)[-_]?\d+$/i,

    // Next page, tried in this order after the site's own nextPage and rel="next".
    nextLinks: [
      'a.pageNav-jump--next', // XenForo 2
      '.pagination .next a', // phpBB
      'li.next a',
      'a.pagination_next', // MyBB
      'li.ipsPagination_next a', // Invision
      'a.nextpostslink',
      'a[title^="next page" i]', // vBulletin 3
      'a[aria-label^="next page" i]',
      'a.next',
    ],
    // Labels of a "next" link inside a pagination block ("Next page" alone is accepted anywhere).
    nextLabels:
      /^(?:next(?:\s*page)?|next\s*[›»>→]+|[›»>→]|older(?:\s*posts)?|siguiente|suivante?|weiter|nächste(?:\s*seite)?|avanti|successiva|próxima|volgende|następna|далее|следующая|nästa|neste|næste|seuraava|sonraki)$/i,
    // Previous page, found the same way, for going back past the first item.
    prevLinks: [
      'a.pageNav-jump--prev', // XenForo 2
      '.pagination .previous a',
      '.pagination .prev a', // phpBB
      'li.previous a',
      'li.prev a',
      'a.pagination_previous', // MyBB
      'li.ipsPagination_prev a', // Invision
      'a.previouspostslink',
      'a[title^="prev page" i]', // vBulletin 3
      'a[title^="previous page" i]',
      'a[aria-label^="previous page" i]',
      'a.prev',
    ],
    prevLabels:
      /^(?:prev(?:ious)?(?:\s*page)?|[‹«<←]+\s*prev(?:ious)?|prev(?:ious)?\s*[‹«<←]+|[‹«<←]|newer(?:\s*posts)?|anterior|précédente?|zurück|vorherige(?:\s*seite)?|precedente|vorige|poprzednia|назад|предыдущая|föregående|forrige|edellinen|önceki)$/i,

    paginationContainers:
      '[class*="pagination" i], [class*="pagenav" i], [class*="page-nav" i], [class*="pager" i], [class*="pagelink" i], [class*="pagelist" i], [class*="paging" i], [class*="pages" i], [id*="pagination" i]',
    // Inside a pagination block, the current page number sits in one of these.
    currentPageMarkers: '[aria-current="page"], .pageNav-page--current, .active, .current, .selected, .current_page, .pagination_current',
    currentPagePlainMarkers: 'strong, b, em, span', // only counted when they aren't inside a link

    // Page numbers in addresses. Used to label pages and, as a last resort, to guess the next or previous page.
    pageNumberInUrl: [
      /(\/page-)(\d+)(?=[/?#]|$)/i, // XenForo
      /(\/page\/)(\d+)(?=[/?#]|$)/i,
      /(\/page)(\d+)(?=[/?#.]|$)/i, // vBulletin SEO links
      /([?&;](?:page|pg|pagenum|pageno|pagina|seite)=)(\d+)/i,
    ],
  };
})();
