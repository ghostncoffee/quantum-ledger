# Quantum Ledger

> A free, local-first desktop app for tracking your Star Citizen economy — hauling contracts, mining runs, trading, refining, salvage, blueprints, crew payouts and more. All data stays on your machine and no account is required — works fully offline, with optional sync to a self-hosted org server.

See [CHANGELOG.md](CHANGELOG.md) for release notes.

---

## Features

| Module | What it tracks |
|---|---|
| **Runs** | Session containers — group all activity under a single run with start/end timing and P&L |
| **Hauling** | Multi-leg contracts with per-leg SCU × qty, pickup → drop-off, individual leg completion |
| **Mining** | Ore bags, per-ore quality lines, check-in at stations |
| **Refining** | Session queuing with timers, actual vs expected yield, auto-adds output to inventory |
| **Salvaging** | Haul tracking, commit hauls to stations |
| **Trading** | Buy by boxes × SCU, cost tracking, auto-adds to inventory until sold |
| **Crafting** | Job + input materials with blueprint selection, optional inventory deduction |
| **Contracts** | Client contracts with agreed payout and crew splits, plus missions read from the game log |
| **Blueprints** | Discovered blueprint catalogue — searchable, filterable by source and type |
| **Inventory** | Unified view of everything you own — auto-populated from all modules |
| **Accounting** | Full ledger, run P&L reports, expense tracking |
| **Crew** | Members, roles, payout percentages, earnings history |
| **Vehicles** | Fleet management with ship type and SCU capacity |
| **Log Import** | Scan the Star Citizen game log to import sessions automatically |
| **Game Telemetry** | Optionally read your balance and location from the running game — see [below](#game-telemetry-optional) |
| **Org Sync** | Optionally share session activity, blueprints, and your hangar with a self-hosted [Quantum Org Server](../quantum-org-server/) |

---

## Download

Head to [**Releases**](https://github.com/ghostncoffee/Quantum-Ledger/releases) and grab the latest for your platform:

| File | Platform | Notes |
|---|---|---|
| `*-Setup-x64.exe` | Windows 10/11 | Installer — adds Start Menu + Desktop shortcut |
| `*-Portable-x64.exe` | Windows 10/11 | No install needed, run from anywhere |
| `*-x86_64.AppImage` | Linux x64 | Universal — `chmod +x` then run |
| `*-amd64.deb` | Ubuntu / Debian | `sudo dpkg -i *.deb` |
| `*-x64.dmg` | macOS Intel | Drag to Applications |
| `*-arm64.dmg` | macOS Apple Silicon | Drag to Applications |

> Your data is stored locally and never uploaded anywhere:
> - **Windows**: `%APPDATA%\Quantum Ledger\data\`
> - **Linux**: `~/.config/Quantum Ledger/data/`
> - **macOS**: `~/Library/Application Support/Quantum Ledger/data/`

### Unsigned builds

On macOS, try to open the app once, then go to **System Settings → Privacy & Security** and click **Open Anyway**. On Windows, click **More info → Run anyway**.

Windows Defender and other tools may flag unsigned Electron apps as "unknown publisher" — this is expected for indie apps without a code-signing certificate and is not a virus. If you'd like to verify a download yourself, upload it to [VirusTotal](https://www.virustotal.com/) before running.

---

## Building from source

### Prerequisites

- [Node.js](https://nodejs.org/) 20+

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
5. Runs `electron-builder` → produces `*-Setup-x64.exe` + `*-Portable-x64.exe`

---

## Org sync (optional)

The app can optionally sync activity to a self-hosted **Quantum Org Server** run by your org leader. When configured:

- Each completed session (mining bag, haul delivery, contract, etc.) is uploaded immediately in the background.
- Your blueprint catalogue and vehicle hangar are pushed on every change.
- Your crew list is never uploaded. **Crew → Pull from org** fetches the org's approved members when you ask, and any matching with names you typed happens on your computer.
- If the server is unreachable, the app continues working offline and the local record is always authoritative. Vehicle hangar changes are retried every minute until the server has them; session and blueprint uploads are not queued or retried.

To configure, go to **Settings → Org sync** in the app and enter the server URL, Server ID, and Auth Token provided by your org leader. The auth token never leaves the desktop app — it is proxied through the local Express backend and never reaches the browser renderer.

See [`quantum-org-server/README.md`](../quantum-org-server/README.md) for how org leaders can self-host the server.

---

## Game telemetry (optional)

The app can read your aUEC balance and current location from Star Citizen's local Telemetry API while you play. It is off by default.

To turn it on:

1. In the game, open **Options → Comms, FOIP, VR & Head Tracking**, set **Game Telemetry** to Yes and copy the **Game Telemetry Passphrase**.
2. In Quantum Ledger, open **Settings → Game telemetry**, paste the passphrase, tick the box and save.

What it does:

- Fills in your current location on runs, check-ins, purchases and sales. Anything you type yourself is kept.
- Records your balance when a run starts and ends, and compares the change with what the run has logged.
- Asks about money that moves during an active run, so you can log it as an expense.
- Lists recent balance changes in **Accounting → Add Entry**, in or outside a run. Picking one fills in the type, amount, place and date.

What it doesn't do:

- The API gives only the total balance, so the app can't tell what you bought. Changes made while the app or the connection is off show up in the run's balance check, but not as a prompt.
- It never sends actions to the game.

**Your data:** the app connects only to the game on this computer. Run balances, balance changes and locations are saved in the local database and are never uploaded. Org sync leaves out any location the game has reported since the app started, even if you typed it. The passphrase is saved in the same database, unencrypted. Balances and changes are deleted with their run. For changes outside a run, only the newest 50 are kept. For questions or privacy concerns, [open an issue](https://github.com/ghostncoffee/Quantum-Ledger/issues).

**Compatibility:** built for the Star Citizen SDK release 5.0.4. The API can change between game releases, and manual entry works without it.

This project is unofficial and independent. It is neither endorsed nor supported by Roberts Space Industries or Cloud Imperium Games. The telemetry schema is adapted from the Star Citizen SDK and covered by its [own licence](third_party/starcitizen-sdk/), which allows only free, non-commercial Star Citizen projects.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, TailwindCSS, TanStack Query |
| Backend | Express, libSQL / SQLite via `@libsql/client` |
| Desktop | Electron 42 |
| Packaging | electron-builder (NSIS for Windows) |

---

## Contributing

Issues and PRs welcome. The project is a monorepo:

```
client/   React + Vite frontend
server/   Express + SQLite backend
electron/ Electron shell + build config
scripts/  Build helpers (icon generation, prepare-electron)
```

---

## License

MIT — free to use, modify, and distribute. The exception is the telemetry schema, which is covered by the [Star Citizen Developer Terms and Licence](third_party/starcitizen-sdk/).

---

*Not affiliated with Cloud Imperium Games or the Star Citizen project.*
