# Content Slideshow: how it works

A Manifest V3 extension for Brave, loaded unpacked from `extension/`. No build step, no dependencies, no tests in the
project: the user tests it in Brave on real 4chan threads and forums. The spec is
`Slideshow extension spec for Claude Code.docx` in the project root.

## Layout

```
extension/
├── manifest.json        permissions: activeTab, scripting, storage, downloads. Hosts: turbo.cr, bunkr.cr, *.cdn.cr.
├── background.js        toolbar click → inject the content files (not on turned-off sites); toolbar badges;
│                        downloads; opens the settings page; asks video hosts for file addresses
├── icon.png             toolbar icon (128 px, used for every size)
├── shared/settings.js   defaults, load/save/onChange for chrome.storage.local, hotkey names
├── media/
│   ├── skip-rules.js    junk filter lists (what NOT to show)
│   ├── site-patterns.js known forum patterns: turned-off sites, video hosts, per-site rules, attachment links, lazy attributes,
│   │                    post anchors, next/previous-page selectors and labels, page numbers in addresses
│   └── extract.js       finds media on a document in page order; dedupe; post anchors
├── paging/
│   ├── next-page.js     finds the next and previous pages and reads page numbers
│   └── loader.js        fetches next or earlier pages, one request at a time (polite delay, retries, charset),
│                        parses them, extracts media
├── viewer/
│   ├── styles.js        the viewer's CSS as a string (it goes into a shadow root)
│   ├── controls.js      builds the viewer DOM and small update methods; no decisions
│   ├── viewer.js        the slideshow: state, playback, navigation, filter, keys, loading, close
│   └── start.js         injected last; calls ContentSlideshow.toggle()
└── options/             settings page (html, css, js)
```

## Flow

1. Toolbar click: `background.js` injects the files listed in `CONTENT_FILES`, in order, into the tab's top frame.
   The call happens synchronously in the click handler so the click may count as a user gesture on the page.
   Nothing runs on any page before that click. On a host in `SITE_RULES.turnedOffSites` nothing is injected
   (`background.js` loads `site-patterns.js` with `importScripts` to read that list); the button shows "OFF".
2. Every file is an IIFE that adds to the shared namespace `globalThis.ContentSlideshow` (`CS`) in the extension's
   isolated world. Files are re-injected on every click, so they must stay safe to run twice:
   no top-level `const`/`let`, and only definitions until `start.js`.
3. `CS.toggle()` closes the open viewer, or extracts the page's media and, if there is any, creates a `Viewer`
   and opens it. Its return value ('opened', 'closed', 'empty') is the last value of `start.js`, so it comes back
   to `background.js`, which shows a "0" badge for 'empty'. The viewer is a fixed host element with a closed
   shadow root, appended to `<html>`.
4. Media comes from `CS.extractMedia(document, url, { live: true })` for the current page. Items are
   `{ url, type, page, anchor, name, el, postEl }`, where `page` is the loader's page object
   (`{ url, number, live, next, prev }`). `el` and `postEl` are kept only for the live page.
   Items refer to their page and the cache is keyed by item, never by index, because earlier pages go in front.
   Videos on video hosts (`SITE_RULES.videoHosts`: turbo.cr, bunkr) are found as the host's player frame, a link
   to the video, or its thumbnail; their item has `hosted: { host, id }` and `url` is the video's page. The file's
   address expires, so the viewer asks for it (`hosted-video` message → `background.js`, which runs the host's
   `findFile`; only it may read the hosts) while preloading or when showing it, and keeps it in `item.file`
   for an hour. When a host moves to a new domain, update its rule and `host_permissions` together.
   A site with `listFiles` (gofile) isn't a thread: on the live page that function's list replaces the search, and
   `findNextPage`/`findPrevPage` return null. gofile's rule opens, reads and closes the Preview of each file, all
   before the browser draws. Its API is Premium-only and its website signs its requests; don't copy that signature
   (it gets around their block, and a wrong one bans the user's IP for an hour), so gofile links in threads aren't played.
5. At the last matching item, `viewer.loadMore()` asks `CS.PageLoader` for the next page (same origin, user's cookies),
   appends its items, and keeps going until something matches the filter or `EMPTY_PAGES_LIMIT` pages pass.
   Outcomes: found, end, limit, error, aborted. Non-found outcomes are cached in `lastOutcome` until the user acts.
   Going back from the first item, `viewer.loadEarlier()` does the same with the previous page (only on request,
   never in advance) and prepends its items. Outcomes: found, start, limit, error, aborted; nothing is cached, so
   every ← press tries again. "Restart from the first item" starts at the earliest page loaded.
   Sites with `loopAtEnd` (4chan) never end: with no next page, `checkForNewPosts()` rescans the live page, then
   (at most every `NEW_POSTS_EVERY_MS`) fetches it again with `loader.refresh()` and keeps only posts not on the
   page. Nothing new → `next()` goes back to item 1. Their "end" outcome isn't cached.
   While a message with choices is up, the pause key runs its primary action (`viewer.showPanel` remembers it).
6. On close, the position (item address, its page number, the filter) goes in `CS.lastPosition`, which lives only
   in the page's memory: reopening on the same page continues there, reloading the page starts over at item 1
   (the user asked for that). `viewer.resume()` reopens there,
   loading pages toward the saved page number (at most `RESUME_PAGES_LIMIT`); any key press during that wins.
   A file that fails while shown is skipped at once, with the reason in the message (no retries: the user found the
   wait worse). A file whose preload broke, or that was skipped before, starts fresh when it comes up (`viewer.forget`).
7. Closing restores the page: html overflow and style attribute, scroll position, focus, fullscreen and wake lock.

## Testing checklist

The user tests in Brave. Things to check after a change:

- On a 4chan thread and on each forum the user uses: the right media is found at full size, junk is skipped
  (avatars, smilies, signatures, logos), the next page is found, and **Show this post** lands on the right post.
- The end of a thread ("No more pages"), a page with nothing matching the filter, and a failed page load.
- On 4chan: reaching the last item with 4chan X's auto-update off picks up new posts, and → at the end goes to item 1.
- Starting on a later page and going back with **←** past the first item.
- Right after the toolbar click: does it go fullscreen, and does the first video play with sound?
  If Brave doesn't count the toolbar click, the first key press or click in the slideshow switches to fullscreen
  and turns the sound on.
- Sound on 4chan: only /wsg/ and /gif/ allow webms with audio.

## Conventions

- Adding a content file means adding it to `CONTENT_FILES` in `background.js` (order matters: settings, media,
  paging, viewer, start last).
- Site knowledge goes in `media/site-patterns.js`, junk rules in `media/skip-rules.js`. Keep both short and readable;
  the user edits them.
- While the viewer is open, keys are caught on `window` in the capture phase and stopped, so the page's own hotkeys
  (4chan X) never see them. Ctrl/Alt/Meta combinations pass through to the browser.
- Only a couple of items around the current one keep `<img>`/`<video>` elements (`PRELOAD_AHEAD`/`PRELOAD_BEHIND`);
  the rest are released, so big threads stay light.
- Fullscreen: tried right away on the host element; if the browser refuses, the first key press or click does it.
  Sound: if the browser blocks unmuted autoplay, the video plays muted until the first key press or click.
