import { calculateLine } from './billing.js';

export type CounterPrice = { quantity_milli: number; discount_bps: number;
  price_basis: 'per_unit'; rate_paise: number; line_total_paise?: null } |
  { quantity_milli: number; discount_bps: number;
    price_basis: 'line_total'; rate_paise?: null; line_total_paise: number };

export function calculateCounterLine(input: CounterPrice) {
  if (input.price_basis === 'per_unit') {
    const line = calculateLine({ quantity_milli: input.quantity_milli,
      rate_paise: input.rate_paise, discount_bps: input.discount_bps, gst_rate_bps: 0 }, 'none');
    return { gross_paise: line.gross_paise, discount_paise: line.discount_paise,
      total_paise: line.total_paise };
  }
  const gross = BigInt(input.line_total_paise);
  const discount = (gross*BigInt(input.discount_bps)+5000n)/10000n;
  return { gross_paise: input.line_total_paise, discount_paise: Number(discount),
    total_paise: Number(gross-discount) };
}
