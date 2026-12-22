import { Router } from 'express';
import { db } from '../db';
import { parsePeriod, periodFilter } from '../lib/period';
import { routeError } from '../lib/routeError';

const router = Router();

interface AmountBoard { unit: 'UEC' | 'SCU'; types: string[]; value: string }

const PAYOUT = `COALESCE(json_extract(s.session_data, '$.agreed_payout'), 0)
              + COALESCE(json_extract(s.session_data, '$.bonus_payout'), 0)`;

// Looks each line up by its full path, so a malformed line counts as nothing
// instead of failing the whole board.
const scuTotal = (list: string, field: string) =>
  `(SELECT SUM(json_extract(s.session_data, line.fullkey || '.${field}'))
      FROM json_each(s.session_data, '$.${list}') line)`;

// Boards that add up an amount from the uploaded sessions themselves. Mining,
// salvage and refining have no price when they are logged, so they rank by SCU.
const AMOUNT_BOARDS: Record<string, AmountBoard> = {
  payout:   { unit: 'UEC', types: ['hauling', 'contract'], value: PAYOUT },
  hauling:  { unit: 'UEC', types: ['hauling'],  value: PAYOUT },
  contract: { unit: 'UEC', types: ['contract'], value: PAYOUT },
  mining:   { unit: 'SCU', types: ['mining'],   value: scuTotal('ore_lines', 'scu') },
  salvage:  { unit: 'SCU', types: ['salvage'],  value: scuTotal('lines', 'quantity_scu') },
  refining: { unit: 'SCU', types: ['refining'], value: scuTotal('outputs', 'quantity') },
};

const METRICS = ['sessions', 'activity', ...Object.keys(AMOUNT_BOARDS)];

// GET /api/leaderboard/:metric?period=week&limit=10
router.get('/:metric', async (req, res) => {
  const metric = req.params.metric;
  if (!METRICS.includes(metric)) {
    res.status(400).json({ error: `Unknown metric "${metric}". Valid: ${METRICS.join(', ')}` });
    return;
  }
  const period = parsePeriod(req.query.period);
  const limit  = Math.min(Number(req.query.limit ?? 10), 50);

  let table = 'uploaded_sessions';
  let value = 'COUNT(s.id)';
  let unit  = 'count';
  let types: string[] = [];
  if (metric === 'activity') {
    table = 'activity_log';
  } else if (metric !== 'sessions') {
    const board = AMOUNT_BOARDS[metric];
    value = `COALESCE(SUM(${board.value}), 0)`;
    unit  = board.unit;
    types = board.types;
  }
  const typeClause = types.length ? `AND s.session_type IN (${types.map(() => '?').join(',')})` : '';
  const { clause, args } = periodFilter('s.occurred_at', period);

  try {
    const rows = await db.all(`
      SELECT m.username, ${value} AS value
      FROM members m
      LEFT JOIN ${table} s ON s.member_id = m.id ${typeClause} ${clause}
      WHERE m.status = 'approved'
      GROUP BY m.id
      ORDER BY value DESC
      LIMIT ?
    `, [...types, ...args, limit]);

    res.json({
      metric,
      period,
      unit,
      entries: rows.map((r: any, i: number) => ({
        rank: i + 1,
        username: r.username,
        value: Math.round(Number(r.value ?? 0) * 100) / 100, // SCU sums pick up float noise
      })),
    });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
