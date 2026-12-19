# Content Slideshow

A browser extension that turns a 4chan thread or a forum thread into a fullscreen slideshow of its images and videos.
One click on the toolbar button and it plays through the whole thread, page after page.

![The slideshow showing a picture, with the control bar at the bottom](screenshot.png)

- Shows images and videos at full size, in the order they were posted. Avatars, smilies, signatures and logos are skipped.
- Keeps going into the thread's next pages by itself. On 4chan it picks up new posts and then starts over.
- Images only, videos only, or both.
- Plays turbo.cr videos embedded in posts and links to bunkr videos, like any other video.
- Works on gofile folders: open the folder, then click the button.
- Works from the keyboard: pause, volume, skipping back and forward, playback speed. Download and "jump to the post" can get keys too.
- Closing and reopening continues where you were (until you reload the page).

## Install

It should work in Chrome, Brave, Edge and other Chromium browsers

It isn't in the Chrome Web Store, so it's installed by hand:

1. On this page, click **Code → Download ZIP**, and unzip it into a folder you'll keep.
   Deleting that folder later removes the extension.
2. Open `brave://extensions` (`chrome://extensions` in Chrome, `edge://extensions` in Edge).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `extension` folder inside the unzipped folder (the one with `manifest.json` in it).
5. Pin it: click the puzzle-piece icon in the toolbar, then the pin next to **Content Slideshow**.

**To update:** download the ZIP again, unzip it over the same folder (replace the files), then click the reload arrow
on the extension's card in the extensions page. Your settings are kept as long as it's the same folder.

## Use it

Click the toolbar button on a thread. The slideshow opens over the page and starts at once.
Click the button again, press **Esc**, or use the **✕** button to close it. The page is left as it was.

- Images stay up for 5 seconds. Videos play to the end with sound, then the next item comes.
- At the last item it loads the thread's next page in the background and keeps going.
- On 4chan there are no pages: at the last item it checks the thread for new posts (also when 4chan X's
  auto-update is off), and when there are none it starts over at item 1. It fetches the thread at most every 10 seconds.
  **←** on the first item goes round the other way, to the last item.
- If you started on a later page of a forum thread, **←** on the first item loads the page before it, and so on back
  to page 1. "Restart from the first item" then starts from the earliest page you went back to.
- Closing remembers where you were (and the filter). Opening the slideshow again on the same page continues there,
  loading the thread's pages on the way if needed. Reloading the page starts again from the first item.
- On a gofile folder it plays the folder's pictures and videos, in the order gofile lists them. Gofile shows 100 files
  at a time: for the rest, go to the folder's next page and click the button again. Subfolders aren't included.
- A file that can't be shown is skipped, and the message says why.
- If the page has no images or videos, nothing opens and the button shows **0** for a few seconds.
  On sites where it doesn't work well (Reddit, Twitch) the button does nothing and shows **OFF**.

| Key | Does |
| --- | --- |
| → | Next |
| ← | Previous |
| Home | First item |
| Space, or click the picture or video | Pause / play. On a message with choices, Space picks the highlighted one (for example "Restart from the first item") |
| Enter | Fullscreen on / off |
| M | Mute on / off (for this slideshow) |
| ↑ / ↓ | Volume |
| Z / X | Video: back / forward 5 seconds (the settings can change how far) |
| S / D | Video: slower / faster (the speed carries to the next videos) |
| R | Video: normal speed; press again for the speed before |
| 1 / 2 / 3 | All / Images only / Videos only |
| Esc | Close (in fullscreen, the first Esc leaves fullscreen) |

## Settings

Open them with the sliders button in the control bar, or right-click the toolbar icon → **Options**.

- Seconds per image, and what happens when a video ends (next item or loop).
- How many seconds **Z** and **X** skip in a video (5 at first).
- Which filter to start with: all, images only or videos only.
- The control bar: hidden until you move the mouse or click (the default), or also shown at the start and on key presses.
- Every key above can be changed. **Download** and **Show this post** have no key until you give them one.

The volume is saved by itself whenever you change it during a video, and it applies on every site.

## Privacy

- Nothing is collected, tracked or sent to the extension's author. There are no analytics.
- Nothing runs on a page until you click the button.
- Settings and the volume are kept in your browser.
- While the slideshow is open, besides loading the pictures and videos from where the page links to them,
  it only contacts:
  - the site you're on, to load the thread's other pages (as you, so threads you can see work);
  - turbo.cr and bunkr, when one of their videos is about to come up, to get the video's file address.

What the permissions are for:

| Permission | Why |
| --- | --- |
| Access to the tab you click on (`activeTab`, `scripting`) | To open the slideshow on that page, and only after your click |
| Storage | Your settings and the volume |
| Downloads | The Download key |
| turbo.cr, bunkr.cr, cdn.cr | To find the video files of turbo.cr and bunkr videos |

## Limits

- Forums that build their posts with JavaScript after loading (and infinite-scroll forums) aren't supported:
  their pages arrive empty.
- No shuffle, no YouTube embeds or 4chan sound posts, no zoom.
- Bunkr albums and pictures, and other video hosts, aren't played. Gofile links inside a thread are passed over:
  gofile only gives out its files on its own pages.
- turbo.cr and bunkr change their setup now and then; when they do, their videos may stop playing until the
  extension is updated.

## Changing it

The site knowledge is in short lists you can edit:

- `extension/media/site-patterns.js`: the sites where it's turned off (`turnedOffSites`), the video hosts
  (`videoHosts`), and rules for specific forums (next page, attachments).
- `extension/media/skip-rules.js`: what counts as junk (avatars, smilies, signatures, logos).

After changing a file, click the reload arrow on the extension's card in the extensions page, then reload the page.

## License

MIT. See [LICENSE](LICENSE).
