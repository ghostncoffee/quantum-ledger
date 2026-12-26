import axios from 'axios';
import type { DayTotals } from './profit';
import type { FinishedOre } from './refineryComparison';
import type { SellPrices } from './sellPrices';

// X-Quantum-Ledger marks requests as coming from the app itself — the server
// rejects API requests without it (see server/src/index.ts) so a malicious
// webpage open in the user's browser can't make blind requests to the local API.
export const api = axios.create({ baseURL: '/api', headers: { 'X-Quantum-Ledger': '1' } });

// Helper to unwrap data
const get = (url: string, params?: Record<string, unknown>) => api.get(url, { params }).then(r => r.data);
const post = (url: string, data?: unknown) => api.post(url, data).then(r => r.data);
const put = (url: string, data?: unknown) => api.put(url, data).then(r => r.data);
const del = (url: string) => api.delete(url).then(r => r.data);

// Games
export const gamesApi = {
  list: () => get('/games'),
  create: (d: unknown) => post('/games', d),
  update: (id: number, d: unknown) => put(`/games/${id}`, d),
  remove: (id: number) => del(`/games/${id}`),
};

// Crew
export const crewApi = {
  list: (gameId?: number) => get('/crew', gameId ? { gameId } : undefined),
  get: (id: number) => get(`/crew/${id}`),
  create: (d: unknown) => post('/crew', d),
  update: (id: number, d: unknown) => put(`/crew/${id}`, d),
  remove: (id: number) => del(`/crew/${id}`),
  setAsPlayer: (id: number) => post(`/crew/${id}/player`),
  unsetAsPlayer: (id: number) => del(`/crew/${id}/player`),
  getHistory: (id: number) => get(`/crew/${id}/history`),
};

// Vehicles
export const vehiclesApi = {
  list: (params?: Record<string, unknown>) => get('/vehicles', params),
  create: (d: unknown) => post('/vehicles', d),
  update: (id: number, d: unknown) => put(`/vehicles/${id}`, d),
  remove: (id: number) => del(`/vehicles/${id}`),
  removeAll: (gameId?: number) => api.delete('/vehicles', { params: gameId ? { gameId } : undefined }).then(r => r.data),
  importHangar: (gameId: number, ships: unknown[]) => post('/vehicles/hangar', { gameId, ships }),
  shipMatrix: () => get('/vehicles/ship-matrix'),
};

// Runs
export const runsApi = {
  list: (params?: Record<string, unknown>) => get('/runs', params),
  get: (id: number) => get(`/runs/${id}`),
  create: (d: unknown) => post('/runs', d),
  update: (id: number, d: unknown) => put(`/runs/${id}`, d),
  complete: (id: number) => post(`/runs/${id}/complete`),
  previewRemove: (id: number) => get(`/runs/${id}/deletion`),
  remove: (id: number) => del(`/runs/${id}`),
  getCrew: (id: number) => get(`/runs/${id}/crew`),
  addCrew: (id: number, d: unknown) => post(`/runs/${id}/crew`, d),
  updateCrew: (runId: number, crewId: number, d: unknown) => put(`/runs/${runId}/crew/${crewId}`, d),
  removeCrew: (runId: number, crewId: number) => del(`/runs/${runId}/crew/${crewId}`),
};

// Mining
export const miningApi = {
  getPipeline: (runId: number) => get(`/mining/run/${runId}`),
  getRecent: (runId: number) => get(`/mining/run/${runId}/recent`),
  getCommitted: (gameId?: number) => get('/mining/committed', gameId ? { gameId } : undefined),
  // Bags
  addBag: (d: unknown) => post('/mining/bags', d),
  updateBag: (id: number, d: unknown) => put(`/mining/bags/${id}`, d),
  removeBag: (id: number) => del(`/mining/bags/${id}`),
  commitBag: (id: number, d: { location?: string }) => post(`/mining/bags/${id}/commit`, d),
  uncommitBag: (id: number) => del(`/mining/bags/${id}/commit`),
  // Ore lines
  addOreLine: (bagId: number, d: unknown) => post(`/mining/bags/${bagId}/lines`, d),
  removeOreLine: (id: number) => del(`/mining/lines/${id}`),
  // Refining
  getAllRefining: (params?: Record<string, unknown>) => get('/mining/refining/all', params),
  addRefining: (d: unknown) => post('/mining/refining', d),
  updateRefining: (id: number, d: unknown) => put(`/mining/refining/${id}`, d),
  removeRefining: (id: number) => del(`/mining/refining/${id}`),
  // Legacy entries
  addEntry: (d: unknown) => post('/mining/entries', d),
  updateEntry: (id: number, d: unknown) => put(`/mining/entries/${id}`, d),
  removeEntry: (id: number) => del(`/mining/entries/${id}`),
};

// Refinery sessions (grouped jobs) — routes live under /api/mining/refining/sessions
export const refinerySessionsApi = {
  list: () => get('/mining/refining/sessions'),
  finished: (): Promise<FinishedOre[]> => get('/mining/refining/finished'),
  create: (d: unknown) => post('/mining/refining/sessions', d),
  update: (id: number, d: unknown) => put(`/mining/refining/sessions/${id}`, d),
  remove: (id: number) => del(`/mining/refining/sessions/${id}`),
  updateLine: (sessionId: number, lineId: number, d: unknown) =>
    put(`/mining/refining/sessions/${sessionId}/lines/${lineId}`, d),
};

// Trading
export const tradingApi = {
  getForRun: (runId: number) => get(`/trading/run/${runId}`),
  create: (d: unknown) => post('/trading', d),
  update: (id: number, d: unknown) => put(`/trading/${id}`, d),
  remove: (id: number) => del(`/trading/${id}`),
};

// Sales
export const salesApi = {
  getForRun: (runId: number) => get(`/sales/run/${runId}`),
  create: (d: unknown) => post('/sales', d),
  update: (id: number, d: unknown) => put(`/sales/${id}`, d),
  remove: (id: number) => del(`/sales/${id}`),
};

// Crafting
export const craftingApi = {
  list: (params?: Record<string, unknown>) => get('/crafting/jobs', params),
  getForRun: (runId: number) => get(`/crafting/run/${runId}`),
  createJob: (d: unknown) => post('/crafting/jobs', d),
  materials: (params: Record<string, unknown>) => get('/crafting/materials', params),
  materialNames: () => get('/crafting/material-names'),
  finish: (id: number, d: unknown) => post(`/crafting/jobs/${id}/finish`, d),
  undoFinish: (id: number) => post(`/crafting/jobs/${id}/undo`),
  removeJob: (id: number) => del(`/crafting/jobs/${id}`),
  addInput: (jobId: number, d: unknown) => post(`/crafting/jobs/${jobId}/inputs`, d),
  updateInput: (id: number, d: unknown) => put(`/crafting/inputs/${id}`, d),
  removeInput: (id: number) => del(`/crafting/inputs/${id}`),
};

// Hauling
export const haulingApi = {
  getForRun: (runId: number) => get(`/hauling/run/${runId}`),
  create: (d: unknown) => post('/hauling', d),
  update: (id: number, d: unknown) => put(`/hauling/${id}`, d),
  remove: (id: number) => del(`/hauling/${id}`),
  addLeg: (jobId: number, d: unknown) => post(`/hauling/jobs/${jobId}/legs`, d),
  updateLeg: (id: number, d: unknown) => put(`/hauling/legs/${id}`, d),
  removeLeg: (id: number) => del(`/hauling/legs/${id}`),
};

// Contracts
export const contractsApi = {
  list: (params?: Record<string, unknown>) => get('/contracts', params),
  getForRun: (runId: number) => get(`/contracts/run/${runId}`),
  getClients: (gameId?: number) => get('/contracts/clients', gameId ? { gameId } : undefined),
  create: (d: unknown) => post('/contracts', d),
  update: (id: number, d: unknown) => put(`/contracts/${id}`, d),
  complete: (id: number, d?: unknown) => post(`/contracts/${id}/complete`, d),
  remove: (id: number) => del(`/contracts/${id}`),
  getCrew: (id: number) => get(`/contracts/${id}/crew`),
  addCrew: (id: number, d: unknown) => post(`/contracts/${id}/crew`, d),
  removeCrew: (contractId: number, rowId: number) => del(`/contracts/${contractId}/crew/${rowId}`),
};

export interface LogImportCounts {
  missions: number;
  blueprints: number;
  /** The game version that wrote the log: LIVE, PTU and so on. Null when it doesn't say. */
  environment: string | null;
  skipped: { missions: number; blueprints: number };
  beforeWipe: number;
  payoutsBeforeWipe: number;
  payouts: { added: number; held: number };
  trades: { found: number; added: number };
}

export interface LogStatus {
  path: string | null;
  environment: string | null;
  skipped: { missions: number; blueprints: number };
  /** The game's own old logs, which the app reads by itself. */
  backups: { left: number; blueprints: number };
}

// Missions read from the game log
export const missionsApi = {
  list: (params?: Record<string, unknown>) => get('/missions', params),
  logStatus: (): Promise<LogStatus> => get('/missions/log-status'),
  getForRun: (runId: number): Promise<{ linked: any[]; during: any[] }> => get(`/missions/run/${runId}`),
  linkRun: (id: number, runId: number | null) => put(`/missions/${id}/run`, { runId }),
  addIncome: (id: number) => post(`/missions/${id}/income`),
  removeIncome: (id: number) => del(`/missions/${id}/income`),
  unclearPayouts: (gameId: number) => get('/missions/unclear-payouts', { gameId }),
  settlePayout: (id: number, asIncome: boolean) => post(`/missions/unclear-payouts/${id}`, { asIncome }),
  importLog: (gameId: number, lines: string[]): Promise<LogImportCounts> =>
    post('/missions/import-log', { gameId, lines }),
  remove: (id: number) => del(`/missions/${id}`),
};

/** Cargo bought or sold at a commodity terminal, read from the game log. */
export interface LogTrade {
  id: number;
  game_id: number;
  /** Null when it isn't on a run. */
  run_id: number | null;
  occurred_at: string;
  side: 'buy' | 'sell';
  /** Null when nobody knows this commodity yet. */
  commodity: string | null;
  /** Null when the log doesn't say. */
  scu: number | null;
  total: number;
  location: string | null;
  maybe_by_hand?: boolean;
}

export const logTradesApi = {
  list: (gameId: number): Promise<LogTrade[]> => get('/log-trades', { gameId }),
  getForRun: (runId: number): Promise<{ added: LogTrade[]; during: LogTrade[] }> => get(`/log-trades/run/${runId}`),
  add: (id: number, runId: number, filledIn: { commodity?: string; scu?: number } = {}) => post(`/log-trades/${id}/run`, { runId, ...filledIn }),
  takeOff: (id: number) => del(`/log-trades/${id}/run`),
  hide: (id: number) => del(`/log-trades/${id}`),
};

// Expenses
export const expensesApi = {
  list: (params?: Record<string, unknown>) => get('/expenses', params),
  create: (d: unknown) => post('/expenses', d),
  update: (id: number, d: unknown) => put(`/expenses/${id}`, d),
  remove: (id: number) => del(`/expenses/${id}`),
};

// Inventory
export const inventoryApi = {
  list: (params?: Record<string, unknown>) => get('/inventory', params),
  create: (d: unknown) => post('/inventory', d),
  adjust: (id: number, d: unknown) => post(`/inventory/${id}/adjust`, d),
  sell: (id: number, d: unknown) => post(`/inventory/${id}/sell`, d),
  getTransactions: (id: number) => get(`/inventory/${id}/transactions`),
  update: (id: number, d: unknown) => put(`/inventory/${id}`, d),
  remove: (id: number) => del(`/inventory/${id}`),
};

// Salvage
export const salvageApi = {
  getForRun: (runId: number) => get(`/salvage/run/${runId}`),
  getRecent: (runId: number) => get(`/salvage/run/${runId}/recent`),
  getHauls: (gameId?: number) => get('/salvage/hauls', gameId ? { gameId } : undefined),
  addHaul: (d: unknown) => post('/salvage/hauls', d),
  updateHaul: (id: number, d: unknown) => put(`/salvage/hauls/${id}`, d),
  removeHaul: (id: number) => del(`/salvage/hauls/${id}`),
  commitHaul: (id: number, location: string) => post(`/salvage/hauls/${id}/commit`, { location }),
  uncommitHaul: (id: number) => del(`/salvage/hauls/${id}/commit`),
  addLine: (haulId: number, d: unknown) => post(`/salvage/hauls/${haulId}/lines`, d),
  updateLine: (id: number, d: unknown) => put(`/salvage/lines/${id}`, d),
  removeLine: (id: number) => del(`/salvage/lines/${id}`),
};

// Locations
export const locationsApi = {
  list: (params?: Record<string, unknown>) => get('/locations', params),
};

// Settings
export const settingsApi = {
  get: () => get('/settings'),
  update: (settings: Record<string, unknown>) => put('/settings', settings),
};

// New versions of this app
export interface UpdateStatus {
  /** The newer version, or null when there is none or the check is turned off. */
  version: string | null;
  skipped: boolean;
  /** The right file for this computer, when it is known. */
  downloadUrl: string | null;
  /** Whether the app can download and install it by itself. */
  canInstall: boolean;
  state: 'idle' | 'downloading' | 'ready' | 'failed';
  percent: number;
  activeRun: boolean;
}
export const updatesApi = {
  status: (): Promise<UpdateStatus> => get('/updates'),
  skip: (version: string) => post('/updates/skip', { version }),
  install: () => post('/updates/install', {}),
  restart: () => post('/updates/restart', {}),
};

// Clearing data after a game wipe
export interface WipeChoice { blueprints: boolean; items: boolean; ships: boolean }
export interface WipePreview {
  counts: { blueprints: number; items: number; ships: number; shipsNotSet: number };
  last: { id: number; wipedAt: string; createdAt: string; blueprints: number | null; items: number | null; ships: number | null } | null;
}
export const wipeApi = {
  preview: (gameId: number, wipedAt?: string): Promise<WipePreview> => get('/wipe', { gameId, wipedAt }),
  versions: (): Promise<{ version: string; since: string }[]> => get('/wipe/versions'),
  wipe: (d: WipeChoice & { gameId: number; wipedAt?: string }) => post('/wipe', d),
  undo: (gameId: number, id: number) => post(`/wipe/${id}/undo`, { gameId }),
  org: (gameId: number): Promise<{ wipedAt: string; blueprints: number; ships: number; everything: boolean } | null> => get('/wipe/org', { gameId }),
  unshared: (gameId: number): Promise<{ ships: number }> => get('/wipe/org/unshared', { gameId }),
  settleOrg: (gameId: number) => post('/wipe/org/settle', { gameId }),
};

// Backups
export interface BackupContents {
  /** Null for a copy that the app made by itself. */
  madeAt: string | null;
  runs: number;
  ledgerEntries: number;
  ships: number;
  blueprints: number;
}

export interface PickedBackup { id: string; backup: BackupContents; current: BackupContents }

/** Requests that answer with a file get their errors as a file too. This reads the reason from it. */
async function readBlobError(err: unknown): Promise<never> {
  if (axios.isAxiosError(err) && err.response?.data instanceof Blob) {
    err.response.data = await err.response.data.text().then(JSON.parse).catch(() => null);
  }
  throw err;
}

export const backupApi = {
  status: (): Promise<{ lastRestore: string | null }> => get('/backup'),
  file: (): Promise<Blob> => api.get('/backup/file', { responseType: 'blob' }).then(r => r.data, readBlobError),
  pick: (file: File): Promise<PickedBackup> =>
    api.post('/backup/picked', file, { headers: { 'Content-Type': 'application/octet-stream' } }).then(r => r.data),
  drop: () => del('/backup/picked'),
  restore: (id: string) => post('/backup/restore', { id }),
  undo: () => post('/backup/undo'),
};

// Deleting everything the app keeps on this computer
export type LocalData = { canDelete: false } | { canDelete: true; folder: string; contents: BackupContents };
export const localDataApi = {
  get: (): Promise<LocalData> => get('/local-data'),
  /** Closes the app. */
  delete: (reopen: boolean) => post('/local-data/delete', { reopen }),
};

// Accounting / Ledger
export type ExportKind = 'runs' | 'accounting';
export interface CsvFormat { separator: ',' | ';'; decimal: ',' | '.' }

export const accountingApi = {
  list: (params?: Record<string, unknown>) => get('/accounting', params),
  summary: (params?: Record<string, unknown>) => get('/accounting/summary', params),
  breakdown: (params?: Record<string, unknown>) => get('/accounting/breakdown', params),
  runsReport: (params?: Record<string, unknown>) => get('/accounting/runs', params),
  days: (gameId: number): Promise<DayTotals[]> => get('/accounting/days', { gameId }),
  /** How spreadsheets on this computer read a CSV file. */
  exportFormat: (): Promise<CsvFormat> => get('/accounting/export'),
  exportCsv: (kind: ExportKind, gameId: number, format: CsvFormat): Promise<Blob> =>
    api.get(`/accounting/export/${kind}`, { params: { gameId, ...format }, responseType: 'blob' }).then(r => r.data, readBlobError),
  create: (d: unknown) => post('/accounting', d),
  update: (id: number, d: unknown) => put(`/accounting/${id}`, d),
  remove: (id: number) => del(`/accounting/${id}`),
};

// Sell prices
export const pricesApi = {
  sell: (): Promise<SellPrices> => get('/prices/sell'),
};

// Clan server (proxied through local server — auth token never reaches the client)
export const clanApi = {
  members: () => get('/clan/members'),
  blueprints: () => get('/clan/blueprints'),
  org: () => get('/clan/org'),
  sharing: (): Promise<OrgSharing | null> => get('/clan/sharing'),
  versionNotice: (): Promise<{ blocked: boolean; text: string } | null> => get('/clan/version-notice'),
  membership: (): Promise<Membership> => get('/clan/membership'),
  leave: () => post('/clan/leave'),
  disconnect: () => post('/clan/disconnect'),
};
/** What the org collects from its members. */
export interface OrgSharing { activity: boolean; blueprints: boolean; ships: boolean }
/** Whether the org server can delete this member's data on request, and if not, why. */
export type Membership = { canLeave: true; username: string; orgName: string } | { canLeave: false; error: string };

// Game telemetry
export const telemetryApi = {
  status: () => get('/telemetry/status'),
  runOffer: () => get('/telemetry/run-offer'),
  ignoreRunOffer: (type: string) => post('/telemetry/run-offer/ignore', { type }),
  changes: () => get('/telemetry/changes'),
  logExpense: (id: number, d: { category: string; itemName?: string }) => post(`/telemetry/changes/${id}/expense`, d),
  dismiss: (id: number) => post(`/telemetry/changes/${id}/dismiss`),
  dismissAll: () => post('/telemetry/changes/dismiss-all'),
};

// Blueprints
export const blueprintsApi = {
  list: (params?: Record<string, unknown>) => get('/blueprints', params),
  summary: (params?: Record<string, unknown>) => get('/blueprints/summary', params),
  remove: (id: number) => del(`/blueprints/${id}`),
  defaults: () => get('/blueprints/defaults'),
  matrix: () => get('/blueprints/matrix'),
};
