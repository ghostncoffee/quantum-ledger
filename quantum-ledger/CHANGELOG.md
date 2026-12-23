# Changelog

All notable changes to Quantum Ledger will be documented here.

## [2.1.0] — Unreleased

### Added
- Before this update changes your database, the app saves a copy next to it as `backup-before-update-3.db`
- **Get started** on the dashboard shows new users what to do first: log a run, check that the game was found, and connect to an org if they have one
- Org sync can connect encrypted to an org server without a domain name. The address your org leader gives you then ends in a code, and the app only talks to the server that belongs to it. The org server needs version 2.1
- **Settings → Org sync → Hide who owns which ship:** sends your ships under a random code instead of your handle, and makes the org server hide the owner of everyone's ships. Needs version 2.1 of the org server. Other members don't have to change or update anything
- **Settings → Back up and restore**: save all your data to one file, for a new PC or a broken disk, and restore it later. Restoring replaces the data in the app. It shows what is in the backup first, and you can undo it. Your org's auth token and the telemetry passphrase are left out of the file
- Blueprints from the game's old logs are added automatically when the app starts and when you set the game log location. Old missions still need **Import older logs**, because they can add income to Accounting
- Missions from the game log can be linked to a run, so their payouts count in its profit and crew shares. A mission that finishes while exactly one run is going on is linked by itself. Link, move or unlink any other on Contracts or on the run's Contracts tab. A payout still counts once in your totals, and stays there if you delete the run
- **Settings → Your in-game name:** enter it once and you are in your own crew list, marked as you. You no longer have to add yourself, and you don't need org sync for it. If you already had a name saved for org sync, the app does this when it starts. An entry you made yourself is used and keeps its history, and changing your name updates it
- **Wipe** can go by game version: pick the one that brought the wipe from the versions in your game logs, and the date fills itself in. Blueprints in logs from older versions then stay out. You can also do this on a new install, before there is anything to clear
- **Update now** in the notice about a new version downloads it, installs it and opens the app again. This works for the Windows installer, the Windows portable version and the Linux AppImage. On macOS and with the `.deb`, **Download** gets the right file for your computer. Nothing is installed until you click, and the app doesn't restart by itself during an active run. Version 2.0 can't do this yet, so update from it by hand once

### Changed
- **Connecting to your org is easier.** Paste what `/token` in Discord or your officer gives you, and the whole form fills in. The steps are shown there, every field says what goes in it, and the Server ID is no longer needed
- When connecting fails, the app says which part is wrong and what to do about it
- Settings shows which optional features are on
- Before sending your token to an unencrypted `http://` address on the internet, Org sync asks whether you want that. Home networks and connections you already had aren't asked about
- When a refinery job is ready, the app tells you on every page, not only on Refining. The message stays until you dismiss it or complete the job. You get one desktop notification for each job, also for one that finished while the app was closed
- **Wipe** is clearer about partial wipes: untick what the wipe didn't take. Settings lists only what the last wipe was meant to clear, and undo brings back exactly that
- If your org's server was cleared of only blueprints or only ships, the question to clear yours too has only that ticked

### Fixed
- Sessions you finish and blueprints you unlock while the org server is unreachable are now sent once it is back, including after an app restart. Before, they never reached it. Those missed in earlier versions aren't sent
- A blueprint you remove no longer comes back when the app reads the game log again. Ones you removed before this version may come back once
- The installed Windows app identifies itself to Windows, which desktop notifications need
- After your org's server is cleared for a wipe, an app that wasn't wiped no longer sends old in-game ships back, also not after **Keep them**. Ships marked Not set from before the wipe aren't sent either until you mark them as Pledge, and the app tells you so
- After a wipe of only blueprints, importing older logs no longer leaves out payouts from before it. A wipe of everything still does
- After your org clears only blueprints, the app no longer asks again about ships you already chose to keep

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

## [1.0.1] — 2026-06-04

### Added
- Salvage refining pipeline: queue salvage hauls into refinery sessions alongside mining ore
- Inventory fixes and refinements across mining, refining, and crafting

## [1.0.0] — 2026-05-30

### Added
- Standalone Refining page with session queuing, timers, and inline editing
- Mining bag system, standalone crafting page, committed ore inventory, and run editing
- Linux and macOS build support (AppImage, .deb, dmg)

### Changed
- Rebranded to **Star Citizen Ledger**
- Refining view groups ore by material × quality with collapsible sections

### Security
- Hardened server error handling, disabled source maps, added a shared `routeError` helper

## [0.1.0] — 2026-05-22

### Added
- Mining pipeline: raw ore → refinery job → refined output → sale with full cost tracking
- Trading runs: buy/sell entries with commodity, quantity, margin, and status tracking
- Crafting jobs: output item, material inputs, cost basis, estimated value
- Contracts: combat, hauling, escort, refueling missions with payout and bonus tracking
- Multi-crew: per-run crew list with fixed-fee or percentage payout allocation and settlement tracking
- Vehicle/ship tracking per run
- Run timing: start/end timestamps with profit-per-hour calculation
- Expenses: itemised investments and costs (fuel, repairs, equipment, etc.) tied to runs or standalone
- Inventory: stock levels with average cost basis and in/out transaction history
- Full accounting ledger: income, expenses, crew payouts, net profit per game
- Dashboard: profit summaries, recent runs, run-type breakdown
- Multi-game support with separate currencies (Star Citizen/UEC, EVE Online/ISK, Elite Dangerous/Credits)
- Settings page: manage games and currency labels
- 100% offline — all data stored in a local SQLite file at `%APPDATA%\Quantum Ledger\data\`
- Windows installer (NSIS) and portable executable via electron-builder
