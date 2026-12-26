import { useState } from 'react';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { isOldPrice, placeName, priceAge, type StockValue } from '@/lib/sellPrices';
import { fmtCurrency } from '@/lib/utils';

const MAX_PLACES = 5;

/** What the inventory would bring in today, and the best place to sell all of it. */
export function StockSellValue({ value, currency }: { value: StockValue; currency: string }) {
  const [showAll, setShowAll] = useState(false);
  const { priced, total } = value;
  const places = value.places.slice(0, MAX_PLACES);
  if (places.length === 0) return null;
  const now = Date.now();

  return (
    <Card>
      <CardHeader><CardTitle>What it would sell for</CardTitle></CardHeader>
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <div>
          <p className="text-xs text-slate-500">All at the best single place</p>
          <ul className="space-y-2">
            {(showAll ? places : places.slice(0, 1)).map((place, i) => (
              <li key={placeName(place)}>
                <p className={i === 0 ? 'text-xl font-bold text-emerald-400' : 'text-sm font-semibold text-emerald-400'}>
                  {fmtCurrency(place.total, currency)}
                </p>
                <p className="text-sm text-slate-200">{placeName(place)}</p>
                <p className="text-xs text-slate-400">
                  {place.notBought.length === 0
                    ? priced.length > 1 && `Buys all ${priced.length} items · `
                    : `Buys ${priced.length - place.notBought.length} of ${priced.length} items, not ${place.notBought.join(', ')} · `}
                  <span className={isOldPrice(place.oldestReport, now) ? 'text-amber-400' : undefined}>
                    {priced.length - place.notBought.length > 1 ? 'oldest price' : 'price'} reported {priceAge(place.oldestReport, now)}
                    {isOldPrice(place.oldestReport, now) && ', may be outdated'}
                  </span>
                </p>
              </li>
            ))}
          </ul>
          {places.length > 1 && (
            <button type="button" className="mt-2 cursor-pointer text-xs text-blue-400 hover:text-blue-300" aria-expanded={showAll} onClick={() => setShowAll(s => !s)}>
              {showAll ? 'Show only the best' : `Show ${places.length - 1} more`}
            </button>
          )}
        </div>
        <div>
          <p className="text-xs text-slate-500">Each item at its own best place</p>
          <p className="text-xl font-bold text-slate-200">{fmtCurrency(total, currency)}</p>
          <p className="text-xs text-slate-400">The places are in the list below.</p>
        </div>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        From prices players reported to UEX. A place may not want to buy everything you have.
      </p>
    </Card>
  );
}
