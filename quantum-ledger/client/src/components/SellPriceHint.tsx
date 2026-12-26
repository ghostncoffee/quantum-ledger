import { useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useSellPrices } from '@/hooks/useSellPrices';
import { findCommodity, isOldPrice, placeName, priceAge, type SellOffer } from '@/lib/sellPrices';
import { fmtCurrency } from '@/lib/utils';

const MAX_OFFERS = 5;

interface SellPriceHintProps {
  commodity: string;
  currency: string;
  /** Called when the user picks an offer. Nothing is filled in without that. */
  onUse: (offer: SellOffer) => void;
  /** What picking an offer does, for the button. */
  useLabel?: string;
  /** Also shows what a box of this many SCU brings. */
  scuPerBox?: number;
  className?: string;
}

/**
 * The best places to sell a commodity, from what players reported to UEX. Shows nothing for a
 * commodity UEX doesn't know, for another game, or when the user turned it off.
 */
export function SellPriceHint({ commodity, currency, onUse, useLabel = 'Use', scuPerBox = 1, className = '' }: SellPriceHintProps) {
  const [showAll, setShowAll] = useState(false);
  const data = useSellPrices(currency, commodity.trim() !== '');

  if (!data) return null;
  if (data.state === 'loading') return <p className={`text-xs text-slate-500 ${className}`}>Getting sell prices from UEX…</p>;
  if (data.state === 'unavailable') {
    return <p className={`text-xs text-slate-500 ${className}`}>UEX can't be reached, so there is no suggested price right now.</p>;
  }

  const offers = findCommodity(data.commodities, commodity)?.offers.slice(0, MAX_OFFERS) ?? [];
  if (offers.length === 0) return null;
  const now = Date.now();

  return (
    <div className={`space-y-1 text-xs text-slate-400 ${className}`}>
      {(showAll ? offers : offers.slice(0, 1)).map((offer, i) => (
        <div key={`${offer.terminal}-${i}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <TrendingUp size={12} className={i === 0 ? 'text-emerald-400' : 'invisible'} />
          <span className="font-semibold text-emerald-400">{fmtCurrency(offer.price, currency)}/SCU</span>
          {scuPerBox > 0 && scuPerBox !== 1 && <span>{fmtCurrency(offer.price * scuPerBox, currency)} per box of {scuPerBox} SCU</span>}
          <span className="text-slate-200">{placeName(offer)}</span>
          <span className={isOldPrice(offer.reportedAt, now) ? 'text-amber-400' : undefined}>
            reported {priceAge(offer.reportedAt, now)}{isOldPrice(offer.reportedAt, now) && ', may be outdated'}
          </span>
          <Button type="button" size="sm" variant="secondary" onClick={() => onUse(offer)}>{useLabel}</Button>
        </div>
      ))}
      <p className="text-slate-500">
        Best price players reported to UEX.
        {offers.length > 1 && (
          <button type="button" className="ml-2 cursor-pointer text-blue-400 hover:text-blue-300" aria-expanded={showAll} onClick={() => setShowAll(s => !s)}>
            {showAll ? 'Show only the best' : `Show ${offers.length - 1} more`}
          </button>
        )}
      </p>
    </div>
  );
}
