# Quantum Ledger

> A free, local-first desktop app for tracking your Star Citizen economy — hauling contracts, mining runs, trading, refining, salvage, blueprints, crew payouts and more. Your data is stored on your machine and no account is required, with optional sync to a self-hosted org server. It works offline, apart from looking up ship and blueprint details, getting sell prices and checking for new versions.

See [CHANGELOG.md](CHANGELOG.md) for release notes.

---

## Features

| Module | What it tracks |
|---|---|
| **Runs** | Session containers — group all activity under a single run with start/end timing and P&L. Start one from any page with **New Run** |
| **Hauling** | Multi-leg contracts with per-leg SCU × qty, pickup → drop-off, individual leg completion |
| **Mining** | Ore bags, per-ore quality lines, check-in at stations. Buttons fill in the ores you logged most recently |
| **Refining** | Session queuing with timers and an alert on every page when a job is ready, actual vs expected yield, auto-adds output to inventory, [which method and station paid off best](#refinery-comparison) |
| **Salvaging** | Haul tracking, commit hauls to stations. Buttons fill in the materials you logged most recently |
| **Trading** | Buy and sell by boxes × SCU, cost tracking, auto-adds to inventory until sold. Fills itself in from the [game log](#game-log) while you trade |
| **Sell prices** | Suggests a price and the best places to sell when you record a sale — see [below](#sell-prices) |
| **Crafting** | Pick a blueprint and its materials are filled in, next to what you have. Finishing a job can update your inventory — see [below](#crafting) |
| **Contracts** | Client contracts with the payout you received, plus missions read from the game log |
| **Blueprints** | Blueprints you've discovered plus the ones everyone starts with, searchable by name and sorted into categories such as armour, weapons and ship components |
| **Inventory** | Unified view of everything you own — auto-populated from all modules, with what it would sell for today and the best place to sell it all |
| **Locations** | What you have stored, waiting or due at each place |
| **Accounting** | Full ledger, run P&L reports, expense tracking, [profit charts and CSV export](#profit-charts-and-csv-export) |
| **Crew** | Members, roles, payout percentages, earnings history. Percentages leave out contract payments, because the game already splits those. Crew can join or leave during a run, and their percentage then counts for the time they were aboard, unless you give them the full share. Enter your in-game name in **Settings** and you are added yourself |
| **Vehicles** | Your ships with type, crew size, SCU capacity and whether each is a pledge or was bought in game. Added by hand or imported from a HangarXPLOR `.json` file — see [below](#importing-your-hangar) |
| **Game Log** | Reads blueprints, missions and cargo trades from Star Citizen's Game.log while you play, or from older logs you choose — see [below](#game-log) |
| **Game Telemetry** | Optionally read your balance, location and ship from the running game — see [below](#game-telemetry-optional) |
| **Org Sync** | Optionally share session activity, blueprints, and your hangar with a self-hosted [Quantum Org Server](../quantum-org-server/) |
| **Org** | With org sync on: your org's ships and blueprints by category, and who has them |

---

## Download

Head to [**Releases**](https://github.com/ghostncoffee/Quantum-Ledger/releases) and grab the latest for your platform:

| File | Platform | Notes |
|---|---|---|
| `*-Setup-x64.exe` | Windows 10/11 | Installer — adds Start Menu + Desktop shortcut |
| `*-Portable-x64.exe` | Windows 10/11 | Portable — run from anywhere |
| `*-amd64.deb` | Ubuntu / Debian | `sudo dpkg -i *.deb` |
| `*-Portable-x86_64.AppImage` | Linux x64 | Portable — `chmod +x` then run |
| `*-arm64.dmg` | macOS Apple Silicon | Drag to Applications |
| `*-Portable-arm64.zip` | macOS Apple Silicon | Portable — unzip and run |
| `*-x64.dmg` | macOS Intel | Drag to Applications |
| `*-Portable-x64.zip` | macOS Intel | Portable — unzip and run |

The portable versions need no installation, but they keep your data in the same place as the installed ones, listed below.

On Ubuntu 24.04 and newer, the `.deb` is the easier choice. To use the portable version there, run `sudo apt install libfuse2t64` once and start the app with `--no-sandbox`, because Ubuntu blocks the sandbox that portable apps like this one use.

> Your data is stored locally. Nothing is uploaded unless you turn on [org sync](#org-sync-optional):
> - **Windows**: `%APPDATA%\Quantum Ledger\data\`
> - **Linux**: `~/.config/Quantum Ledger/data/`
> - **macOS**: `~/Library/Application Support/Quantum Ledger/data/`
>
> Before an update that changes the database, the app saves a copy there, such as `backup-before-update-6.db`. To go back, close the app, move `game-ledger.db` away, rename the copy to `game-ledger.db`, and install the version you had. What you entered since the update isn't in the copy.

### Back up and restore

**Settings → Back up and restore → Back up** saves all your data to one file. Keep it on another disk or in cloud storage, so that you still have it if this disk breaks.

To move to a new PC, install the app there, click **Restore…** and pick the file. The app shows what is in it before anything changes.

- **Restoring replaces everything in the app.** It doesn't add to what is there. Your data from before is saved first as `backup-before-restore-….db` in the folder above, and **Undo last restore…** brings it back. Those copies stay until you undo the restore or delete them.
- **Your org's auth token and the telemetry passphrase aren't in the file.** On a new PC, org sync and telemetry stay off until you enter them again. On a PC where they are already set up, those settings stay as they are.
- **The file isn't encrypted.** Anyone who has it can read your runs, crew names and accounting.
- A backup from an older version works in a newer one, but one from a newer version may need you to update first.

### Delete all local data

**Settings → Delete all local data** removes everything the app keeps on this computer: your data, the copies it made by itself, settings, tokens, and downloaded lists and updates. It first shows what goes and offers a backup. Then the app closes, deletes it, and either opens again empty or stays closed.

| You use | To remove the app with its data |
|---|---|
| Windows installer | Uninstall it as usual, and tick **Delete all my data** when it asks. The tick is off by default. An update or a silent uninstall never deletes your data |
| Windows portable, Linux, macOS | Delete the data in Settings first and choose **Close the app**. Then delete the app, or remove the `.deb` package |

- **This can't be undone** without a backup.
- **What stays:** Star Citizen's own files, backups you saved in another folder, and what was already sent to your org's server. [Leave your org](#leave-your-org) first to have that deleted too.
- A backup you saved in the app's own folder is deleted with it. On Windows that folder is `%APPDATA%\Quantum Ledger`.
- The installed and portable versions share their data, so deleting it in one deletes it for both.
- If you open the app again, it finds the blueprints in your game's logs again.

### New versions

When a new version is out, the app shows a notice. Nothing is downloaded or installed until you click **Update now**. Your data stays where it is.

| You use | What happens |
|---|---|
| Windows installer | **Update now** downloads the new version, installs it and opens the app again. If you installed it for all users, Windows asks for permission first |
| Windows portable, Linux AppImage | **Update now** replaces the file you open and puts the new version number in its name. See [the file's name](#the-portable-files-name) |
| Linux `.deb`, macOS | **Download** gets the right file for your computer. Close the app and install it as before. The app can't do this part itself: a `.deb` needs an administrator, and macOS only allows it for signed apps |

After the download the app counts down 10 seconds before it restarts, and you can choose **Not now**. It doesn't restart by itself while a run is active or you are filling something in. An update you put off is installed when you close the app.

The app only installs files from [this project's releases](https://github.com/ghostncoffee/quantum-ledger/releases), over an encrypted connection, and only if the file's SHA-256 matches the one GitHub lists for it. That protects against a damaged or swapped download. The files aren't signed, so it doesn't protect you if someone takes over the project's GitHub account and publishes a release there.

Version 2.0 only links to the download, so update from it by hand once.

#### The portable file's name

- **A name you chose yourself stays.** Only a file that still has the name it was downloaded with, such as `Quantum.Ledger-2.3.0-Portable-x64.exe`, gets the new version number.
- **Your shortcuts follow:** on Windows those on your desktop, in your Start menu (also in its Startup folder) and on the taskbar, and on Linux your own menu, desktop and autostart entries.
- **Anything else that opens the file must be pointed to the new name,** for example Steam, a Stream Deck or Task Scheduler. To avoid that, give the file a name of your own, such as `Quantum Ledger.exe`.
- If an update to 2.3 or earlier left the old number in the name, the app corrects it the next time you close it.

To find out, the app asks GitHub for the newest release when it starts and once a day while it is open. It sends nothing about you or your data, also when it downloads an update. As with any website, GitHub sees your IP address. Without internet the app works as usual and tries again later. To turn the check off, untick **Settings → New versions → Tell me when a new version is out**.

### Unsigned builds

On macOS, try to open the app once, then go to **System Settings → Privacy & Security** and click **Open Anyway**. On Windows, click **More info → Run anyway**.

Windows Defender and other tools may flag unsigned Electron apps as "unknown publisher" — this is expected for indie apps without a code-signing certificate and is not a virus. If you'd like to verify a download yourself, upload it to [VirusTotal](https://www.virustotal.com/) before running.

---

## Building from source

### Prerequisites

- [Node.js](https://nodejs.org/) 22 (the version releases are built with)

### Install

```bash
npm install
cd client && npm install && cd ..
cd server && npm install && cd ..
```

### Run in development

```bash
# Terminal 1 — API server (Express on :3001)
npm run dev:server

# Terminal 2 — Vite dev client (on :5173)
npm run dev:client

# Terminal 3 — Electron shell (connects to Vite automatically)
cd electron && npm install && npm start
```

### Build the installer

```bash
npm run package
```

Output lands in `release/`. The pipeline:
1. Generates `electron/build-assets/icon.png` from the SVG logo
2. Compiles the TypeScript server (`server/dist/`)
3. Builds the React client with Vite (`client/dist/`)
4. Copies everything into the Electron shell
5. Runs `electron-builder` → produces the files listed under [Download](#download) for the system you build on

---

## Game log

The app watches Star Citizen's `Game.log` and saves the blueprints you receive, the missions you accept and the cargo you buy and sell. Missions are listed on the **Contracts** page.

- It checks the usual install folder. If yours is elsewhere, set it in **Settings → Game log**.
- Only LIVE is tracked. The app reads which version is running from the log itself, not from the folder name, so you can rename your LIVE folder to try PTU, EPTU or another test version. While you do, the app says that nothing is being saved.
- A log that doesn't say which version wrote it is skipped too, and the app tells you.
- The game keeps its old logs in a `logbackups` folder. The app finds them when it starts and when you change the location in Settings, and adds the blueprints in them. Each log is read once.
  - Only blueprints are added this way. Old missions and trades can also change your totals, so those are left for you to import.
  - If you lost blueprints in a game wipe, enter it in **Settings → Wipe…** to clear the ones from before it.
- To read old missions and trades too, or logs you keep elsewhere, use **Import older logs** on Contracts or **Import Game.log** on Blueprints and choose a folder. Reading the same log twice adds nothing.
- A blueprint you remove stays removed when the app reads logs by itself. Importing a log yourself brings it back.
- A mission's payout is added to your income in **Accounting** when it clearly belongs to that mission.
  - A mission that finishes while one run is going on is linked to that run, and its payout counts in the run's profit. If several runs were going on, or none, you choose: use **Link to run** on Contracts, or the run's **Contracts** tab.
  - A linked payout still counts once in your totals. If you delete the run, the mission and its payout stay.
  - Missions that finished before you updated to 2.1 aren't linked until you link them.
  - The payout comes from the log's "Awarded … aUEC" line. Current versions of the game often don't write that line. With [Game Telemetry](#game-telemetry-optional) on, the app then uses a balance rise within seconds of the mission's end, and marks it "from your balance".
  - A payout that could belong to several missions, or to none, is listed above the missions for you to add or leave out.
  - If you may have logged the same money by hand, the payout is shown but not added. That is the case for the same amount within about a day, or a contract or haul in a run that was going on at the time.
  - Payouts from test versions or from before your last full wipe are left out, and payouts from the log or your balance are never sent to the org server.
- Cargo you buy or sell at a commodity terminal is added to your trading run, with the commodity, SCU, price and place. It takes a few seconds, because the terminal can still refuse the trade.
  - This happens by itself when one run is going on and it is a trading run. Otherwise you choose: use **Add to this run** on the run's **Trading** tab, or **Add to run** on the **Trading** page. Until then the trade doesn't count in your totals.
  - A sale is taken from the cargo of that commodity on the run, oldest first.
  - If you may have entered the same trade by hand, it is listed but not added. That is the case for the same amount, or the same commodity bought or sold on that run.
  - The place comes from [Game Telemetry](#game-telemetry-optional) if you have it on. Otherwise it is where you last opened your inventory, or empty if you travelled since.
  - The log only says when a terminal refused a trade, never that it went through. If a trade is listed that didn't happen, use **Take off this run**.
  - Loose items are logged without their SCU, so the app asks you for it.
  - Trades from test versions or from before your last full wipe are left out.
- The game doesn't always log how a mission ended, for example after a crash. Such a mission stays active until you remove it.

---

## Profit charts and CSV export

**Accounting** shows your profit over time, and which activity and ship earn the most per hour. Pick a period above the charts.

- All time adds up to the net profit at the top of the page. A crew payout counts on the day its run ended, and cargo you bought on the day its run started.
- Profit per hour is all profit of the finished runs divided by all their hours. A run without an end time, or without a ship in the ship chart, is left out.
- What you paid for cargo counts as an expense of the run right away, so a run with unsold cargo shows a lower profit until you sell it.
- Sales and fees on the Refining page count in the run that the ore came from. If one refinery job has ore from several runs, each pays for its part.

**Export…** on Accounting or All Runs saves a CSV file with your runs, or with everything that counts in your totals. In the accounting file costs are negative, so the amounts add up to your net profit.

- **Excel:** open the file. The app picks the signs your computer uses, such as semicolons and a decimal comma with Dutch settings. For another computer, change **Number format** first.
- **Google Sheets:** use **File → Import**. If amounts look wrong, choose the number format of the sheet's own country (**File → Settings → Locale**).
- Text that starts with `=`, `+`, `-` or `@` gets a `'` in front, so that it can't run as a formula.

---

## Refinery comparison

**What paid off best** on the **Refining** page compares refining methods and stations, from your own finished jobs. Jobs from a run's Refining tab count too.

- **Against average** is what the refined material is worth after refining costs, next to your average for the same ore. A method you only use for valuable ore doesn't win because of that. An ore you always refine the same way can't be compared, so it is left out of this column.
- Every ore has one price: what you got for it on average when you sold it with **Sell** on its refinery job, or else the best price on [UEX](#sell-prices). So one good sale doesn't make a station look better.
- A job without a refining cost only counts for the yield and time, because it would look better than it was. Enter the cost and the amount you really got to include it.
- A few jobs can give a wrong picture. **Refined** shows how much each result is based on.
- Stations are compared by the name you gave them, so `ARC-L1` and `ARC-L1 Wide Forest` are listed apart. Pick one from the suggestions to keep them together.

---

## Ship and blueprint lists

Types, cargo and categories come from lists of the [Star Citizen Wiki](https://api.star-citizen.wiki). The app downloads them when it starts, at most once a week. If you have a ship or blueprint that isn't in them, it looks again, at most once a day. It sends nothing about you or your data. As with any website, the wiki sees your IP address.

The lists are kept in the app's data folder and stay in use when the wiki can't be reached. The cargo and type of ships that the app already knows were checked by hand, so the wiki doesn't change them. The wiki has no blueprints for scopes and some other weapon attachments, so the app recognises those by their name. Any other blueprint that the wiki doesn't have is listed under **Other**.

---

## Crafting

Pick a blueprint on the **Crafting** page, or type its name on a run's **Crafting** tab. The materials it needs appear next to what is in your inventory, and are added to the job when you create it. They come from the Star Citizen Wiki. You can remove materials and add your own, also for items the wiki doesn't know.

**Finish…** shows what would change in your inventory: the materials that are taken out, and the crafted item that is added. Untick what you don't want. If you have less than a job needs, only what is there is taken out. **Undo** puts the job back in progress and your inventory back as it was. Deleting a finished job leaves your inventory alone.

- Give items in your inventory the same name as in the game. Refined material and ore are different things, so `Iron (ore)` doesn't count as `Iron`.
- Refined materials are counted in SCU and hand-mined gems such as Hadanite in pieces, so enter those amounts in your inventory.
- The cost of materials shows on the job, but isn't an expense in **Accounting**. What you paid for them already counted when you bought them.

---

## Importing your hangar

**Vehicles → Import HangarXPLOR .json** loads your pledged ships from the [HangarXPLOR](https://github.com/dolkensp/HangarXPLOR) browser extension.

1. Install HangarXPLOR and open [your hangar page](https://robertsspaceindustries.com/account/pledges) on the Star Citizen website.
2. Choose **Download JSON**. The CSV download can't be imported. If you select items first, only those are exported.
3. In Quantum Ledger, open **Vehicles**, choose **Import HangarXPLOR .json** and pick the file.

**Pledge or in-game:** each ship has an origin, which you can change in the list.

- **Pledge** means the ship is on your RSI account, including gifts and rewards. Imported ships are marked this way, because HangarXPLOR lists only pledges.
- **In-game** means you bought or earned it while playing. HangarXPLOR can't see these ships, so add them with **Add Vehicle**.
- **Not set** means the app doesn't know. Ships saved before version 2.0 start this way.

Importing again replaces the ships marked Pledge or Not set, and keeps those marked In-game. Before your first import in 2.0, mark any ship you bought in game. An import is refused if it would replace a ship you used on a run.

The origin stays on your computer. Org sync doesn't send it, and what you paid for a pledge isn't saved at all.

---

## After a game wipe

**Settings → Wipe…** clears what you lost: blueprints, inventory items and in-game ships. Pick when the wipe was, and anything you got after it stays. If the wipe took only some of these, untick the rest.

Instead of a date, you can pick the game version that brought the wipe. The list comes from the logs the game keeps, and only has versions you played on LIVE. The date then becomes the first time you started that version, so everything from older versions counts as wiped. If the game no longer has your first log of that version, check the date. On a new install, you can do this before there is anything to clear, to keep old blueprints out.

- Pledged ships, runs, missions, crew, accounting and totals stay. Ships marked Not set stay too, so mark the ones you bought in game first.
- Runs still show the ship you flew. Raw ore checked in at a station before the wipe disappears from Inventory, Refining and Locations, but stays on its run. Refinery jobs stay.
- Reading older game logs doesn't bring the blueprints back. After a wipe that didn't take blueprints, they are still added.
- Ships and items saved before version 2.0 have no date, so they count as older than the wipe.
- **Undo last wipe** brings back what that wipe cleared. If you wiped more than once, you can undo them one by one, the latest first.

If your org's officers clear the org server after a wipe, the app asks whether to clear yours too, with the same parts ticked. Whatever you answer, the org doesn't get your old data back: its server leaves out blueprints from before its wipe, and the app doesn't send in-game ships from before it. Ships marked Not set from before the wipe aren't sent either, until you mark them as Pledge. If you got something after the wipe and it still isn't shared, ask an officer whether they entered the right date.

Clearing only your own app removes the ships from your org's server too. Your blueprints stay there until an officer clears the server.

---

## Org sync (optional)

The app can optionally sync activity to a self-hosted **Quantum Org Server** run by your org leader. When configured:

- Each checked-in mining bag or salvage haul, delivered haul, completed contract and finished refining job is uploaded immediately in the background.
- Mining, salvage and refining uploads leave out where you checked in or refined. Hauls include the pickup, drop-off and notes you typed.
- Your blueprint catalogue and vehicle hangar are pushed on every change.
- **Share with org** on a run's page decides whether the org gets what you log on that run. It is on for every run unless you turn it off there or when you start the run. While it is off, the app keeps back what would have been sent, and sends it if you turn it on later. What was sent before stays on the server. Blueprints and ships don't belong to a run, so they are still shared.
- If a refinery job has ore from several runs, only the part from shared runs is sent.
- Your org can choose not to collect runs and earnings, blueprints or ships. The app asks the server and doesn't send those. **Settings → Org sync** says which. Your own data stays in the app. This needs version 2.3 of the org server.
- Anyone with access to the org's server can see what you share, and members see your ships and blueprints on the **Org** page of their app. If your org uses the Discord bot, your handle, totals, rankings, blueprints and ships can also appear in Discord.
- The server keeps sessions for 90 days unless your org changes that, and its activity feed for 30 days. All-time totals, blueprints and ships stay until you [leave the org](#leave-your-org) or an officer deletes your data. Turning org sync off stops new uploads but doesn't remove what was already sent.
- **Hide who owns which ship** sends your ships under a random code instead of your handle, and without their nicknames. While you or anyone else in the org has it on, the server hides the owner of every ship, and only shows how many of each the org has. Whoever runs the server could still work out who sent what. The ships sent under the code are removed when you turn it or org sync off, or a month after the app last reached the server. It needs version 2.1 of the org server.
- The **Org** page shows the ships and blueprints of all approved members, and who has them unless the org hides ship owners. The app asks the server only when you open the page or click **Refresh**. Opening it again within 5 minutes shows the same answer. Nothing of it is saved on your computer. It needs version 2.2 of the org server, and an officer must have approved you.
- The app and the server don't have to be the same version. If one is older, **Settings → Org sync** says which to update and what doesn't work until then. Anything the server doesn't accept because of that stays in the app and is sent after the update. For this they tell each other their version. The server shows officers which version you have, but doesn't save it.
- Your crew list is never uploaded. **Crew → Pull from org** fetches the org's approved members when you ask, and any matching with names you typed happens on your computer.
- If the server is unreachable, the app continues working offline and the local record is always authoritative. Sessions, blueprints and ship changes it missed are kept and sent once it is back, also after an app restart. The app tries again after a minute and then less often, up to every 15 minutes. If you switch to another org's server, sessions the old one missed aren't sent to the new one.

To connect:

1. Get your details from your org. If it has the Discord bot, type `/link` with your in-game name there, wait until an officer approves it, then type `/token`. Otherwise, ask an officer to send you them.
2. In the app, open **Settings → Org sync** and tick **Share with my org**.
3. Paste everything you got into any of the fields. That fills in all of them:
   - **Server URL:** the address of your org's server. If it has a `#` and a long code at the end, that is how the app recognizes the server, so copy all of it
   - **Auth token:** a long code that works like a password. Don't share it
   - **Your handle:** your name in Star Citizen
4. Choose **Connect**. If something is wrong, the app says what to check.

The auth token is saved in the app's local database and sent only to that server. The app's own window never receives it.

An `https://` address is encrypted. Before the app sends your token to an `http://` address on the internet, it asks whether you want that, because others could read it on the way. A connection you already had keeps working.

See [`quantum-org-server/README.md`](../quantum-org-server/README.md) for how org leaders can self-host the server.

### Leave your org

**Leave org…** under **Settings → Org sync** has your org's server delete everything it stores about you: sessions, activity, totals, ships, blueprints, operation sign-ups, your Discord link and your token. Ships sent under a random code go too. Then the app turns org sync off and forgets the server's address and your token. Everything in the app itself stays.

- It needs version 2.2 of the org server and a token of your own, such as the one from `/token`. With the token a whole org shares, the server can't tell who is asking, so ask an officer to delete your data instead.
- If the server is off, too old or doesn't confirm it, the app says so and stays connected, so you can try again. You can also only disconnect. Your data then stays on the server until an officer deletes it.
- Messages already posted in Discord and the org's own backups aren't deleted.
- To join again, connect the same way as before. An officer has to let you in, and your old token no longer works. The app then sends your blueprints and ships again, but not old sessions.

---

## Game telemetry (optional)

The app can read your aUEC balance, current location and ship from Star Citizen's local Telemetry API while you play, and whether you are mining or salvaging. It is off by default.

To turn it on:

1. In the game, open **Options → Comms, FOIP, VR & Head Tracking**, set **Game Telemetry** to Yes and copy the **Game Telemetry Passphrase**.
2. In Quantum Ledger, open **Settings → Game telemetry**, paste the passphrase, tick the box and save.

What it does:

- Fills in your current location on runs, check-ins, purchases and sales. Anything you type yourself is kept.
- Records your balance when a run starts and ends, and compares the change with what the run has logged.
- Asks if you want to start a run when your seat has been in mining or salvage mode for a few seconds. The run gets your ship, your location and the time you began. **Change first…** opens the form to change them or add crew. After **Ignore**, it asks again once you've taken a break of half an hour. It doesn't ask during a run of that type, or a mixed one.
- Asks about money that moves during an active run, so you can log it as an expense. **Ignore** records nothing: the message goes away, and the change is no longer listed under **Add Entry**.
- Lists recent balance changes in **Accounting → Add Entry**, in or outside a run. Picking one fills in the type, amount, place and date.
- Fills in the payout of a mission from the [game log](#game-log) when your balance rises right after it ends.

What it doesn't do:

- The API gives only the total balance, so the app can't tell what you bought. Changes made while the app or the connection is off show up in the run's balance check, but not as a prompt.
- It doesn't use anything from a test version such as PTU. It learns which version is running from the [game log](#game-log), so this needs the app to find your Game.log.
- The API doesn't say which ore or salvage you collect, or how much. You enter that yourself.
- A ship that isn't under **Vehicles** isn't added, so the run starts without one. Mining by hand isn't noticed, because it has no seat.
- It never sends actions to the game.

**Your data:** the app connects only to the game on this computer. Run balances, balance changes and locations are saved in the local database and are never uploaded. Org sync never sends check-in or refinery locations, whether the game filled them in or you typed them. It does send the pickup and drop-off places you type on hauls. The passphrase is saved in the same database, unencrypted. Balances and changes are deleted with their run. For changes outside a run, only the newest 50 are kept. For questions or privacy concerns, [open an issue](https://github.com/ghostncoffee/Quantum-Ledger/issues).

**Compatibility:** built for the Star Citizen SDK release 5.0.4. The API can change between game releases, and manual entry works without it.

This project is unofficial and independent. It is neither endorsed nor supported by Roberts Space Industries or Cloud Imperium Games. The telemetry schema is adapted from the Star Citizen SDK and covered by its [own licence](third_party/starcitizen-sdk/), which allows only free, non-commercial Star Citizen projects.

---

## Sell prices

When you record a sale, or a purchase you want to sell on, the app shows where players got the best price for it, how long ago that was reported, and up to four other places. **Use** fills in the price and location. Nothing is filled in by itself, and you can always enter your own.

**Inventory** shows what each item would sell for today and where, next to what it cost you. Above the list are two totals: selling everything at the best single place, and selling each item at its own best place. **Show more** lists up to four other single places.

- Quantities count as SCU. Hand-mined gems such as Hadanite are counted in pieces, which UEX has no price for, so they aren't in the totals. Neither are items UEX doesn't know, such as weapons and armour, or raw ore that is still at a station.
- The prices come from [UEX](https://uexcorp.space), where players report them. They can be outdated or wrong. A price that is a week old or more is marked, and one that nobody has reported for 30 days comes after the newer ones. The app doesn't know how much a place still wants to buy.
- The app suggests nothing for things UEX has no price for. Refined and unrefined ore have separate prices, so write `Gold (Ore)` for the unrefined one.
- The app downloads the whole price list when you fill in a sale, open **Inventory**, or compare refinery jobs with ore you haven't sold yet. It does so at most once every 3 hours, and keeps the list on your computer. Without internet it uses the saved list.
- It needs no account and sends nothing about you or what you have. As with any website, UEX sees your IP address. To turn it off, untick **Settings → Sell prices → Show sell prices from UEX**.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, TailwindCSS, TanStack Query |
| Backend | Express, libSQL / SQLite via `@libsql/client` |
| Desktop | Electron 42 |
| Packaging | electron-builder (NSIS and portable for Windows, AppImage and .deb for Linux, DMG for macOS) |

---

## Contributing

Issues and PRs welcome. The app is made of:

```
client/   React + Vite frontend
server/   Express + SQLite backend
electron/ Electron shell + build config
scripts/  Build helpers (icon generation, prepare-electron)
```

---

## Credits

Ship and blueprint data comes from the [Star Citizen Wiki](https://api.star-citizen.wiki) (api.star-citizen.wiki). Sell prices are reported by players and come from [UEX](https://uexcorp.space).

---

## License

MIT — free to use, modify, and distribute. The exception is the telemetry schema, which is covered by the [Star Citizen Developer Terms and Licence](third_party/starcitizen-sdk/).

---

*Not affiliated with Cloud Imperium Games or the Star Citizen project.*
