# Quantum Ledger

Quantum Ledger is a free desktop app for Windows, Linux and macOS that tracks what you earn, spend and own in Star Citizen. Your data stays on your computer. If you play in an org, you can also share your activity with a server your org runs itself, and see it in Discord.

[What it does](#what-it-does) · [Download](#download) · [Quick start](#quick-start) · [Development](#development) · [License](#license)

## What it does

### Desktop app

- **Log your runs:** record mining, refining, salvaging, hauling, trading, crafting and contracts. Each run keeps its own crew, costs, sales and profit.
- **Split payouts:** set each crew member's share and see what everyone has earned.
- **Follow your money:** see income, expenses and profit per run, charts of your profit over time, and what earns the most per hour. Add entries of your own, and export everything to Excel or Google Sheets.
- **Sell at a good price:** see where players got the best price when you record a sale.
- **Refine where it pays off:** see which refining method and station did best, from your own jobs.
- **Know what you have and where:** ore, cargo and items go into your inventory as you log them. Crafting fills in the materials you need and can take them out. **Locations** shows what is stored, refining or due at each place.
- **Keep track of ships and blueprints:** import your pledged ships from a [HangarXPLOR](https://github.com/dolkensp/HangarXPLOR) `.json` file, add the ones you bought in game, and look up which blueprints you have, sorted into categories.
- **Read the game log:** the app picks up new missions and blueprints from Star Citizen's `Game.log` while you play, or from older logs. A mission's payout is added to your income when it's clear which mission it was for, and counts in the run you did it on. Only LIVE counts: PTU and other test versions are left out, even if you renamed your LIVE folder.
- **Start over after a game wipe:** clear the blueprints, items and in-game ships you lost with one button, and undo it if needed. Org servers have the same for everyone's blueprints and ships.
- **Keep your data safe:** back everything up to one file, and restore it on a new PC. You can also delete everything the app keeps on your computer.
- **Connect to the running game (optional, off by default):** fills in your location, records your balance at the start and end of a run, and offers to log money you spend.

The [desktop app's README](quantum-ledger/README.md) explains each part.

### Org server (optional)

An org leader can run this so that members' apps share their activity in one place.

- **Dashboard:** an activity feed, org stats, and leaderboards for sessions, payout, hauling, contracts, mining, salvage and refining.
- **Ships and blueprints:** see what the org has, and who has it, in the dashboard and in every member's app. If you prefer, hide who owns which ship.
- **Members:** nobody shows up until an admin adds or approves them. Each member has their own token, so nobody can pose as someone else. Admins can also remove members and delete their data, and members can leave by themselves.
- **Encrypted connections,** with or without a domain name.

### Discord bot (optional, part of the org server)

- **Commands** for stats, leaderboards, ships and blueprints, with buttons to browse them. A panel in a channel gives everyone the same buttons.
- **Goals:** an officer asks for an amount of a material, and a message shows how far the org is.
- **Operations** that members sign up for with buttons, with a reminder half an hour before the start.
- **Officer commands** to manage members, clear data after a game wipe and change settings.
- **Automatic posts** for a weekly summary, new blueprints and approval requests. Each has its own switch.

## Download

Head to [**Releases**](https://github.com/ghostncoffee/quantum-ledger/releases) and grab the latest for your platform:

| File | Platform | Notes |
|---|---|---|
| `*-Setup-x64.exe` | Windows 10/11 | Installer — adds Start Menu + Desktop shortcut |
| `*-Portable-x64.exe` | Windows 10/11 | Portable — no install needed, run from anywhere |
| `*-amd64.deb` | Ubuntu / Debian | `sudo dpkg -i *.deb` |
| `*-Portable-x86_64.AppImage` | Linux x64 | Portable — `chmod +x` then run. On Ubuntu 24.04 and newer, use the `.deb` or see [these steps](quantum-ledger/README.md#download) |
| `*-arm64.dmg` | macOS Apple Silicon | Drag to Applications |
| `*-Portable-arm64.zip` | macOS Apple Silicon | Portable — unzip and run |
| `*-x64.dmg` | macOS Intel | Drag to Applications |
| `*-Portable-x64.zip` | macOS Intel | Portable — unzip and run |

The apps aren't code-signed, so Windows and macOS warn you the first time. See [how to open them](quantum-ledger/README.md#unsigned-builds). For the org server, see [its README](quantum-org-server/README.md#deployment).

Your data is stored locally:

- **Windows**: `%APPDATA%\Quantum Ledger\data\`
- **Linux**: `~/.config/Quantum Ledger/data/`
- **macOS**: `~/Library/Application Support/Quantum Ledger/data/`

To move it to a new PC or keep a copy, [back it up to one file](quantum-ledger/README.md#back-up-and-restore).

Nothing is uploaded unless you turn on org sync. It then sends your handle, completed sessions, blueprints and ships to your own org's server.

The app asks GitHub when it starts and once a day whether a new version is out, without sending anything about you. On Windows and with the Linux AppImage, one click then installs it. You can [turn that off](quantum-ledger/README.md#new-versions).

It also downloads lists of [ships and blueprints](quantum-ledger/README.md#ship-and-blueprint-lists) from the Star Citizen Wiki, and [sell prices](quantum-ledger/README.md#sell-prices) from UEX, again without sending anything about you.

## Quick start

### 1. Start the app

1. [Download](#download) the file for your system, and install it or run the portable version.
2. Open the app. If Windows or macOS warns you, see [how to open it](quantum-ledger/README.md#unsigned-builds).
3. Click **New Run**, choose what you're going to do and start. Log what you mine, haul, buy or sell in the run's tabs.

That's all you need to use it on your own. You don't need an account or a server. The steps below are only for orgs.

### 2. Set up the org server

One person in the org does this.

**On a Windows PC:** download `quantum-org-server.exe` from [Releases](https://github.com/ghostncoffee/quantum-ledger/releases), put it in a folder of its own and run it. The server is online while the program is running.

**On a Linux server, with [Docker](https://docs.docker.com/engine/install/):**

```bash
mkdir quantum-org-server && cd quantum-org-server
curl -O https://raw.githubusercontent.com/ghostncoffee/quantum-ledger/main/quantum-org-server/docker-compose.yml
touch .env
mkdir -p data && sudo chown 1000:1000 data   # the server needs to write here
docker compose up -d
```

Then, for both:

1. Open the `.env` file in the server's `data` folder. The server made it on its first start, and it holds your `ADMIN_TOKEN`. On Linux, you may need `sudo` to read it.
2. Open the dashboard at `http://localhost:3100`, or `http://<your-server>:3100` from another computer, and sign in with the `ADMIN_TOKEN`. Give that token only to officers.
3. Make sure members can reach the server from their own computers. If they connect over the internet, open **Settings → Secure connection** in the dashboard. It gives you an encrypted address for them, [with or without a domain name](quantum-org-server/README.md#secure-connection).

Updating from an earlier version? [Read this first](quantum-org-server/README.md#option-a--docker-recommended-for-vps--linux), or you can lose your token.

### 3. Connect the app to the org server

1. In the dashboard, an admin types each member's in-game handle under **Members** and chooses **Add member**. It shows the server's address, the Server ID and the member's own token. Send those to them privately. With the Discord bot, members can also [get their token there](quantum-org-server/README.md#adding-members).
2. Each member opens **Settings → Org sync** in the app, ticks **Share with my org**, pastes all of it into any of the fields and chooses **Connect**. The app fills in the form and checks the connection.

Servers first started before version 2.1 also accept one shared token, and then an admin approves each new member. [Personal tokens](quantum-org-server/README.md#personal-tokens) explains how to switch that off.

[What the app shares](quantum-ledger/README.md#org-sync-optional) lists what is sent and who can see it.

### 4. Add the Discord bot

In the dashboard, open **Settings** and paste a bot token under **Discord bot**. [Discord bot](quantum-org-server/DISCORD.md#setup) shows how to get one, and lists the commands.

## Development

You only need this to change the code. It takes [Node.js](https://nodejs.org/) 22.

The repository holds two projects, each with its own dependencies and scripts:

| Folder | What it is | More |
|---|---|---|
| [`quantum-ledger/`](quantum-ledger/) | Desktop app | [README](quantum-ledger/README.md#building-from-source) · [Changelog](quantum-ledger/CHANGELOG.md) |
| [`quantum-org-server/`](quantum-org-server/) | Org server and Discord bot | [README](quantum-org-server/README.md) · [Changelog](quantum-org-server/CHANGELOG.md) |

**Desktop app**, in your browser at `http://localhost:5173`:

```bash
cd quantum-ledger
npm run install:all
npm run dev
```

**Org server**, at `http://localhost:3100`:

```bash
cd quantum-org-server
npm install
npm run dev
```

Both projects share one version number, set with `node scripts/set-version.js <version>`. Before a release, run `npm run update-blueprint-categories` in `quantum-org-server`, so that both come with the categories of the newest blueprints. When a new version number reaches `main`, GitHub builds and publishes its [release](https://github.com/ghostncoffee/quantum-ledger/releases).

### Container images

`quantum-org-server` is published to GHCR on every push to `main`, tagged both `:latest` and with its current version (e.g. `:2.2.1`):

- `ghcr.io/ghostncoffee/quantum-org-server:<version>`

The versioned tags work with image-update-automation tools (e.g. Keel, Flux, Argo CD Image Updater) that watch a registry for new semver tags and roll deployments forward automatically. A version's tag is pushed again by every later change on `main` until the version number goes up, so pin an image digest if you need one that never changes.

## Credits

- Based on [Star Citizen Ledger](https://github.com/Axiomancer/star-citizen-ledger) by Axiomancer.
- Ship and blueprint data comes from the [Star Citizen Wiki](https://api.star-citizen.wiki) (api.star-citizen.wiki).
- Sell prices are reported by players and come from [UEX](https://uexcorp.space).

## License

MIT — free to use, modify, and distribute.

See [LICENSE](LICENSE) for the full text. The exception is the telemetry schema in the desktop app, which is covered by the [Star Citizen Developer Terms and Licence](quantum-ledger/third_party/starcitizen-sdk/).

*Not affiliated with Cloud Imperium Games or the Star Citizen project.*
