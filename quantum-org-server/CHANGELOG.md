# Changelog

All notable changes to Quantum Org Server will be documented here.

## [Unreleased]

### Added
- **Org goals:** officers ask for an amount of something, such as 500 SCU of refined Quantainium, and everyone sees how far the org is and who helped. Set them on the new **Goals** tab in the dashboard, or with `/goal create` in Discord. The bot posts the goal and keeps that message up to date
  - A goal counts what members log as mined, refined or salvaged and sync, from the moment it is set. It never uses game telemetry, and it doesn't check whether anyone handed the material in
  - It works with every version of the app from 2.0 on. If someone on an app before 2.3 takes back a bag or haul and checks it in again, it counts twice
  - `/panel` has a **Goals** button. Panels you posted before don't, so post a new one
- **Choose what the org collects:** under **Settings** in the dashboard, turn runs and earnings, blueprints or ships on or off for the whole org. Everything is on until you change it
  - **Turning one off deletes what the server has of it, for all members and for good,** also from the copies it saved before updates. The dashboard asks you to confirm. Members keep their own data in their app
  - Version 2.3 of the app doesn't send what is off. Older apps still do, and the server doesn't store it
  - If you turn blueprints or ships back on, apps send them again. Runs start from zero

## [2.2.1] — 2026-12-26

### Fixed
- **Blueprints get their category when the server can't download the Star Citizen Wiki's list.** The dashboard, the Discord bot and the Org page in the app then showed nearly everything under Other. The categories of all blueprints known at the time of a release now come with the server, and the wiki only has to add newer ones

## [2.2.0] — 2026-12-23

### Before you update
- **Members can stay on version 2.0 or 2.1 of the app.** What they share still arrives. Ask those on 2.0 to update: that version loses sessions and blueprints it logs while the server is off, and can send ships marked Not set back after a game wipe
- **Don't go back to a 2.0 server while members hide which ships are theirs.** Version 2.1 of the app then sends those ships under their name. Version 2.2 waits instead
- **The server now contacts the [Star Citizen Wiki](https://api.star-citizen.wiki)** to download lists of ships and blueprints. It sends nothing about your org. If the server has no internet access, everything else works, but nearly all blueprints are listed under Other
- The database doesn't change, so coming from 2.1 the server saves no new copy. If you come from 2.0, read **Before you update** under 2.1.0 below too
- **Not fully tested yet:** the new Discord buttons and `/panel` have only been checked against a stand-in for Discord. If something doesn't work, please [open an issue](https://github.com/ghostncoffee/quantum-ledger/issues)

### Added
- **Categories for ships and blueprints in the dashboard:** buttons show one category at a time, and clicking a column heading sorts by it. This also works for what members uploaded before, and for members on older apps. Salvage, medical, support (refuelling and repair) and racing ships are no longer under Other
- **Buttons in Discord:** `/fleet` and `/blueprint` have a button for each category, and **Previous** and **Next** instead of ending in "…and 40 more". `/leaderboard` has buttons for the board and the period. If you press a button on someone else's message, you get your own copy that only you see
- **`/panel`** in Discord, for officers: posts a message with buttons for the fleet, blueprints, leaderboard and operations in the channel you use it in. Only the person who presses a button sees the answer. The bot needs no new permissions
- **Members see the org's ships and blueprints in their app,** on its new Org page. It shows what the dashboard already shows them, only works for approved members, and leaves out ship owners while the fleet is anonymous. Apps ask only when a member opens the page or refreshes it, and get an empty answer if nothing changed. Members need version 2.2 of the app
- **Members can leave by themselves:** version 2.2 of the app has **Leave org…** under **Settings → Org sync**. It deletes everything the server stores about them, like **Delete data** in the dashboard, and the ships they sent under a code. It needs a personal token, because the shared one doesn't show who is asking. Those members still have to ask an officer
- **See who has an old app:** officers see each member's app version under **Members** in the dashboard, and who should update. The server doesn't save it, so after a restart it fills in again as members use their app. Apps before 2.2 show as "2.1 or older" once they upload something

### Changed
- `/blueprint` without a name lists at most five members for each blueprint. `/blueprint <name>` shows everyone who has it
- Types and cargo of ships that are newer than the server, and all blueprint categories, come from the wiki's lists. The server downloads those at most once a week, and sooner when a member has a ship or blueprint that isn't in them

### Fixed
- Ships written without their "Mk", such as Constellation Andromeda or Zeus CL, are recognised and show their type and cargo

## [2.1.1] — 2026-12-23

The first full release of 2.1. If you come from 2.0, read **Before you update** under 2.1.0 below: everything there is part of this version. If you already run the 2.1.0 Docker image, update to this one.

### Fixed
- **Cargo amounts in `/fleet`, `/ship` and the dashboard are right.** Apps before 2.1.1 made up the SCU and type of most imported ships: every ship they didn't know got 8 SCU. The server now corrects the ships it already has when it starts, and what older apps still send, so members don't have to update or import again. Amounts members typed in stay, and a ship it doesn't know shows no amount

## [2.1.0] — 2026-12-23

Only available as a Docker image. Everything here is in 2.1.1.

### Before you update
- **`/wipe` in Discord is now `/wipe clear`.** The new `/wipe undo` takes the last one back
- **Members on version 2.0 of the app can stay connected,** but ask them to update. They need 2.1 for the new encrypted address without a domain name, and so that their app doesn't send ships back after a game wipe
- **If the server is behind an HTTPS proxy, set `TRUST_PROXY`** to the proxy's address. Otherwise, members with the shared token share one request limit. The dashboard tells you when it is missing
- **The shared token keeps working** on a server you already run. Once everyone has their own token, switch it off with **Only accept personal tokens** under **Settings**
- **Docker:** you only need the new `docker-compose.yml` if you want HTTPS with a domain name
- The server first saves a copy of the database as `backup-before-update-4.db`, in case you want to [go back](README.md#deployment)
- **Not fully tested yet:** operation reminders and the new Discord commands have only been checked against a stand-in for Discord, and the Docker HTTPS setup hasn't been tried with a real domain name. If something doesn't work, please [open an issue](https://github.com/ghostncoffee/quantum-ledger/issues)

### Added
- **Encrypted connections without a domain name:** the server makes its own certificate and speaks HTTPS on the same port as before. **Settings → Secure connection** gives you the address for members. Existing `http://` addresses keep working
- **HTTPS with a domain name** in the Docker setup, with two lines in `.env`. See [Secure connection](README.md#secure-connection)
- **Add member** in the dashboard approves someone and creates their own token in one step. It shows everything they have to fill in in the app, ready to send
- **`/servername`** in Discord gives a member the server's address and the steps to connect their app. Only they see it, and it never shows a token. An officer has to save the address in the dashboard first
- **`/token`** in Discord now gives everything to fill in in the app, in one piece to copy and paste. Version 2.1 of the app fills in the whole form from it
- **Operation reminders:** the Discord bot pings everyone who signed up for an operation 30 minutes before it starts, in the channel with the sign-up
- **Settings in Discord**, for officers: `/settings show` lists them, `/settings posts` switches an automatic post on in the channel you use it in, or off, and `/settings anonymous-fleet` hides or shows who owns the org's ships
- **Anonymous fleet:** hides who owns which ship, while everyone still sees how many of each the org has. Switch it on under **Settings**, or any member can turn it on for the whole org in version 2.1 of their app. It works with ships from older apps too. While it is on, `/ship` shows no owners, and `/me` and **Bring a ship** don't list anyone's ships. See [Anonymous fleet](README.md#anonymous-fleet)
- **Start with Windows:** the Windows `.exe` can start by itself when you sign in, so the server and its Discord bot come back after a restart. Off until you switch it on under **Settings**

### Changed
- **Partial wipes are clearer:** untick what everyone kept. The dashboard and `/wipe undo` say what the last wipe cleared
- Each member with a personal token has their own request limit. Members with the shared token are still counted by IP address
- The dashboard shows the server's uptime in hours, days, months and years, such as `15h 51m` or `2mo 5d`, instead of only minutes
- Deleting a member's data also deletes the copies the server saved before this and earlier updates

### Fixed
- Someone who keeps trying wrong tokens no longer uses up the limit of members behind the same address or proxy

### Security
- **New servers only accept personal tokens,** so nobody can upload under someone else's name or fill the approval list
- The dashboard tells admins when members can still pose as each other, and **Settings** lists who has no token of their own yet
- The dashboard's sign-in page warns when it is opened unencrypted over the internet

## [2.0.0] — 2026-12-22

Includes everything planned for 1.2.0, which was only available as a pre-release download.

### Before you update
- **Docker: save your Server ID and Auth Token first.** Earlier versions kept the generated values inside the container, so replacing it disconnects every member. Follow the steps under [Updating](README.md#option-a--docker-recommended-for-vps--linux)
- **Officers need the new Admin Token** to approve members or change settings. After the first start, find `ADMIN_TOKEN` in the data folder's `.env` and sign in to the dashboard with it. Members don't need to change anything
- **Discord bot:** it is now part of this server. If you ran the separate `quantum-discord-bot`, stop it, then paste its token into the dashboard's **Settings**. See [Discord bot](DISCORD.md)
- **The Discord bot was new in this version** and hadn't been tried on a real Discord server when it came out. Users have tried it since, and it works

### Added
- Before this update changes the database, the server saves a copy next to it as `backup-before-update-2.db`. Deleting a member's data also deletes that copy
- `payout` leaderboard, which the README listed but the server rejected
- Leaderboard responses include the `unit` of their values
- **Admin token:** approving members and changing settings needs the new `ADMIN_TOKEN`, generated on first start and saved in the data folder's `.env`. The shared token still syncs apps and opens the dashboard, view only
- **Built-in Discord bot**, optional and off until you paste in a bot token. The server starts it, keeps it running and registers its commands. The dashboard gives you the invite link and lets you pick your Discord server, officer role and time zone. It has commands for stats, leaderboards, ships and blueprints
- **Discord posts:** weekly summaries, blueprint unlocks and approval requests, each with its own switch and channel under **Settings**
- The dashboard shows every leaderboard, for any period
- The dashboard's **Ships** tab shows who owns each ship
- The dashboard has a **Sign out** button
- **Member management:** admins can remove and restore members in the dashboard, or with `/members` in Discord. Rejected members no longer disappear from the dashboard
- **Delete data:** admins can delete everything the server stores about a member, for good. Their name is then blocked from uploading until an admin or officer lets them back in, so an app that is still syncing doesn't bring it all back
- **Game wipe:** admins can clear everyone's blueprints and in-game ships from before a wipe under **Settings**, or officers with `/wipe` in Discord. Apps can't bring the old ones back, and the dashboard can undo it. Members need version 2.0 of the app for their other ships to come back by themselves
- **Personal tokens:** a member can have their own token, which always uploads as them. Nobody else can then use their name, and removing them stops it at once. **Settings** can switch off the shared token once everyone has one
- **Operations** tab with upcoming org operations and who signed up, planned in Discord with `/op`, with a sign-up for each role, which ship people bring, and an entry in the Discord server's events
- `/link` connects a Discord user to their member name after an officer confirms it. `/token` then gives them a personal token, and `/me` shows their week, ranks and ships
- Approval posts have **Approve** and **Reject** buttons for officers
- Docker images are also tagged with their version number, so update tools can follow new versions

### Changed
- The `mining`, `salvage` and `refining` leaderboards rank by SCU. They always showed 0 before, because sessions have no price when they are logged. Sessions already on the server count too
- "All time" keeps counting sessions after they are deleted at the end of the retention period. Sessions deleted before this update can't be recovered
- The dashboard says "Org" instead of "Clan"
- The server and desktop app now share one version number
- The server stops right away when Docker or Ctrl+C asks it to
- Large orgs load faster: the member list, the SCU leaderboards and `/me` no longer slow down the server, and uploads are saved in one go
- A dashboard in a background tab no longer keeps loading everything. It catches up when you return to it

### Removed
- The background job that calculated org stats every 15 minutes, because nothing used its results
- `DISCORD_WEBHOOK_URL`, which never did anything. Discord posts replace it
- The separate `quantum-discord-bot` project and Docker image, which only had test versions

### Fixed
- Members who aren't approved no longer appear in recent activity or the org member count (also used by the Discord bot)
- `today`, `week` and `month` could include up to a day too much
- The dashboard's **Approve** and **Reject** buttons did nothing, because the server's own security policy blocked them
- The dashboard's activity and counts refresh as soon as a member is approved or rejected
- The dashboard loads over plain `http://`, not only on `localhost` or behind HTTPS
- The generated Server ID and Auth Token are saved in the data folder, so replacing the Docker container no longer changes them

### Security
- Uploads need a real date, and one that is far ahead counts as now. The dashboard no longer shows a date it can't read
- One absurd amount in an upload no longer breaks a leaderboard for everyone
- The server only reads what is sent to it once the token is accepted, and accepts up to 2 MB at once instead of 10 MB
- On Linux, only the server's own user can read the database, which holds the Discord bot's token
- Names, ships and blueprints from members' apps can't format the Discord bot's messages or put links in them behind other words
- Updated the packages the server is built with

## [1.1.0] — 2026-06-11

### Added
- Initial release as **Quantum Org Server** (renamed from `clan-data-server`)
- Activity feed, blueprint index, and aggregated hangar overview across approved members
- Leaderboards ranked by sessions, payout, or activity within a configurable time window
- Org statistics by week/month/all-time, refreshed by a background `aggregateStats` job
- Member approval workflow (`pending` → `approved`/`rejected`)
- Browser-based admin dashboard for members, ships, blueprints, activity, and settings
- Configurable org name shown in the dashboard header and browser title
- Daily `cleanupOldData` job to prune sessions/activity past `DATA_RETENTION_DAYS`
- Docker image (published to GHCR on every push to `main`) and Docker Compose setup for VPS deployment
- Standalone Windows `.exe` build via `@yao-pkg/pkg`

### Security
- `AUTH_TOKEN` is no longer printed to the console on every boot — only once, when first generated
- Auth token comparison uses `crypto.timingSafeEqual` for constant-time checking
- Removed the permissive app-wide CORS middleware (the admin API doesn't need it)
- Parameterized previously string-interpolated SQL in the members, leaderboard, and stats-aggregation routes
- Docker image now runs as a non-root user
