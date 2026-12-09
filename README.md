<div align="center">

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/banner-dark.webp"><img src="docs/media/banner-light.webp" width="880" alt="Reddit Tweaks: the Reddit website, finished. Chat search and the Sort and filter menu inside reddit.com."></picture>

<h1>Reddit Tweaks</h1>

<p>
  <a href="https://chromewebstore.google.com/detail/reddit-tweaks/mmkbhcddnohdcmjplkkclonndnknabnb"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/chrome-web-store-dark.svg"><img src="docs/media/chrome-web-store.svg" width="228" height="66" alt="Get it on Chrome Web Store"></picture></a>
  <a href="https://addons.mozilla.org/en-US/firefox/addon/reddit-tweaks/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/firefox-addons-dark.svg"><img src="docs/media/firefox-addons.svg" width="228" height="66" alt="Get it on Firefox Add-ons"></picture></a>
</p>

<p>
  <sub>Chrome, Edge, Brave, Opera, Vivaldi and Firefox · desktop and Android · free and open source</sub>
</p>

<p>
  <a href="#features">Features</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="#install">Install</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="#for-developers">Developers</a>
</p>

</div>

**Reddit Tweaks brings RES-style power features and missing quality-of-life tools to modern Reddit (`www.reddit.com`), built inside Reddit's own pages and in Reddit's own style.** Search your whole chat history, filter and mute any feed, decide how videos play, switch accounts, see deleted comments and bulk delete your old posts. Nearly every feature has its own switch, and anything that uses a service outside Reddit stays off until you turn it on.

<a id="features"></a>

<table>
  <tr>
    <td width="50%" align="center"><a href="#chat-search"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/tile-chat-dark.webp"><img src="docs/media/tile-chat-light.webp" width="100%" alt="Chat search: find any message, in any chat"></picture></a></td>
    <td width="50%" align="center"><a href="#feeds-and-muting"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/tile-feeds-dark.webp"><img src="docs/media/tile-feeds-light.webp" width="100%" alt="Sort and filter: one menu for every feed"></picture></a></td>
  </tr>
  <tr>
    <td align="center"><a href="#chat-search"><b>Chat search</b></a><br><sub>Whole chat history · Date picker · Per-account index</sub></td>
    <td align="center"><a href="#feeds-and-muting"><b>Feeds &amp; muting</b></a><br><sub>Sort &amp; filter · Mute words, users &amp; subreddits</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="#videos-and-gifs"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/tile-videos-dark.webp"><img src="docs/media/tile-videos-light.webp" width="100%" alt="Videos and GIFs: you decide how they play"></picture></a></td>
    <td width="50%" align="center"><a href="#comments"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/tile-comments-dark.webp"><img src="docs/media/tile-comments-light.webp" width="100%" alt="Comments: threads you can follow"></picture></a></td>
  </tr>
  <tr>
    <td align="center"><a href="#videos-and-gifs"><b>Videos &amp; GIFs</b></a><br><sub>Stop autoplay · Hover preview · Video downloads</sub></td>
    <td align="center"><a href="#comments"><b>Comments</b></a><br><sub>New comments · Threadlines · Jump buttons</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="#accounts-and-profiles"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/tile-accounts-dark.webp"><img src="docs/media/tile-accounts-light.webp" width="100%" alt="Accounts: switch without signing out"></picture></a></td>
    <td width="50%" align="center"><a href="#visual-and-reverse-image-search"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/tile-visual-dark.webp"><img src="docs/media/tile-visual-light.webp" width="100%" alt="Visual search: find posts by how they look"></picture></a></td>
  </tr>
  <tr>
    <td align="center"><a href="#accounts-and-profiles"><b>Accounts &amp; profiles</b></a><br><sub>Account switcher · Bulk delete · Removed alerts</sub></td>
    <td align="center"><a href="#the-archive"><b>Archive</b></a> &amp; <a href="#visual-and-reverse-image-search"><b>visual search</b></a><br><sub>See deleted comments · Reverse image search</sub></td>
  </tr>
</table>

---

## Chat search

Search your entire Reddit chat history: every message in every chat, back to the first one, in full-page chat and in the floating window.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/chat-search-dark.webp"><img src="docs/media/chat-search-light.webp" width="880" alt="Chat search in Reddit chat: the word coffee highlighted in six messages from five conversations"></picture></p>

- **Nothing is out of reach.** Every search goes through all your conversations, including group chats, threads, modmail and old chats Reddit no longer lists, and fetches older history from Reddit as it goes. Matches appear newest first, and very long histories keep loading as you scroll the results. You don't need to open or scroll a chat first.
- **Checked once, kept.** History that has been checked once is saved on your device, so later searches don't fetch it again.
- **Search People, Messages or All.** Matches are highlighted, and a click jumps straight to the message.
- **Narrow it down** with a date picker and filters such as `from:me`, `has:image` and `after:2026-10-01`.
- **Keep accounts apart.** Messages are saved only on your device, in a separate database for each Reddit account that you can delete on its own.
- **Faster chat updates** *(off until you turn it on)*: keeps Reddit's own chat connection warm across brief tab switches and recovers stalled polls faster without starting a second sync loop.

---

<a id="feeds"></a>
## Feeds and muting

One **Sort & filter** menu on Home, Popular, All, communities, custom feeds and profiles, plus client-side muting and reading tools.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/feeds-dark.webp"><img src="docs/media/feeds-light.webp" width="880" alt="The Sort and filter menu on a community, and its post type choices"></picture></p>

- **See only what you want:** filter by post type, flair, community and NSFW, and by date on profiles. Signed out, Reddit's Best/Hot/New/Top/Rising, country and state sorts are in the same menu.
- **Mute words & filters** *(off until you turn it on)*: mute keywords, users and subreddits. Hide posts and comments by keyword, safe regex, user (`u/`), community (`r/`), domain or flair, with exceptions, community scopes, expiry dates (`24h`/`7d`/`30d`), **RES rule import**, `"N muted · Show"` peek, quick mute from a post's `⋯` menu, and right-click **Mute selected text** (touch button on phones).
- **Select & copy text on cards** *(desktop)*: drag over any post title or snippet in feeds, profiles and search results to select and copy it while clicks still open the post.
- **Keep your place & scroll smoothly:** Back returns to the same posts, the **Loading bar** choice can add Reddit's orange bar on Back or Forward (or hide every bar), filtered feeds release off-screen hidden cards and pause pagination until you scroll near the end, and desktop smooth scrolling skips drawing what is far off screen.

<details>
<summary>More for feeds &amp; mobile</summary>

<br>

- **Clean shared links** without Reddit's tracking parameters. *(off until you turn it on)*
- **Stop auto-translation**, removing `?tl=` so posts open in their original language. *(off until you turn it on)*
- **Awaiting approval filter:** posts held for review, from your mod queue where you moderate, or from the archive elsewhere if you use it.
- **Back to top button** after you scroll down feeds and comment threads. *(off until you turn it on)*
- **On phones:** no "Open in App" prompts, a top bar you can hide per page type, and optional auto-reveal for blurred NSFW media on opened posts. *(the last one is off until you turn it on)*

</details>

---

## Videos and GIFs

Everything starts on Reddit's own behavior. Change only what bothers you.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/videos-dark.webp"><img src="docs/media/videos-light.webp" width="880" alt="Video settings in the popup: autoplay muted, preview on hover, or only when I press Play"></picture></p>

- **Stop autoplay, or choose how they start:** autoplay muted, preview on hover (on phones, the one you stop on) or only when you press Play. Videos, GIFs and embedded players each have their own choice.
- **Choose what a click does:** play in the feed, open the post or go full screen, with or without sound.
- **Open a post without restarting its video.** It carries on from the same moment, with remembered volume across native and embedded players (such as YouTube and Vimeo).
- **Download Reddit videos**, GIFs, images and galleries from a post.

<details>
<summary>More for videos</summary>

<br>

- **Full-screen viewer** for Reddit's Media tab and Visual search, with arrow keys or swipes, plus hold-to-preview on mobile.
- **Posts opened directly** can start muted, with sound or paused.
- **Play one video at a time**, remember your volume without unexpectedly unmuting, and hold a video for 2× speed.
- **Looping and quality:** always, never or short videos only, and Auto, highest or data saver.
- **Scrolling past** can pause the video or keep it in a floating mini-player *(beta)*.
- **Embedded players:** control them in place and stop them opening their own sites. Your browser asks for access first.

</details>

---

## Comments

Long threads, made readable. These are all off until you pick the ones you like.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/comments-dark.webp"><img src="docs/media/comments-light.webp" width="880" alt="A thread with a different line color for each reply depth"></picture></p>

- **New comments since your last visit** *(off until you turn it on)*: shows `+N new` counts on visited posts in feeds, highlights unread comments inside threads, labels collapsed replies with `+N new`, lets you pick earlier visit cutoffs (`Previous visits`, up to 15 per thread or time windows), step between new replies, or filter **New only** (auto-expanding "more comments"). Also supports visited/unvisited post accents or dimming on feeds, saved locally per account.
- **Color-coded threadlines** in three palettes, plus a color-vision-safe one.
- **Jump buttons** to move between top-level comments and sibling replies.
- **Less clutter:** collapse AutoModerator and pinned bots, start with replies collapsed, or load more comments as you scroll.
- **A better composer:** the formatting bar is open, `Ctrl+Enter` (`⌘+Enter`) submits, and drafts last for the session.

---

## Accounts and profiles

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/accounts-dark.webp"><img src="docs/media/accounts-light.webp" width="880" alt="The popup: three saved accounts with Switch buttons, and the saved chat data of each account with its own Delete button"></picture></p>

- **Switch accounts** from Reddit's account menu or the popup without signing out, or browse anonymously.
- **Search any profile**, including public posts and comments its owner hides from the page, plus profiles and comments from accounts that blocked you.
- **Your removed content** *(off until you turn it on)*: monitors your own posts and comments in the background of an active Reddit tab (paced, up to 40 requests/hour, configurable per trigger), opens your **Removed** tab straight from saved results, optionally marks status on cards and the toolbar badge, and offers optional **browser notifications** on removals or approvals.
- **Keep a longer history:** up to 5,000 viewed posts (or no limit) instead of Reddit's 20, plus optional **NSFW posts in History** and desktop **Recent Posts** on this device.
- **Bulk delete your posts and comments.** Filter by date, community, score and keyword, review every match, then overwrite, delete, or overwrite then delete them.

<details>
<summary>More for accounts and profiles</summary>

<br>

- **Profiles that blocked you:** see that an account blocked you, and view its public profile anyway. *(In Firefox: archived activity, with the archive on.)* Their posts and comments on post pages have their own switch.
- **Signed-out comment search** *(Chromium browsers; in Firefox the archive covers part of it)*: also find comments Reddit leaves out of a profile, on the tabs you choose. *(off until you turn it on)*
- **Private windows:** accounts saved there are forgotten when the browser closes, unless you choose to keep them.
- **Per-account Data controls:** Popup → **Data** groups saved chats, thread visits, viewed posts and removal checks by account, each with its own **Delete**.
- **Raffles:** draw random winners from a post's commenters, with account-age, karma and keyword rules. Draw privately in your browser, or publicly on RedditRaffler. *(off until you turn it on)*
- **One search language** for chats, profiles, Saved, History and the rest: `"exact phrases"`, `OR`, `-exclusions`, `(groups)`, `title:`, `flair:` and more. See the [search guide](docs/specs/search-syntax.md).

</details>

---

<a id="the-archive"></a>
## See deleted comments (the archive)

*Optional, off by default.* Turn on **Use the archive** to fill gaps from [Arctic Shift](https://arctic-shift.photon-reddit.com), a public archive of Reddit.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/archive-dark.webp"><img src="docs/media/archive-light.webp" width="880" alt="The same thread twice: a comment deleted by its author on Reddit, and its original text and author shown with the archive"></picture></p>

- **Read deleted and removed** posts and comments where they used to be.
- **Find activity missing from profiles,** including deleted and suspended accounts.
- **Open banned and private communities** with **Banned and private communities** switched on too, and search their old posts.

The archive doesn't have everything, so some posts and comments can't be brought back.

---

<a id="visual-search"></a>
## Visual and reverse image search

*Optional, off by default.* Find visually similar posts on Reddit with [infini.wtf](https://infini.wtf), or reverse-search pictures and paused video frames across 12 external sites.

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/visual-search-dark.webp"><img src="docs/media/visual-search-light.webp" width="880" alt="The Visual tab in Reddit search, with a grid of mountain and lake pictures"></picture></p>

- **Visual tab in Reddit search:** search in words or with your own picture (upload, paste or drag it in), preview clips in the grid and open them in the full-screen viewer.
- **Reverse image search (12 sites):** look up any post image, gallery slide or video on **Google Lens, Bing Visual Search, Yandex Images, TinEye**, plus eight specialists (**Copyseeker, SauceNAO, ascii2d, IQDB, trace.moe, AnimeTrace, ImgOps, FotoForensics**) from the `⋯` menu or a lens button. Nothing is sent until you pick a site.
- **Search or copy a paused video frame:** played Reddit videos (and embedded players like YouTube when **Direct embed controls** is enabled) search or copy the exact frame on screen instead of just the thumbnail, and Back returns the video to that point.

---

## Privacy

**No tracking, no analytics, and nothing is ever sent to the developers.**

| Your data | Where it is | How to remove it |
|---|---|---|
| Settings &amp; mute rules | On your device | Edit in popup or uninstall the extension |
| Chat messages | On your device, in a separate database for each Reddit account | Popup → **Data** → **Delete** next to the account |
| Saved accounts | On your device. Session cookies are never shown to pages or the popup | Remove the account from the switcher |
| Thread visits, viewed &amp; NSFW history, removal checks | On your device, grouped per account (only when those features are used) | Popup → **Data** → **Delete** per kind or per account |

| Outside service | When it is used | What it receives |
|---|---|---|
| Arctic Shift | After you turn on **Use the archive** | The names, IDs and search words being looked up |
| infini.wtf | After you turn on **Visual search** | Your search words, links to public posts, and pictures you search with (resized, metadata removed) |
| Reverse image search sites | After you turn on **Reverse image search** and click a site | Opens that site in a new tab with the image URL; nothing is sent before you click |
| RedditRaffler | After you turn on **Raffles**: when you point at or open a post's `⋯` menu, to show whether it was already drawn, and for public draws | The post's ID or link, your rules for a public draw, and your RedditRaffler sign-in if you have one |
| Embedded video players | After you allow **Direct embed controls** | A request for a missing preview image, without cookies |

None of them receives your Reddit password or session. [PRIVACY.md](PRIVACY.md) has the full list.

---

## Install

1. Get it from the [Chrome Web Store](https://chromewebstore.google.com/detail/reddit-tweaks/mmkbhcddnohdcmjplkkclonndnknabnb) (also for Edge, Brave, Opera and Vivaldi) or [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/reddit-tweaks/).
2. Refresh the Reddit tabs you already have open.
3. Click the toolbar icon to choose your features. Updates are automatic.

<details>
<summary>Install by hand from GitHub</summary>

<br>

**Chrome, Edge, Brave and other Chromium browsers**

1. Download `reddit-tweaks-v….zip` from the [latest release](../../releases/latest) and unzip it.
2. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder, then refresh Reddit.
4. To update later, unzip the newer release over the old folder and press the reload button on the extension's card.

**Firefox (temporary install)**

1. Download `reddit-tweaks-firefox-v….zip` from the [latest release](../../releases/latest).
2. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on**, and select the zip. Firefox removes temporary add-ons when it restarts; use the Firefox Add-ons button at the top for a permanent install.

</details>

---

## FAQ

**Is this an official Reddit product?**
No. It's an independent, open-source project and isn't affiliated with Reddit.

**Do I need to be signed in?**
Not for most features. Chat search, bulk delete and your removed content need you to be.

**Does chat search find old messages?**
Yes, all of them. A search reaches back through every chat to the first message, fetching older history from Reddit as it goes. The first search over a long history takes a little longer; after that it's remembered.

**Does it work on old Reddit?**
No. It's built for the current website, `www.reddit.com`, on desktop and in mobile browsers.

**What happens to my saved chats when I update?**
They're kept. If an update changes how they're stored, they move by themselves in the background and search keeps working meanwhile.

**Something broke after Reddit changed its site.**
Please [open an issue](../../issues) with the page and what you expected to see.

---

## For developers

<details>
<summary>Build, test and contribute</summary>

<br>

```bash
npm install          # test tools only; the extension itself has no dependencies
npm test             # unit tests
npm run package      # builds artifacts/reddit-chat-search/ (load unpacked) and a zip
npm run preview      # local demo pages with made-up data
```

- [docs/guides/development.md](docs/guides/development.md): building, testing, releasing, and architecture overview.
- [docs/FEATURE-MAP.md](docs/FEATURE-MAP.md) & [docs/specs/](docs/specs): feature-to-file routing and living specifications.
- [AGENTS.md](AGENTS.md): the contribution workflow.
- [scripts/readme/](scripts/readme): retakes the pictures on this page.

</details>

<br>

<sub>Pictures show the real extension on made-up pages, people and artwork.</sub>
