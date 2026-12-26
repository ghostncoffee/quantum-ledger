# Quantum Org Server

A small, self-hostable Express + SQLite server that org leaders run so members of the Quantum Ledger desktop app can optionally sync their activity to a shared, central place.

---

## Features

- **Activity feed** — log of the sessions (mining, hauling, salvage, contract, refining) and blueprint discoveries members upload
- **Blueprint index** — org-wide catalogue of who has discovered which blueprints
- **Hangar overview** — aggregated fleet view showing every ship type across all approved members, and who owns it
- **Leaderboards** — ranked by sessions, activity, payout, or SCU mined, salvaged and refined within a configurable time window
- **Org statistics** — active members and session counts by type, for today, the last 7 or 30 days, or all time
- **Member approval system** — new members start as `pending`; an admin must approve them before their data appears in stats
- **Admin dashboard** — browser-based panel (served at `/`) for managing members, reviewing ships and blueprints, and changing settings. Managing needs a separate admin token
- **Personal tokens** — each member can have their own token, so nobody else can upload under their name and one person can be cut off alone
- **Goals** — an officer asks for an amount of a material, and the dashboard and Discord show how far the org is
- **Operations** — upcoming org operations and who signed up, planned in Discord
- **Discord bot** — optional and built in. Adds commands for stats, members and operations to your Discord server, and can post weekly summaries, blueprint unlocks and approval requests. See [Discord bot](DISCORD.md)
- **Encrypted connections** — over HTTPS, with or without a domain name. See [Secure connection](#secure-connection)
- **Org name** — configurable display name shown in the dashboard header and browser title

---

## Deployment

### Option A — Docker (recommended for VPS / Linux)

Pre-built images are published to the GitHub Container Registry on every push to `main`.

**Quick start with Docker Compose:**

```bash
# 1. Download the compose file
curl -O https://raw.githubusercontent.com/ghostncoffee/quantum-ledger/main/quantum-org-server/docker-compose.yml

# 2. Create your .env, and a data folder the container's user (uid 1000) can write to
touch .env
mkdir -p data && sudo chown 1000:1000 data

# 3. Start
docker compose up -d
```

The server is now running on port `3100`. Visit `http://<your-server>:3100/` to open the admin dashboard.

The Server ID, Auth Token and Admin Token are generated on first start and saved in `./data/.env` (you may need `sudo` to read it). Keep the Admin Token for officers: sign in to the dashboard with it and [add your members](#adding-members), which gives each of them their own token.

**Data persistence:** the SQLite database and the generated Server ID and tokens are stored in `./data/` on the host, mounted into the container. They survive container restarts and image updates.

Before an update that changes the database, the server saves a copy in the same folder, such as `backup-before-update-4.db`. To go back, stop the server, move `clan-data-server.db` away, rename the copy to `clan-data-server.db`, and start the version you had. The copy is as large as the database, and you can delete it once the update works.

**Updating to the latest image:**

```bash
docker compose pull && docker compose up -d
```

> **Updating to 2.0 from an earlier version:** earlier versions kept the generated Auth Token inside the container, so replacing it loses the token. Before you update, run `docker compose exec quantum-org-server cat .env` and copy the last `SERVER_ID` and `AUTH_TOKEN` lines into your own `.env`. Skip this if you already set both there.
>
> The update also adds a separate Admin Token, which approving members and changing settings now needs. Find `ADMIN_TOKEN` in `./data/.env` after the first start. Members don't need to change anything.

If members connect over the internet, set up a [secure connection](#secure-connection).

---

### Option B — Windows .exe (no Docker / no Node.js required)

Download `quantum-org-server.exe` from the [latest release](https://github.com/ghostncoffee/quantum-ledger/releases/latest) and run it. On first launch it creates `data/` beside the executable — no runtime install needed.

```
quantum-org-server.exe
.env            ← optional, for your own settings
data/
  .env          ← auto-generated on first run (SERVER_ID / AUTH_TOKEN / ADMIN_TOKEN)
  certificate.pem       ← auto-generated on first run, for encrypted connections
  clan-data-server.db   ← the database (it keeps the project's old name)
```

**Updating:** close the server, put the new `.exe` in the place of the old one and start it. Keep the `data` folder next to it, because it holds your members, tokens and settings.

**Start with Windows:** to have the server and its Discord bot come back after a restart, open the dashboard, go to **Settings** and switch on **Start this server when you sign in to Windows**. It is off by default.

- It starts in a minimized window once the Windows user who runs the server signs in, not before. On a computer that nobody signs in to, use Docker instead.
- If you move the `.exe` or download a newer one, start it once yourself, and Windows uses that one from then on.
- Windows also lists it under **Startup apps** in Task Manager. Switch it off in the dashboard before you delete the server.

---

### Option C — Development / manual Node.js

```bash
npm install
npm run dev
```

On first run the server auto-generates `SERVER_ID` (a UUID), `AUTH_TOKEN` and `ADMIN_TOKEN` (32-byte hex strings) and saves them to `.env` in the data folder. Values you set yourself in the main `.env` are used instead. Sign in to the dashboard with the Admin Token and [add your members](#adding-members), so they can configure the desktop app to sync.

To compile and run in production mode:

```bash
npm run build
npm start
```

---

## Secure connection

Over a plain `http://` address, anyone between a member and the server can read their token and what they send. Set up one of these if members connect over the internet. Existing `http://` addresses keep working meanwhile, so members can switch one by one.

### Without a domain name

Nothing to install, for the `.exe`, Docker and Node.js alike. Members need version 2.1 of the app.

1. Open the dashboard, go to **Settings → Secure connection** and choose **I don't have a domain name**.
2. Enter the IP address or name members use now, and save.
3. Copy the **Server URL** it shows and give it to members, such as `https://203.0.113.7:3100#4f1c…`. They paste all of it into the app's **Settings → Org sync**.

The server makes its own certificate and speaks HTTPS on the same port as before. The part after the `#` is the certificate's fingerprint. The app only talks to a server that has that exact certificate, so nobody can pose as yours.

- **Send the address the way you send the token**, somewhere only your org can write, such as a private Discord channel. Whoever can change it on the way can point members to another server.
- **To be sure of the fingerprint yourself**, open the dashboard on the server's own computer, or compare it with the one the server prints when it starts.
- **Keep `certificate.pem`** in the data folder when you move the server, and keep it private. Without it the server makes a new one, and every member needs the new address.
- **Browsers warn** when you open the dashboard at this `https://` address, because they don't know the certificate. The fingerprint they show should be the same one.

### With a domain name

A domain name also works with older versions of the app, and browsers don't warn. It needs a proxy in front of the server that handles HTTPS. Point the domain name at the server and open ports 80 and 443 first.

**Docker:** the compose file includes [Caddy](https://caddyserver.com/), which gets a certificate by itself. If yours is from before 2.1, download it again. Add this to `.env`, with your own domain name, and run `docker compose up -d`:

```bash
COMPOSE_PROFILES=https
DOMAIN=org.example.com
```

**Windows, or without Docker:** download [Caddy](https://caddyserver.com/download), add `TRUST_PROXY=127.0.0.1, ::1` to the server's `.env`, restart the server, and keep this running next to it:

```bash
caddy reverse-proxy --from org.example.com --to 127.0.0.1:3100
```

**A proxy you already have:** forward to port 3100, make sure it sets `X-Forwarded-For`, and put its IP address in `TRUST_PROXY`.

Then choose **I have a domain name** under **Settings → Secure connection**. The server checks whether the address leads to it. Once every member uses it, close port 3100 to the internet.

### Request limits

Each member can send 200 uploads and 100 other requests a minute. A member with a personal token has their own limit. The shared token doesn't say who is asking, so there the limit goes by IP address.

Behind a proxy, every request seems to come from the proxy's address, so members with the shared token would share one limit. `TRUST_PROXY` fixes that: the server believes the proxies you list about where a request came from, and nobody else. List only your own proxy's address, because anyone you trust here can get around the limits. The dashboard tells you when it is missing.

---

## Admin dashboard

Visit the server's root URL in a browser (e.g. `http://localhost:3100/`) to open the dashboard. Sign in with the `ADMIN_TOKEN` from the data folder's `.env`; it is then stored in `localStorage` until you sign out. A member's personal token also opens the dashboard, and so does the shared `AUTH_TOKEN` where the server accepts it, but view only: it can't approve members, see who is waiting, or change settings.

### Tabs

| Tab | Contents |
|---|---|
| **Overview** | Org stats (last 7 days) + a leaderboard for sessions, payout, hauling, contracts, mining, salvage or refining |
| **Activity** | Incoming activity feed (last 50 entries) |
| **Members** | Approved members. Admins also see who is waiting and who was removed, and can add, approve, remove, restore, create personal tokens and delete someone's data |
| **Ships** | Aggregated org hangar — one row per unique ship model with its count and owners. Filter by type, or click a heading to sort |
| **Blueprints** | Blueprint catalogue with category, owner count and member list. Categories come from the [Star Citizen Wiki](https://api.star-citizen.wiki), which the server asks at most once a week, or once a day while a member has a ship or blueprint it doesn't know. Without internet, the server uses the blueprint categories it came with |
| **Goals** | What the org is collecting, how far it is and who helped. Admins set and close [goals](#goals) here |
| **Operations** | Upcoming operations with their sign-ups, planned with `/op create` in Discord. The bot reminds everyone who signed up |
| **Settings** | Org name, starting with Windows (`.exe` only), the address members connect to, member tokens, [what the org collects](#what-the-org-collects), anonymous fleet, game wipe, the Discord bot and its posts (admin only) |

### Adding members

Each member needs their own token. There are two ways to get one:

- **In the dashboard:** type their in-game handle under **Members** and choose **Add member**. That approves them and shows their handle, the Server URL, the Server ID and their token. Send those to them privately. The token is only shown once.
- **In Discord:** they use `/link` with their handle, an officer approves it, and `/token` gives them the same lines. `/servername` shows the address and these steps to anyone in your Discord server. The bot only knows the address once an officer has saved it under [**Settings → Secure connection**](#secure-connection).

In the app, they open **Settings → Org sync**, tick **Share with my org**, paste all lines into any of the fields and choose **Connect**. Version 2.0 of the app needs each line in its own field. From 2.1, it finds the Server ID by itself. If you opened the dashboard on the server itself, replace the `localhost` address with the one members use.

Servers from before 2.1 also accept the shared token, until you [switch it off](#personal-tokens).

### Member approval

This is for servers that accept the shared token. When a member connects the desktop app with it for the first time their account is created with status `pending`. Their sessions and data are stored but excluded from stats, member counts, leaderboards, the activity feed, and the org blueprint/hangar views until an admin approves them. The **Members** tab shows a **Pending Approvals** section (with a badge count on the tab) whenever unapproved members exist. Approve or reject with the buttons in that section.

**Remove** hides a member and everything they uploaded, and stops their personal token. Nothing is deleted, so **Restore** brings it all back. If your server still accepts the shared token, a removed member can keep using it, so also switch on **Only accept personal tokens** to shut them out completely.

**Delete data** erases a member for good, for example when they ask you to. It deletes their sessions, activity, all-time totals, ships, blueprints, operation sign-ups, Discord link and personal token, and can't be undone.

**Leaving:** members with a personal token can delete their own data the same way, with **Leave org…** under **Settings → Org sync** in version 2.2 of their app. It also removes the ships they sent under a code. Members on the shared token have to ask you, because it doesn't show who is asking. The server never tells you who left; they are just no longer in the list.

After both:

- Their app may still be syncing, so the server refuses uploads under that name from then on. It keeps only a hash of the name for this, not the name itself.
- To let them back in, use **Add member** if they need a personal token, type their name under **Deleted Members**, or approve their `/link` request in Discord. They start from nothing.
- The copies the server saved before updates are deleted too, because they still hold their data.
- Some copies are out of the server's reach: messages already posted in Discord, your own backups of the data folder, and names in the server's log output. If they never linked their Discord account, operation sign-ups they made under their Discord name stay too.

### Game wipe

When Star Citizen is wiped, use **Wipe…** under **Settings**, or `/wipe clear` in Discord, to clear what everyone lost. You pick when the wipe was, and untick what the wipe didn't take: blueprints or ships. The server doesn't store inventory. Sessions, activity, leaderboards, totals, members and operations stay.

- **Blueprints** unlocked before the wipe are deleted, and the server leaves them out if an app uploads them again.
- **Ships** are all deleted, because apps don't tell the server which ones were bought in game. Each app then sends its ships again within about five minutes, or when it is next opened, without the ones the wipe may have taken, even if the member hasn't cleared their own app. Whatever comes back was therefore pledged, or bought after the wipe. Ships a member hasn't labelled stay away until they mark them as pledged, and their app tells them.
- For ships, this needs version 2.1 of the app. Version 2.0 also sends ships that aren't labelled, and in-game ships if the member chose **Keep them**. Older versions send all of them when one changes. The server can't tell which of those were wiped. Blueprints are safe with every version.
- Enter the right date. What members got before it isn't accepted again, even if that was after the real wipe. If the date was wrong, undo and wipe again.
- Members keep the data in their own app, which asks them whether to clear it too.

**Undo** in **Settings**, or `/wipe undo` in Discord, goes back one wipe and shows what it had cleared. The server keeps no copy, so that comes back as members' apps send it again. What a member cleared in their own app doesn't.

### What the org collects

Under **Settings**, an admin can turn each of these off for the whole org. All are on to begin with.

| Switch | What goes when it is off |
|---|---|
| **Runs and earnings** | Sessions, totals, their entries in the activity feed, leaderboards and stats. Goals are hidden |
| **Blueprints** | Everyone's blueprints, and their entries in the activity feed |
| **Ships** | Everyone's ships, also those sent under a code |

- **Turning one off deletes that data for good,** for all members, also from the `backup-before-update-*.db` copies. The dashboard asks you to confirm. Your own backups, messages already posted in Discord and ships already added to an operation stay. Members keep their data in their app.
- Apps read the switches in `GET /api/settings`. From version 2.3 on, they don't send what is off. Older apps still do: the server answers `{ "ok": true, "collected": false }` and stores nothing.
- Turned on again, blueprints and ships come back as members open their app. Runs don't: only what is logged from then on arrives, and goals start again from zero.
- Members can also keep single runs to themselves in version 2.3 of the app. Those never reach the server, so they don't count towards goals.

### Anonymous fleet

Hides who owns which ship. Everyone still sees how many of each ship the org has. It is on while either of these is true:

- An admin switched on **Hide who owns which ship** under **Settings**.
- At least one member turned it on in their own app (version 2.1), under **Settings → Org sync**. Turning off the switch here doesn't change that. Admins see how many members did, not who.

That member's app sends its ships under a random code, such as `anonymous#123456789012#`, instead of their name. All other apps, older ones included, send ships as they always did, and the server removes the owner before storing them.

- `/ship` shows no owners, and `/me` and **Bring a ship** can't list anyone's ships. Ships people already added to an operation stay there.
- Nicknames of ships are deleted. They come back when a member's app next sends its ships.
- Once nobody asks for it any more, owners come back by themselves.
- An app repeats its code every day. After 30 days without, the server drops the code and its ships, so an uninstalled app doesn't keep the fleet anonymous forever.
- **Delete data** can't find ships sent under a code. The member's own app takes them back the next time it connects, or they go after those 30 days. If the member leaves from their app instead, it takes them back right away.

**What it doesn't do:** it hides owners from members, officers and Discord, not from whoever runs the server. To replace a member's earlier list, the server has to recognise it, so it stores those ships under a hash of the member's id, made with `FLEET_KEY` from the data folder's `.env`. Someone with both that key and the database can work out the owners, and someone who watches the traffic or changes the server's code can see who sends a code. If only one member uses a code, they are also the only one without ships under their own name. The server keeps ship uploads out of its log by name, and clears deleted ship lists from the database file. Your own backups from before still name owners. The copies the server made before updates don't.

### Personal tokens

A new server only accepts personal tokens. One that was first started before 2.1 also accepts the shared `AUTH_TOKEN`, and updating doesn't change that, because it would cut off everyone without their own token. With the shared token, any member can upload under the name of someone who has no personal token, and anyone who has it can fill the approval list. The dashboard reminds admins of this.

A personal token fixes the first part for one member at a time:

- It always uploads as its owner, whatever handle is set in the app.
- Once a member has one, the shared token can no longer upload under their name.
- Removing the member stops it at once.

Members get theirs with `/link` and `/token` in Discord, or an officer creates one with **Create token** in the **Members** tab and passes it on. It is only shown once, because the server keeps just a hash. The member pastes it into the app's **Settings** as the org's **Auth token**. Creating another one replaces it.

When everyone has their own, switch on **Only accept personal tokens** under **Settings**, which lists who doesn't have one yet. The shared token then stops working everywhere. You can also switch it off on a new server, if you would rather share one token.

### Goals

An officer asks for an amount in SCU to mine, refine or salvage, of one material or of anything, with an end time if you like. Set one on the **Goals** tab, or with `/goal create` in [Discord](DISCORD.md#goals).

- **What counts:** ore bags and salvage hauls that members check in, and refinery jobs they mark as done, in an app with org sync on. It counts from the moment the goal is set until it ends or is closed. Something logged in time but synced after the end still counts.
- **Mined and refined are separate,** so the same ore doesn't count twice for one goal.
- **Names** are what members type in the app. Capitals and additions like "(Ore)" and "(Raw)" don't matter, but a different spelling does, so pick a suggested name if you can.
- **It counts what was logged, not what was handed in.** The server can't see where the material went.
- Only approved members count. The progress stays when old sessions are deleted, and goes when a member's data is deleted.
- Apps before 2.3 don't say when a bag or haul is one that was checked in before, so correcting one that way counts it twice.

Closing a goal takes it off the list, and a month later the server deletes it.

### Discord bot

Paste a bot token under **Settings** and the server runs the bot for you. [Discord bot](DISCORD.md) has the steps and the list of commands.

### Discord posts

With the bot connected, the **Settings** tab can switch on three kinds of automatic post. Each has its own switch and its own channel. Officers can also change these with `/settings posts` in Discord:

| Post | When |
|---|---|
| **Weekly summary** | Mondays at 09:00 UTC, about the last 7 days. The first one comes on the Monday after you switch it on |
| **Blueprint unlocks** | When an approved member unlocks a blueprint. What an app sends when it first connects isn't posted |
| **Approval requests** | When someone new is waiting to be approved, or a Discord user says a member name is theirs |

The bot checks for posts once a minute. If it is offline, posts wait for up to 7 days.

### Polling cadence

The dashboard uses two independent polling intervals to keep API traffic low:

| Tier | Interval | What it refreshes |
|---|---|---|
| Fast | 60 s | Health, org stats, activity feed, goals |
| Slow | 5 min | Members, requests, ships, blueprints, operations, leaderboard |

---

## Configuration

Copy `.env.example` to `.env` and edit as needed. Most values are auto-generated on first run and do not need to be changed manually.

```bash
SERVER_PORT=3100          # Port to listen on (default 3100)
DATA_DIR=./data           # Directory for the SQLite database
SERVER_ID=                # Auto-generated UUID — identifies this server instance
AUTH_TOKEN=               # Auto-generated hex token — shared by all members. Refused while only personal tokens are accepted
ADMIN_TOKEN=              # Auto-generated hex token — for officers, approves members and changes settings
TRUST_PROXY=              # IP address of your own HTTPS proxy, if any. See Request limits
DATA_RETENTION_DAYS=90    # How long to keep uploaded sessions (days); the activity feed always keeps 30
```

---

## API overview

All routes except `GET /api/health` require `Authorization: Bearer <token>`, with a member's personal token, or the shared `AUTH_TOKEN` unless only personal tokens are accepted. Routes marked *admin* need `ADMIN_TOKEN` instead, which works everywhere.

### Upload endpoints (`POST`)

| Route | Body | Description |
|---|---|---|
| `/api/upload/session` | `{ username, session_type, occurred_at, data }` | Upload a completed activity session |
| `/api/upload/blueprints` | `{ username, blueprints: [...] }` | Sync a member's discovered blueprints |
| `/api/upload/hangar` | `{ username, ships: [...] }` | Replace a member's ship list wholesale. The answer says whether the member is `approved`. `username` can also be a code for an [anonymous fleet](#anonymous-fleet), and `stop: true` then forgets it |

### Read endpoints (`GET`)

| Route | Query params | Description |
|---|---|---|
| `/api/health` | — | Server liveness + uptime + member count |
| `/api/session` | — | Whether the token is an admin's |
| `/api/members` | `status=approved\|pending\|all`, `limit`, `offset` | Member list with session and ship counts (`pending` and `all` are *admin*) |
| `/api/members/ships` | — | Aggregated fleet — one row per ship model with its count and owners. `owners` is empty while the fleet is anonymous |
| `/api/members/:username` | — | Individual member detail |
| `/api/stats/clan` | `period=today\|week\|month\|all_time` | Org-wide activity summary |
| `/api/stats/member/:username` | — | Session and activity counts for one approved member |
| `/api/stats/activity/recent` | `limit` | Recent activity log entries |
| `/api/blueprints` | — | Blueprint catalogue with each blueprint's category and member list |
| `/api/org` | `username` | What the app's Org page shows: `orgName`, `fleetIsAnonymous`, `ships` and `blueprints` as in `/api/members/ships` and `/api/blueprints`, and `sharing`, which says what the org collects. Only for approved members. `username` says who is asking when the shared token is used. Send the `ETag` back as `If-None-Match` to get an empty `304` if nothing changed |
| `/api/leaderboard/sessions` | `period`, `limit` | Top members by session count |
| `/api/leaderboard/activity` | `period`, `limit` | Top members by activity events |
| `/api/leaderboard/payout` | `period`, `limit` | Top members by haul and contract payouts (UEC) |
| `/api/leaderboard/hauling`, `/contract` | `period`, `limit` | The same, for hauls or contracts only (UEC) |
| `/api/leaderboard/mining`, `/salvage`, `/refining` | `period`, `limit` | Top members by SCU of ore checked in, salvage checked in, or refined output |
| `/api/ops` | — | Operations that aren't over, with their sign-ups |
| `/api/goals` | — | Goals that aren't closed, with their `progress` and what each member added |
| `/api/requests` | — | *Admin.* New members and Discord links waiting for an officer |
| `/api/settings` | — | The org name, as `clanName`, `personalTokensOnly`, the last game `wipe`, the `anonymousFleet` switch, and `fleetIsAnonymous`, which is also true while a member asks for it. `shareActivity`, `shareBlueprints` and `shareShips` are `"false"` for what the org [doesn't collect](#what-the-org-collects). Admins also get `anonymousFleetMembers`, how many do |
| `/api/discord` | — | *Admin.* The Discord bot's settings and status, without its token, and the automatic posts |

Leaderboard payouts are the full agreed amount plus bonus of each haul or contract a member logged. How a member splits a payout with their crew stays in their app, so it isn't subtracted. Each response includes a `unit` (`count`, `UEC` or `SCU`).

### Settings (`PATCH /api/settings`, *admin*)

```json
{ "clanName": "My Org", "personalTokensOnly": true, "anonymousFleet": false, "shareActivity": true, "shareBlueprints": true, "shareShips": true }
```

Every field is optional. **Setting one of the `share` fields to `false` deletes that data right away**, without asking.

### Discord posts (`PATCH /api/discord`, *admin*)

```json
{ "approvals": { "enabled": true, "channelId": "123456789012345678" } }
```

The categories are `summary`, `blueprints` and `approvals`. The bot uses `POST /api/discord/poll` to collect posts and `POST /api/discord/posted` to confirm them.

### Discord bot (`PATCH /api/discord/bot`, *admin*)

```json
{ "enabled": true, "token": "...", "guildId": "123456789012345678", "officerRoleId": null, "timeZone": "Europe/Amsterdam" }
```

Every field is optional. The bot restarts with the new settings.

### Member status (`PATCH /api/members/:id/status`, *admin*)

```json
{ "status": "approved" }
```

Valid values: `approved`, `rejected`, `pending`. Anything but `approved` also ends the member's personal token.

### Leaving (`/api/membership`)

| Route | Description |
|---|---|
| `GET /api/membership` | The `username` that the personal token belongs to. `null` for the shared and the admin token |
| `DELETE /api/membership` | Deletes everything stored about that member, for good, and blocks their name. `403` without a personal token |

### Other routes (*admin*)

| Route | Body | Description |
|---|---|---|
| `GET /api/connection` | — | The address members use, as `serverUrl`, and a proxy that `TRUST_PROXY` doesn't list |
| `PATCH /api/connection` | `{ address, ownCertificate }` | Sets that address |
| `GET /api/start-with-windows` | — | Whether the server can start with Windows, and whether it does |
| `PATCH /api/start-with-windows` | `{ enabled }` | Turns that on or off. `409` if this isn't the Windows `.exe` |
| `GET /api/wipe` | — | What a wipe would clear, optionally at `?wipedAt=`, and the last one if it can be undone |
| `POST /api/wipe` | `{ wipedAt?, blueprints, ships }` | Clears blueprints from before a game wipe, and all ships |
| `POST /api/wipe/undo` | — | Undoes the last wipe and has apps send everything again |
| `DELETE /api/members/:id` | — | Deletes everything stored about a member, for good, and blocks their name |
| `GET /api/deleted-members` | — | How many deleted names are blocked |
| `POST /api/deleted-members/allow` | `{ username }` | Lets a deleted member's name upload again |
| `POST /api/members` | `{ username }` | Adds an approved member and returns their personal token once. `409` if the name exists |
| `POST /api/members/:id/token` | — | Creates a member's personal token and returns it once |
| `POST /api/requests/member/:id` | `{ approve }` | Decides on a new member. `409` if someone already did |
| `POST /api/requests/link/:discordId` | `{ approve }` | Decides on a Discord link. Approving also approves the member |
| `POST /api/goals` | `{ activity, amount, material?, note?, endsAt? }` | Sets a goal. `activity` is `mining`, `refining` or `salvage`. `409` if the org doesn't collect runs |
| `POST /api/goals/:id/close` | — | Closes a goal |
| `GET /api/goals/materials` | — | Material names to suggest for each activity |

The bot plans operations and handles sign-ups through the *admin* routes under `/api/ops`, and keeps goal messages up to date with those under `/api/goals`.

---

## Security model

- `AUTH_TOKEN` and `ADMIN_TOKEN` are generated using `crypto.randomBytes(32)` — 256 bits of entropy each.
- Personal tokens are just as long. Only their SHA-256 hash is stored.
- All API routes except `GET /api/health` require one of these as a Bearer header.
- New servers refuse the shared `AUTH_TOKEN`. Where it is accepted, anyone who has it can read org data and upload under any name that has no personal token. Approving members and changing settings needs `ADMIN_TOKEN`.
- The desktop app sends org API calls through its local backend, so the token never reaches the app's own window. The admin dashboard does store it, in the `localStorage` of the browser you sign in with.
- The server speaks HTTPS with its own certificate, on the same port as HTTP. The app checks the certificate's fingerprint, which is part of the address. The private key is in `certificate.pem` in the data folder. See [Secure connection](#secure-connection).
- HTTP still works, for existing members and home networks. It protects neither tokens nor data on the way.
- The Discord bot's token is stored in the database in the data folder, because the bot needs it to sign in. The dashboard and API never show it. Keep the data folder private, and reset the token in Discord if a copy of it gets out.
- The shared token can also be used to send ships under made-up codes, and the server can't tell whose they are. The app only sends a code after an officer approved the member.
- Never commit `.env` or the `data/` directory — both are in `.gitignore`.

---

## Background jobs

These `node-cron` jobs run automatically in the background:

| Job | Schedule | What it does |
|---|---|---|
| `cleanupOldData` | Daily at 02:00 | Deletes sessions older than `DATA_RETENTION_DAYS`, after adding them to the all-time totals, and activity log entries older than 30 days |
| `dropOldCodes` | Every hour | Drops [anonymous fleet](#anonymous-fleet) codes that no app used for 30 days, with their ships |

---

## Tech stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 22 |
| Language | TypeScript |
| Framework | Express |
| Database | SQLite via `@libsql/client` |
| Validation | Zod |
| Jobs | node-cron |
| Packaging | Docker (Linux/VPS) · `@yao-pkg/pkg` (Windows exe) |
| Dashboard | Vanilla HTML + CSS + JS (no build step) |

---

## Credits

Ship and blueprint data comes from the [Star Citizen Wiki](https://api.star-citizen.wiki) (api.star-citizen.wiki).
