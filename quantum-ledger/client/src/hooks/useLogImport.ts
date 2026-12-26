import { useState, type ChangeEvent, type InputHTMLAttributes } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { missionsApi } from '@/lib/api';

export interface LogImportResult {
  files: number;
  missions: number;
  blueprints: number;
  /** What was left out and why, as sentences. */
  notes: string[];
}

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? '' : 's'}`;

// The server does the parsing (see logMonitor.ts). This only drops the lines it
// never reads, because a Game.log can be hundreds of megabytes.
const RELEVANT_LINE = /\[Trace\] Environment:|--envtag=|CreateMarker|<EndMission>|"Contract Accepted:|"Received Blueprint:|"Awarded |::SendCommodity(?:Buy|Sell)Request>|::RmToken_CommodityTransactionResponse>|<RequestLocationInventory>|Quantum Drive Arrived|<Join PU>/;

/** Reads a folder of Star Citizen logs picked by the user and saves the missions, trades and blueprints in them. */
export function useLogImport(gameId: number | undefined) {
  const qc = useQueryClient();
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<LogImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    // Oldest first, so a mission accepted in one log can end in the next.
    const files = Array.from(input.files ?? [])
      .filter(f => f.name.toLowerCase().endsWith('.log'))
      .sort((a, b) => a.lastModified - b.lastModified);
    input.value = '';
    setError(null);
    setResult(null);
    if (!gameId) return;
    if (files.length === 0) {
      setError('No .log files found in that folder.');
      return;
    }

    setImporting(true);
    try {
      const total: LogImportResult = { files: files.length, missions: 0, blueprints: 0, notes: [] };
      const testVersions = new Set<string>();
      let testLogs = 0, unknownLogs = 0, beforeWipe = 0, payoutsBeforeWipe = 0, payoutsAdded = 0, payoutsHeld = 0, tradesFound = 0, tradesAdded = 0;
      for (const file of files) {
        const lines = (await file.text()).split(/\r?\n/).filter(l => RELEVANT_LINE.test(l));
        if (lines.length === 0) continue;
        const added = await missionsApi.importLog(gameId, lines);
        total.missions += added.missions;
        total.blueprints += added.blueprints;
        beforeWipe += added.beforeWipe;
        payoutsBeforeWipe += added.payoutsBeforeWipe;
        payoutsAdded += added.payouts.added;
        payoutsHeld += added.payouts.held;
        tradesFound += added.trades.found;
        tradesAdded += added.trades.added;
        if (added.environment && added.environment !== 'LIVE') {
          testLogs++;
          testVersions.add(added.environment);
        } else if (added.skipped.missions + added.skipped.blueprints > 0) {
          unknownLogs++;
        }
      }
      if (testLogs) total.notes.push(`Skipped ${count(testLogs, 'log')} from test versions of the game (${[...testVersions].join(', ')}).`);
      if (unknownLogs) total.notes.push(`Skipped ${count(unknownLogs, 'log')} with no game version recorded.`);
      if (beforeWipe) total.notes.push(`Skipped ${count(beforeWipe, 'blueprint')} from before your last wipe.`);
      if (payoutsBeforeWipe) total.notes.push(`Skipped ${count(payoutsBeforeWipe, 'payout')} from before your last full wipe.`);
      if (payoutsAdded) total.notes.push(`Added ${count(payoutsAdded, 'mission payout')} to your income in Accounting.`);
      if (payoutsHeld) total.notes.push(`Left ${count(payoutsHeld, 'mission payout')} out of your income, because you may have logged the same money by hand. Check them on the Contracts page.`);
      if (tradesAdded) total.notes.push(`Added ${count(tradesAdded, 'cargo trade')} to your trading runs.`);
      if (tradesFound > tradesAdded) total.notes.push(`Found ${count(tradesFound - tradesAdded, 'more cargo trade')} that you can add to a run on the Trading page.`);
      setResult(total);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
      // Also after an error: the files before it were saved.
      qc.invalidateQueries();
    }
  };

  const inputProps = {
    type: 'file',
    multiple: true,
    accept: '.log',
    className: 'hidden',
    onChange,
    webkitdirectory: 'true',
  } as InputHTMLAttributes<HTMLInputElement>;

  const clear = () => { setResult(null); setError(null); };

  return { inputProps, importing, result, error, clear };
}
