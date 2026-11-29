<div align="center">

<img src="docs/media/logo.png" width="96" height="96" alt="Reddit Tweaks logo">

<h1>Reddit Tweaks</h1>

<p>
  <b>The Reddit website, finished.</b><br>
  Search every chat, filter any feed, decide how videos play, switch accounts, and bring back what Reddit hides.
</p>

<p>
  <a href="https://chromewebstore.google.com/detail/reddit-tweaks/mmkbhcddnohdcmjplkkclonndnknabnb">
    <img src="docs/media/chrome-web-store.svg" width="216" height="58" alt="Get it on Chrome Web Store">
  </a>
  &nbsp;&nbsp;
  <a href="https://addons.mozilla.org/en-US/firefox/addon/reddit-tweaks/">
    <img src="docs/media/firefox-addons.svg" width="216" height="58" alt="Get it on Firefox Add-ons">
  </a>
</p>

<p>
  <sub>Free &amp; open source · Zero tracking · Works on Chrome, Edge, Brave, Opera, Vivaldi, and Firefox (desktop &amp; Android)</sub>
</p>

<p>
  <a href="#whats-inside">What's inside</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<br>

<img src="docs/media/chat-search.png" width="860" alt="Chat search: the word coffee found in three messages across two conversations, with People, All and Messages tabs">

</div>

<br>

Reddit Tweaks is a free browser extension for **reddit.com** on desktop and mobile. It doesn't replace Reddit with a different app — it adds what's missing inside Reddit's own pages, styled like Reddit's own menus and buttons, so it feels like part of the site.

Everything can be switched on or off one feature at a time from the toolbar popup (which includes its own settings search and backup). Everyday improvements work right away; anything that talks to a service outside Reddit stays **off** until you turn it on.

## What's inside

- [Chat search](#chat-search) — find any message or person across your Reddit chats.
- [Feeds & browsing](#feeds--browsing) — one Sort & filter menu everywhere, smoother scrolling, and Back that remembers your place.
- [Videos, GIFs & media](#videos-gifs--media) — your rules for how videos, GIFs, and embeds start, sound, loop, open, and download.
- [Comments & reading](#comments--reading) — color-coded threadlines, jump buttons, AutoModerator collapse, and a better composer.
- [Profiles, accounts & history](#profiles-accounts--history) — switch accounts, search any profile, view accounts that blocked you, and keep longer history.
- [The archive *(optional)*](#the-archive-optional) — restore deleted posts and comments, and open banned communities.
- [Visual search *(optional)*](#visual-search-optional) — search Reddit by image and find visually similar posts.
- [More tools](#more-tools) — comment raffles, moderation filters, and phone-specific fixes.

## Chat search

Reddit's chat can only scroll back through what it has already loaded. Reddit Tweaks adds a real search box to the chat list, in full-page chat and in the floating chat window.

- **People, Messages, or All.** Find a conversation by name, or find the message itself with each match highlighted. Click a result to jump straight to it.
- **Every chat, not just recent ones.** Searches older message history on demand, including conversations Reddit no longer shows in the list.
- **Filters** for who sent it (`from:me`, `from:alice`), what it contains (`has:image`, `has:link`), and when (`after:2026-10-01`, or the date picker).
- **Private by design.** Your messages are indexed only on your own device and never uploaded anywhere. Check storage, pause indexing, or clear saved data anytime from the popup.

## Feeds & browsing

<img src="docs/media/feed-filters.jpg" align="right" width="360" alt="The Sort and filter menu on r/pics, showing the post type filter">

- **One Sort & filter menu** on Home, Popular, All, communities, custom feeds, and profiles. It combines sort, view (Card or Compact), and filters for:
  - **post type:** text, images, GIFs, videos, galleries, links, polls, embedded media, and more;
  - **flair, community, NSFW, and date;**
  - **posts awaiting approval** (your mod queue where you moderate, or optional archive view elsewhere).
- **Smooth scrolling** on long feeds, profiles, search results, and long comment threads.
- **Back returns you to where you were,** with the same posts in the same place, instead of reloading the feed from the top.
- **Clean shared links** without Reddit's tracking parameters, and **stop automatic translations** so posts stay in their original language.

<br clear="right">

## Videos, GIFs & media

<img src="docs/media/video-settings.png" align="right" width="300" alt="Video settings in the Reddit Tweaks popup, with the Videos start choices open">

Reddit decides when videos play and how loud. With Reddit Tweaks, you do:

- **How things start:** Reddit's default, autoplay muted, preview on hover (on phones, preview the one you stop on), or only when you press Play — separately for Reddit videos, GIFs, and embedded players.
- **What a click does:** play in place, open the post, or go full screen, with or without sound.
- **Seamless post transition:** a playing video carries on into its post at the exact same moment instead of restarting.
- **Post opened directly:** when you open a post's link, its video can start muted, with sound, or wait for Play.
- **Full-screen Media viewer:** browse Reddit's Media tab and Visual search in a full-screen viewer with arrow-key / swipe navigation, touch press-and-hold previews, and smooth continuation into the post.
- **Comfort settings:** one video at a time, remembered volume, hold to play at 2× speed, custom looping, preferred stream quality, and pause videos you scroll past (or keep them going in a floating mini-player).
- **Embedded players & downloads:** optionally keep embeds from sending you off to their own sites, use their native controls in place, and **download original images, galleries, GIFs, and videos** directly from posts.

<br clear="right">

## Comments & reading

- **Color-coded threadlines:** tint nested reply lines by depth (Classic, Muted, Autumn, plus a color-vision-safe palette) so deep threads are easy to follow.
- **Quick navigation:** floating **comment jump buttons** to step between top-level threads or sibling replies, plus a **Back to top** button.
- **Less clutter:** automatically collapse AutoModerator and pinned bot notices (with a one-line preview), start with child replies collapsed, or auto-load *"View more comments"* links as you scroll.
- **Better comment composer:** auto-opens the formatting bar, submits with `Ctrl+Enter` (`⌘+Enter` on Mac), and keeps session drafts per thread.

## Profiles, accounts & history

- **Switch accounts** right from Reddit's own account menu — or browse anonymously — without signing out and back in. Private windows stay isolated by default.
- **Profile search:** search anyone's posts and comments, including public activity Reddit hides from their profile.
- **Profiles that blocked you:** see that an account has blocked you, and view its public profile, posts, and comments anyway.
- **Longer history:** keep up to 5,000 viewed posts (or all of them) instead of Reddit's last 20 — stored only in your browser and searchable.
- **Redaction & removed content:** edit or delete your old posts and comments in bulk after reviewing every match, and see which of your posts and comments were quietly removed.
- **One search language everywhere:** chat, profiles, Saved, History, Hidden, and voted posts support `"exact phrases"`, `OR`, `-exclusions`, `(groups)`, and fields like `title:`, `u/`, `r/`, `site:`, `flair:`, and `type:image`. Press `Ctrl+/` (`⌘+/` on Mac) in any search box for quick tips, or see [docs/search-syntax.md](docs/search-syntax.md).

## The archive *(optional)*

Reddit Tweaks can use [Arctic Shift](https://arctic-shift.photon-reddit.com), a public archive of Reddit, to show what Reddit no longer does. It stays off until you turn on **Use the archive**. Then you can:

- read **deleted and removed comments and posts** where they used to be, including their text, images, and authors;
- open **banned and private communities** and search their old posts in Reddit's native layout;
- find **activity missing from profiles,** including deleted and suspended accounts;
- keep going in a filtered feed after Reddit's listing ends (Reddit stops at about 1,000 posts).

## Visual search *(optional)*

<p align="center">
  <img src="docs/media/visual-search.jpg" width="860" alt="The Visual tab in Reddit search showing golden retriever photos">
</p>

Turn on **Visual search** for a **Visual** tab in Reddit search that finds images, GIFs, and videos by what they look like.

- **Search with your own picture:** upload, paste, or drag in an image (resized and stripped of metadata first).
- **Find posts that look like one you're viewing:** from any post's `⋯` menu, or from an optional lens button on images, videos, and GIFs.
- **Built-in viewer:** clips preview as you hover or scroll, open in a full-screen viewer, and carry on into the post.

## More tools

- **Raffles:** pick random winners from a post's commenters right from its `⋯` menu, with account-age, karma, and keyword filters.
- **Awaiting approval filter:** show posts held for review, from your mod queue where you moderate or from the archive elsewhere.
- **On phones:**
  - dismiss Reddit's *"Open in App"* and mature-content app prompts so you can keep browsing in your browser;
  - optionally auto-reveal blurred NSFW media on posts you open;
  - choose per kind of page (Home, feeds, communities, posts, profiles, and search) whether Reddit's top bar stays visible, hides as you scroll down, or stays hidden until you pull down.

## Privacy

> [!NOTE]
> **Zero tracking, zero analytics, and zero developer servers.** Nothing is ever sent to the developers.

- Your settings, chat search index, viewed history, and saved accounts stay on your device.
- Saved account cookies stay strictly inside extension background storage — never shown to web pages or the popup, and deleted the moment you remove an account.
- Optional outside services (**Arctic Shift** for the archive, **infini.wtf** for Visual search, and **RedditRaffler** for public raffles) only receive what each feature needs, only after you turn them on or trigger them, and never receive your Reddit credentials.
- Back up or restore your settings anytime from the popup.

See [PRIVACY.md](PRIVACY.md) for the full breakdown.

## FAQ

**How do I install it?**
Click the **Chrome Web Store** or **Firefox Add-ons** button at the top of this page, then refresh any Reddit tabs you already have open. Store installs update automatically.

**Is this an official Reddit product?**
No. Reddit Tweaks is an independent, open-source project and isn't affiliated with Reddit.

**Does it work on old Reddit?**
No. It's built for the current website, `www.reddit.com`, on desktop and mobile browsers.

**Do I need to be signed in?**
Most features work either way. Chat search, account switching, redaction, and your removed-content tracker need you signed in.

**Will it slow Reddit down?**
It's built to do the opposite. Smooth scrolling skips work for posts far off screen, media settings stay passive until you customize them, and chat search reads from your own device instead of asking Reddit again.

**Something broke after Reddit changed its site.**
That happens occasionally. Please [open an issue](../../issues) with the page and what you expected to see.

<br>

<details>
<summary>Manual install from GitHub releases</summary>

<br>

Each [GitHub release](../../releases) also includes ready-to-use packages if you prefer installing manually or trying a build before store review finishes.

**Chrome, Edge, Brave and other Chromium browsers**

1. Download `reddit-tweaks-v….zip` from the [latest release](../../releases/latest) and unzip it.
2. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder, then refresh Reddit.
4. To update later, unzip the newer release over the old folder and press the reload button on the extension's card.

**Firefox (temporary install)**

1. Download `reddit-tweaks-firefox-v….zip` from the [latest release](../../releases/latest).
2. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on**, and select the zip. Firefox removes temporary add-ons when it restarts; use the Firefox Add-ons button at the top for a permanent install.

</details>

<details>
<summary>For developers &amp; contributors</summary>

```bash
npm install          # test tools only; the extension itself has no dependencies
npm test             # unit tests
npm run package      # builds artifacts/reddit-chat-search/ (load unpacked) and a zip
npm run preview      # local demo pages with made-up data
```

How to build, test, and release — and how each feature works internally — are in [docs/development.md](docs/development.md). The contribution workflow is in [AGENTS.md](AGENTS.md).

</details>
