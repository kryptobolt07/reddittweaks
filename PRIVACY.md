# Privacy

Reddit Tweaks runs in your browser. It has no account system, no analytics and no telemetry, and it sends nothing to its developers.

## What stays on your device

| Data | Why | How to remove it |
|---|---|---|
| Your settings and mute rules | To remember your choices and content filters | Edit in the popup or uninstall the extension |
| Chat directory and saved messages (when **Chat search** is on) | To search your Reddit chats and messages offline and instantly. Each Reddit account has its own separate database. The account ID chat was last used with, and hashes of that account’s room IDs, are kept in Reddit’s page storage so one account’s chats are never saved under another | Popup → Data → **Delete** next to an account removes that account’s; **All accounts** removes every account’s |
| Thread visits (when **New comments since last visit** is on) | To show `+N new` counts, unread comment highlights and visited post markers | Popup → Data → **Delete** next to the account or under **All accounts** |
| Viewed-post and NSFW history (when **History length** is raised or **NSFW posts in History** is on) | To keep more than Reddit's last 20 viewed posts or retain NSFW views Reddit leaves out | Popup → Data → **Delete**, set **History length** back to 20, or turn off **NSFW posts in History** |
| Removal checks (when **Check my posts and comments** is on) | To open your **Removed** tab from saved results and track removals or approvals | Popup → Data → **Delete** or **Clear this account's checks** |
| Saved accounts (when you use **Switch accounts**) | To switch between your Reddit accounts | Remove the account from the switcher |

Saved accounts keep each account's Reddit session cookies in extension storage that only the extension's background worker can read. They are never shown to web pages or the popup.

## What is sent elsewhere, and when

Reddit Tweaks talks to Reddit the same way Reddit's own site does when you browse. A few features use outside services, and all of them are off until you turn them on:

| Feature | Service | What it receives |
|---|---|---|
| **Use the archive** (off by default): restore deleted posts and comments, browse banned or private communities, find hidden activity | [Arctic Shift](https://arctic-shift.photon-reddit.com) | Usernames, community names, post and comment IDs and search words being looked up |
| **Visual search** (off by default) | [infini.wtf](https://infini.wtf) (`infini.wtf`, `video.infini.wtf`) | Your visual search words, links to public posts you search from, and images you choose to search with (resized, with metadata removed). Never your Reddit account or cookies |
| **Reverse image search** (off by default) | The search site you click (Google Lens, Bing, Yandex, TinEye or one of eight optional specialists) | Opens that site in a new tab with the picture's URL; nothing is sent until you click a site |
| **Raffles** (off by default): pointing at or opening a post’s ⋯ menu checks whether the post was already drawn, and you can run a public draw | [RedditRaffler](https://www.redditraffler.com) | The post’s ID or link, the rules you set for a public draw, and your RedditRaffler sign-in if you have one |
| **Direct embed controls** (off by default; your browser asks first) | The video players already embedded in Reddit posts | It lets the extension control players that are already loaded. When a player has no still picture, the extension reads one from that video’s own page, without cookies |

Downloads use your browser's own download manager.

## Permissions

- **Storage and unlimited storage**: settings, chat search and history on your device.
- **Cookies**: only for switching between your saved Reddit accounts.
- **Scripting**: to run on Reddit pages.
- **Declarative net request**: to set the `Referer` header on two kinds of request that need it: signed-out profile search on Reddit, and creating a public raffle on RedditRaffler.
- **Downloads**: for **Download media**.
- **Context menus**: for right-click **Mute selected text** when **Mute words & filters** is enabled.
- **Notifications (optional)**: requested only if you turn on **Notify me** under **Your removed content**.
- **Site access**: Reddit, plus the services listed above. Turning on Visual search also asks for Reddit's image servers (i.redd.it, preview.redd.it, cf.preview.redd.it, external-preview.redd.it), so the extension can read a post's picture when you search with it.

Reddit Tweaks is an independent project and is not affiliated with Reddit.
