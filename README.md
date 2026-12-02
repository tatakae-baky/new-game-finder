# NoobFeed Game Finder

A Chrome side-panel extension that lists games newest first and shows which ones still need an article or guide.

## Install
1. Use Chrome 114 or newer (the side panel API needs it).
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick this folder.
4. Log in at https://nfapi.noobfeed.com, then click the extension icon.

The extension only reads data (GET requests) and needs you to be logged in. If a sync fails with a session message, log in again and press **Sync**.

## How coverage works
- A post counts for a game only when its `game_id` points at that game and its category is not ignored (default: `hardware`).
- A post counts as published when both `status` and `is_visible` are true. Otherwise it is **Pending**.
- Status: **Uncovered** (no posts), **Pending** (only unpublished posts), **Thin** (one published post), **Covered** (two or more).
- **Possible** means a post title contains the game's name but the post is linked to another game. It is shown for review and never changes the status.
- Release dates are shifted +6h so they land on the right Dhaka day. Year-only games count as upcoming until their year ends.

## Sorting
- **Newest release** / **Oldest release** order by release date.
- **Recently listed** puts the games added most recently in the NoobFeed backend first. The listing date comes from the game record's `created_at`; when the API omits it, the auto-increment `id` is used, which carries the same insertion order. Rows show how long ago they were listed.
- **Newest guide** puts the game whose guide was published most recently first. Only published guide posts count, and games with no published guide come last. While this sort is on, the Guide badge shows the guide's age.
- **Highest score** orders by score (unrated games last), breaking ties by newest release and then title.
- The release year and release window filters still apply while sorting, so pick **All years** and **Any date** to sort the whole list.

## Syncing
- First run downloads the game list and posts back to the chosen history depth.
- After that, Sync checks for new games and re-reads the last 45 days of posts (or back to a week before your last sync).
- The full game list is re-downloaded once a day. **Full re-sync** in Settings forces everything.
- Choosing a deeper history depth re-syncs automatically.

## Development
`preview.html` renders the panel with mock data in a normal browser tab: `?sort=listed`, `?sort=guides`, `?when=all` and `?year=all` preset the filters, and `?open`, `?settings`, `?empty` and `?slow` exercise the other states. It is not part of the extension package.
`node dev/sort.test.mjs` checks the sort orders and their badges against a stubbed DOM.
