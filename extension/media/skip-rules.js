// Junk filter: what the slideshow must NOT show. Edit these lists to tune it.
// Per-site additions go in site-patterns.js (the `skip` and `skipUrlParts` fields of a site).
(() => {
  const CS = (globalThis.ContentSlideshow ??= {});

  CS.SKIP_RULES = {
    // Media inside any of these elements is skipped: page header/footer, menus, profiles, signatures, reactions.
    inside: [
      'header',
      'footer',
      'nav',
      'noscript',
      '[role="banner"]',
      '[role="navigation"]',
      '[role="contentinfo"]',
      '#header',
      '#footer',
      '[class*="sidebar" i]',
      '[class*="avatar" i]',
      '[class*="signature" i]',
      '[id*="signature" i]',
      '[class*="userinfo" i]',
      '[class*="postprofile" i]',
      '[class*="reaction" i]',
    ],

    // Images whose address contains any of these are skipped (forum UI folders, avatar scripts, spacers).
    urlParts: [
      '/smilies/',
      '/smileys/',
      '/emoji/',
      '/emoticons/',
      '/avatars/',
      '/avatar/',
      '/customavatars/',
      'image.php?u=',
      '/icons/',
      '/ranks/',
      '/badges/',
      '/reputation/',
      '/statusicon/',
      '/buttons/',
      '/styles/',
      '/style_images/',
      '/themes/',
      'gravatar.com/',
      '/spacer.',
      '/pixel.',
      '/blank.',
      '/clear.gif',
    ],

    // Inline images whose file name, class or id contains one of these words are skipped.
    // Whole words only: "icon" matches "post-icon" and "icons", not "silicone".
    words: [
      'avatar',
      'smilie',
      'smiley',
      'smile',
      'emoji',
      'emoticon',
      'icon',
      'logo',
      'badge',
      'rank',
      'signature',
      'sprite',
      'spacer',
      'banner',
      'button',
      'reaction',
      'gravatar',
      'favicon',
    ],

    // Inline images are skipped when their size is known and both sides are under minSize pixels,
    // or either side is under minSide pixels (bars, dividers, rank images).
    minSize: 100,
    minSide: 40,
  };
})();
