# Changelog

All notable changes to Quantum Ledger will be documented here.

## [Unreleased]

### Before you update
- The app first saves a copy of your data as `backup-before-update-6.db`, in case you want to [go back](README.md#download)

### Added
- **Your trades log themselves.** The app reads the cargo you buy and sell from the game's log, and fills in the commodity, SCU, price and place on your trading run. This happens when that is the only run going on. Otherwise, pick the run yourself on the **Trading** page or on the run's **Trading** tab
  - What you may have typed in already is listed but not added, so it doesn't count twice
  - With Game Telemetry on, the app no longer asks what you spent the money on when it was a trade that it added
  - **Import older logs** on Contracts also finds older trades
- **Crew can join and leave during a run.** A run's Overview now shows who is aboard, with **Add or remove crew**. When you add someone, choose whether they join now or were there since the start. When you remove someone, choose whether they are leaving now or shouldn't be on the run at all
  - A percentage counts for the part of the run they were aboard: 20% for half of the run comes to 10%. Fixed amounts stay whole
  - The pencil next to a name changes their role, share and times, or gives them their full percentage. Runs you already have don't change
- **Buttons for recent ores and salvage materials.** When you log ore or salvage on a run, the six materials you logged most recently are one click away, also from earlier runs. The cursor then goes straight to the amount. Ore that you sent to a refinery before this version isn't among them, because the app didn't keep its name
- **What your inventory would sell for:** Inventory shows today's value of each item and where it sells best, from the prices players report to UEX. Above the list are the best single place to sell everything and what each item would bring at its own best place. Hand-mined gems are left out, because they are counted in pieces and UEX's prices are per SCU. To turn it off, go to **Settings → Sell prices**
- **See which refining method and station paid off best.** Once you have finished refinery jobs, **What paid off best** on the **Refining** page compares them with your average for the same ore, after costs. Look at methods, stations or both together, for one ore or a shorter period, for example since a game update
- The app suggests the game's refining methods and your own stations when you enter a refinery job, so that the same one isn't spelled in two ways
- **The app offers to start mining and salvage runs.** With game telemetry on, it asks when you switch to mining or salvage mode, and fills in your ship, your location and the time you began. You still enter the ore or salvage yourself, because the game doesn't share that. Mining by hand isn't noticed
- **Choose which runs your org gets.** With org sync on, each run has a **Share with org** switch, and you can also set it when you start a run. It is on unless you turn it off, so nothing changes for the runs you have
  - While it is off, what you log on the run stays in the app and doesn't count towards org goals. Turn it on later and the app sends it after all. What was sent before you turned it off stays on the server
  - Blueprints and ships don't belong to a run, so they are still shared
- **The app doesn't send what your org doesn't collect.** Orgs with version 2.3 of the server can turn off runs and earnings, blueprints or ships. **Settings → Org sync** says what yours turned off. Your own data stays in the app

### Changed
- **Sell cargo by the box.** On a run's **Trading** tab you now enter a sale as boxes, SCU each and the price per box, the same way you enter a purchase. The box size is filled in, and you can change it if you sell in other sizes. **Use** fills in the suggested price for a whole box. Sales you already recorded keep their amounts
- Each cargo on the **Trading** tab lists its sales, and you can delete one that is wrong. The cargo then counts as unsold again
- When the app asks about money that moved during a run, the button to skip it now says **Ignore** instead of **Already recorded** or **Dismiss**. It does the same as before: nothing is recorded, and the app doesn't ask about that amount again
- The **Crew** tab of a run comes right after Overview. It was the last one
- **Est. value** in Inventory is now called **Total cost**, because it comes from what you paid. The list shows an item's total and unit cost in one column
- Sell prices also recognise `RMC` as Recycled Material Composite
- **Org goals count a corrected bag or haul once.** If your org's server has goals (version 2.3), taking back a bag or haul and checking it in again replaces what it added before. For this, the app sends the bag's, haul's or refinery job's number and when you made it along with what it already shared

### Fixed
- **Deleting bought cargo also deletes the sales you entered for it.** They used to stay behind and kept counting as revenue of the run. If that happened to you, the run's **Trading** tab now lists them under **Sales of deleted cargo**, where you can delete them
- **Contract payments are no longer split a second time.** The game already pays each player their own part, so contracts, hauls and missions from the game log stay out of the profit that crew percentages are taken from. Other income, such as sales, is shared as before, after costs. Fixed amounts for crew don't change
  - What you still owe your crew can go down, also for old runs. Shares you marked as paid stay as they are
  - A contract's own crew list shows who was on it, without shares to settle. Contracts no longer count as outstanding on a crew member's page
- A salvage haul that isn't checked in no longer shows a stray 0 next to its SCU
- Undoing a purchase, a crafting job or a run whose items were used later could leave too much in your inventory after another undo
- **The portable app's file gets the new version number in its name** when it updates, on Windows and with the Linux AppImage. The update to this version still keeps the old name, and the app corrects it the first time you close it. Your shortcuts on the desktop, in the Start menu and on the taskbar follow, and a name you chose yourself stays. If something else opens the file, such as Steam or a Stream Deck, [point it to the new name](README.md#the-portable-files-name)

## [2.2.1] — 2026-12-26

### Fixed
- Blueprints get their category when the app has never been able to download the Star Citizen Wiki's list. The categories of all blueprints known at the time of a release now come with the app

## [2.2.0] — 2026-12-23

### Before you update
- **Your profit can change, also for old runs.** Three amounts were missing from your totals: cargo you bought for trading, sales recorded on the Refining page, and refinery fees. If you made up for one of them yourself, in Accounting or as an expense on a run, that money now counts twice. Look for those entries and delete them
- **What you still owe your crew can change too,** if their share is a percentage of the profit. Shares you marked as paid stay as they are
- **From 2.1.1 on Windows or with the Linux AppImage,** click **Update now** in the app. If you come from 2.0, install this version by hand once and read **Before you update** under 2.1.0 below
- **Some new things need version 2.2 of your org's server:** the Org page and leaving your org. Everything else works with a 2.1 server
- The app first saves a copy of your data as `backup-before-update-5.db`, in case you want to [go back](README.md#download)
- **Not fully tested yet:** opening the CSV files in Excel itself, and blueprint categories with names from every game version. If something doesn't work, please [open an issue](https://github.com/ghostncoffee/quantum-ledger/issues)

### Added
- **Profit charts** on Accounting: your profit per day, week, month or year, and which activity and which ship earn the most per hour. Pick all time or a shorter period. The charts use the same totals as the rest of the app
- **Export to CSV,** with **Export…** on Accounting and All Runs: open your runs, or everything that counts in your totals, in Excel or Google Sheets. The app writes the file the way your computer's Excel reads it, so it also opens in columns with Dutch or German settings
- **Suggested sell prices:** when you record a sale, the app shows the best price players reported to [UEX](https://uexcorp.space), where that was and how long ago. **Use** fills in the price and location, and you can still enter your own. It also works without internet, with the last prices it got. To turn it off, go to **Settings → Sell prices**
- **Categories for ships and blueprints:** buttons above **Vehicles** and **Blueprints** show one category at a time, and clicking a column heading sorts by it. Everything you already have gets its category by itself. Salvage, medical, support (refuelling and repair) and racing ships are no longer under Other
- **Crafting fills itself in.** Pick a blueprint, and the materials it needs appear next to what is in your inventory. You can still type materials yourself, for example for items the wiki doesn't know
- **Finishing a crafting job can update your inventory.** The app shows what would change first: materials taken out, and the crafted item added. **Undo** reverses it
- **Org page:** with org sync on, the app shows your org's ships and blueprints, and who has them. If your org hides ship owners, they are hidden here too. An officer must have approved you
- **Leave your org:** **Leave org…** under **Settings → Org sync** has your org's server delete everything it stores about you, then disconnects the app. Your data in the app stays. It needs a token of your own. Otherwise the app tells you to ask an officer, and can still disconnect
- **Delete all local data:** **Settings → Delete all local data** removes everything the app keeps on this computer, after it shows what goes and offers a backup. The Windows uninstaller can do it too: tick **Delete all my data** when it asks. It is off by default, and updates never delete your data
- **The app tells you when its version and your org's server don't match,** under **Settings → Org sync**: which of the two to update, and what doesn't work until then. For this, the app and the server tell each other their version
- Selling refined ore on the **Refining** page has a field for the location

### Changed
- **The lists of ships and blueprints update themselves.** The app downloads them from the [Star Citizen Wiki](https://api.star-citizen.wiki) when it starts, at most once a week, and sooner when you have a ship or blueprint that isn't in them. They are kept on your computer, so they also work without internet
- A ship that is newer than the app gets its type and cargo from the wiki. Amounts that came with the app, or that you typed in, stay
- **Add Vehicle** finds out the type by itself, unless you pick one

### Fixed
- **Cargo you buy for trading counts as an expense,** in the run and in your totals. Before, selling for 100,000 what you bought for 90,000 counted as 100,000 profit. Cargo you haven't sold yet lowers your profit until you sell it
- **Sales recorded on the Refining page count as income,** in your totals and in the run that the ore came from
- **Refinery fees count as an expense,** in your totals and in the run that the ore came from. With ore from several runs in one job, each run pays for its part
- What you marked as paid to crew comes off a run's profit in **P&L by Run** and on the dashboard. The Crew column always showed 0. Your total net profit already counted it
- A run's **My Earnings** lists cargo, refinery fees and other expenses separately. Its Trading tab called the price of a box the price per SCU, and its Refining tab showed no cost for jobs from the Refining page
- Ships written without their "Mk", such as Constellation Andromeda or Zeus CL, are recognised and show their type and cargo
- **An org server of another version can't make the app lose uploads.** What a server didn't accept was thrown away without a word. The app now keeps it and sends it once the app or the server is updated
- If you hide which ships are yours and your org's server goes back to version 2.0, the app no longer sends them under your name. They wait until the server is updated
- A sign-in page or another website at your org's address no longer counts as a server that received your uploads

## [2.1.1] — 2026-12-23

The first full release of 2.1. If you come from 2.0, read **Before you update** under 2.1.0 below: everything there is part of this version.

### Fixed
- **Cargo amounts of ships are right.** A hangar import made up the SCU of most ships: every ship it didn't know got 8. Amounts now come from the game's files, or from what RSI announced for ships that aren't in the game yet. A ship the app doesn't know shows no amount. Ships you already imported are corrected when the app starts, also on your org's server, and amounts you typed in stay. Runs and profits never used these numbers
- The type of imported ships was made up too, so a 400i or Liberator was listed as Other. It is corrected in the same way
- When you add a ship by hand and leave **SCU capacity** empty, its cargo grid is filled in for you
- The Windows installer no longer sometimes closes right away without installing anything. This only happened on a first install, not when updating. The 2.0.0 installer can still do this, so start it again or use this version

## [2.1.0] — 2026-12-23

Never released for download on its own. Everything here is in 2.1.1.

### Before you update
- **Update from 2.0 by hand this one time.** Download 2.1 and install it, or replace your portable file. Your data stays where it is. From 2.1 on, the app can update itself on Windows and with the Linux AppImage
- **If you lost blueprints in an earlier game wipe,** enter that wipe in **Settings → Wipe…**. The app now reads the game's old logs by itself, and would otherwise add those blueprints again
- **If your org hides ship owners or uses the new encrypted address,** its server needs version 2.1 too. Everything else works with a 2.0 server
- The app first saves a copy of your data as `backup-before-update-4.db`, in case you want to [go back](README.md#download)
- **Only lightly tested so far:** linking missions to runs during real play, wiping by game version, and desktop notifications on Windows. If something doesn't work, please [open an issue](https://github.com/ghostncoffee/quantum-ledger/issues)

### Added
- **One-click updates:** **Update now** in the notice about a new version downloads it, installs it and opens the app again. This works for the Windows installer, the Windows portable version and the Linux AppImage. On macOS and with the `.deb`, **Download** gets the right file for your computer. Nothing is downloaded or installed until you click, and the app doesn't restart by itself during an active run
- **Back up and restore:** save all your data to one file under **Settings**, for a new PC or a broken disk. Restoring replaces the data in the app. It shows what is in the backup first, and you can undo it. Your org's auth token and the telemetry passphrase are left out of the file
- **Missions count in runs:** link a mission from the game log to a run, and its payout counts in the run's profit and crew shares. A mission that finishes while exactly one run is going on is linked by itself. Link, move or unlink others on Contracts or on the run's Contracts tab. A payout still counts once in your totals, and stays there if you delete the run
- **Blueprints from old game logs** are added when the app starts and when you set the game log location. Old missions still need **Import older logs**, because they can add income to Accounting
- **Yourself in the crew:** enter your name once under **Settings → Your in-game name**, and you are in your own crew list. You don't need org sync for it. If you already use org sync, this happens by itself. An entry you made yourself is used and keeps its history
- **Wipe by game version:** instead of a date, pick the version that brought the wipe from the ones in your game logs. You can also do this on a new install, to keep old blueprints out
- **Hide who owns which ship,** under **Settings → Org sync:** sends your ships under a random code instead of your handle, and makes the org server hide the owner of everyone's ships. Other members don't have to change or update anything
- **Encrypted org sync without a domain name:** the address your org leader gives you then ends in a code, and the app only talks to the server that belongs to it
- **Get started** on the dashboard shows new users what to do first

### Changed
- **Connecting to your org is easier.** Paste what `/token` in Discord or your officer gives you, and the whole form fills in. The Server ID is no longer needed. If connecting fails, the app says which part is wrong and what to do about it
- Before sending your token to an unencrypted `http://` address on the internet, the app asks whether you want that. It doesn't ask about home networks or a connection you already had
- When a refinery job is ready, the app tells you on every page, until you dismiss the message or complete the job. You get one desktop notification for each job, also for one that finished while the app was closed
- **Partial wipes are clearer:** untick what the wipe didn't take. Settings lists what the last wipe was meant to clear, and undo brings back exactly that. If your org's server cleared only blueprints or only ships, the app suggests clearing only that too
- Settings shows which optional features are on

### Fixed
- Sessions you finish and blueprints you unlock while the org server is unreachable are now sent once it is back, also after an app restart. Before, they never reached it. Those missed in earlier versions aren't sent
- A blueprint you remove no longer comes back when the app reads the game log again. Ones you removed before this version may come back once
- After your org's server is cleared for a wipe, your app no longer sends it in-game ships from before the wipe, even if you chose **Keep them**. Ships from before it that are marked Not set aren't sent either until you mark them as Pledge, and the app tells you so
- After a wipe of only blueprints, importing older logs no longer leaves out payouts from before it. A wipe of everything still does
- After your org clears only blueprints, the app no longer asks again about ships you chose to keep

## [2.0.0] — 2026-12-22

Includes everything planned for 1.2.0, which was only available as a pre-release download.

### Before you update
- **Check amounts you entered as sums or with commas.** `6*57000` was saved as 6, and `1,000` was dropped. The app can't correct these for you
- **Mark ships you bought in game before you import your hangar again.** The import replaces ships marked Pledge or Not set
- **Check entries you added in Accounting.** They now count in your totals. If you added one for something a run already records, it counts twice, so delete one of them
- **Check your income after importing older logs.** Payouts found in them are added to your totals under the day they were paid

### Added
- Before this update changes your database, the app saves a copy next to it as `backup-before-update-2.db`
- Settings → Org sync warns you when your org's server address isn't encrypted
- Each ship on Vehicles shows whether it is a **Pledge** or was bought **In-game**. Ships you already saved start as Not set. The origin is never sent to the org server
- **Wipe** button in Settings: after a game wipe, clears your blueprints, inventory items and in-game ships from before it. Pledged ships, runs and accounting stay, and you can undo it. If your org's server is cleared, the app asks whether to clear yours too
- macOS downloads for Intel and Apple Silicon, each as a disk image and a portable zip
- Game telemetry (optional, off by default): read your balance and location from the running game
  - Location fields on runs, check-ins, purchases and sales start with your current in-game location
  - Runs record your balance at the start and end, and show how much of the change isn't logged
  - You're asked about money that moves during an active run, so you can log it
  - Accounting → Add Entry can start from a recent in-game balance change
- Missions from Star Citizen's Game.log are saved and listed on the Contracts page, live and from older logs
- Mission payouts are added to your income in Accounting when they clearly belong to one mission, from the game log or, with telemetry on, from your balance. Unclear ones, and ones you may have logged by hand, are shown for you to decide. They are never sent to the org server
- Only LIVE is tracked. Blueprints, missions, balance and location from PTU, EPTU and other test versions are left out, even if you renamed your LIVE folder. The app shows when it is skipping a test version
- A **New Run** button in the sidebar, on every page. **All Runs** opens the runs list again
- Runs can be renamed from their page
- An **About** page below Settings, with the version, licence, credits and links
- The app tells you when a new version is out, with a link to the download. It asks GitHub when it starts and once a day, and sends nothing about you. Turn it off in **Settings → New versions**
- Forms say what is missing or isn't a number, and an action that fails shows why. Before, many did nothing

### Changed
- Vehicles says that hangar import takes a HangarXPLOR `.json` file. Importing now keeps ships marked In-game instead of replacing every ship
- The sidebar, app icon and browser tab now all use the Quantum Ledger name and a new logo: an open book with a gold ring
- The window's title bar and menu, date pickers and dropdowns follow the app's dark theme
- Pages share the same cards, stat tiles, messages, labels and date format
- Settings: optional features show their fields only when turned on, and "Clan sync" is now called "Org sync". Saved settings carry over
- Org sync no longer sends where you checked in a mining bag or salvage haul, or where you refined. Settings → Org sync now says what is shared, who can see it and how long it is kept
- Org members no longer appear on the Crew page automatically. Use **Pull from org** to fetch them, add them, or link them to crew you already typed in
- Starting a run opens it straight away
- While the org server is unreachable or refuses the app, it tries again less and less often, up to every 15 minutes. Your own changes are still sent right away
- Game log monitoring reads only the newly added lines instead of the whole file each time
- The desktop app and org server now share one version number

### Fixed
- Runs with recorded sales can be deleted. The app first shows what changes: the run's sales and expenses leave your totals, and your inventory goes back to what it would be without the run
- Crew sizes saved on Vehicles no longer go back to 1 each time the app starts. Sizes already lost can't be restored, so enter or import those ships again
- Sums and numbers with commas work again in number fields
- Entries added in Accounting count in the Accounting and Dashboard totals
- A run refused because of an empty crew row no longer leaves an empty run in All Runs
- A form keeps what you typed when saving fails
- Saving one part of Settings no longer discards unsaved changes in another
- Vehicle changes made while the org server is unreachable are now sent once it is back, including after an app restart
- A delivered haul is uploaded to the org server only once, and inert material is no longer included in mining uploads
- Blueprints not tied to a mission are no longer added again on every app start
- The game log is found again after you rename or move the game folder, without restarting the app
- Blueprints are no longer missed after the game restarts and starts a new log
- A log line that is still being written is no longer read before it is complete

### Security
- The app's local server only answers requests addressed to this computer itself
- The app's window can only open the app's own pages. Links still open in your browser
- Updated Electron and the other packages the app is built with

## [1.1.0] — 2026-06-11

### Added
- Blueprint catalogue: track discovered blueprints, searchable and filterable by source and type, with default/ship-matrix lookups
- Clan/org sync (optional): push session activity, blueprint discoveries, and your hangar to a self-hosted [Quantum Org Server](../quantum-org-server/) in real time
- Settings → Clan sync: configure the org server URL, Server ID, and Auth Token, with a connection test before saving
- Linux desktop builds (AppImage + .deb) added to the rolling release alongside Windows

### Changed
- Rebranded from Star Citizen Ledger to **Quantum Ledger**
- The companion clan/org server was renamed `clan-data-server` → `quantum-org-server` and now ships a Docker image

### Security
- The local API now requires a custom header on all non-health requests, blocking blind cross-site (CSRF-style) requests from a malicious webpage
- Added a Content-Security-Policy header to the local API responses
- The clan/org Auth Token is no longer returned in plaintext by `GET /api/settings` — only whether one is set; saving settings with a blank token keeps the existing one
- Electron: external links are only opened in the system browser if they use `http(s)`; other URL schemes are blocked
