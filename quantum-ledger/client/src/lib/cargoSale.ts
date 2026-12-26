// Cargo is sold in boxes with a price per box, like it is bought. Sales are stored per SCU, because
// one sale can be of boxes in another size than the cargo came in.

export interface CargoSaleForm {
  boxes: string;
  /** "1" for cargo without a known box size, which is sold per SCU. */
  scuPerBox: string;
  /** For one box. */
  price: string;
  /** Set while the price is a suggested one, so that it follows the box size. */
  pricePerScu?: number;
  location: string;
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** Rounded, because 0.3 - 0.1 isn't quite 0.2. Below zero when more was sold than there was. */
export const scuLeft = (bought: number, sold: number) => round(bought - sold);

/** The size it was bought in, or what is left when that is less than a whole box. */
export const defaultScuPerBox = (bought: number | null, left: number) => String(bought == null ? 1 : Math.min(bought, left));

export const maxBoxes = (left: number, scuPerBox: number) => (scuPerBox > 0 ? Math.floor(round(left / scuPerBox)) : 0);

export function withBoxSize(form: CargoSaleForm, scuPerBox: string): Partial<CargoSaleForm> {
  const { pricePerScu } = form;
  if (pricePerScu == null || !(Number(scuPerBox) > 0)) return { scuPerBox };
  return { scuPerBox, pricePerScu, price: String(round(pricePerScu * Number(scuPerBox))) };
}

/** What the server stores. The total is exact, also when the price per SCU has to be rounded. */
export function cargoSale(form: CargoSaleForm): { quantitySold: number; pricePerUnit: number; totalRevenue: number } {
  const [boxes, scuPerBox, price] = [form.boxes, form.scuPerBox, form.price].map(Number);
  return { quantitySold: round(boxes * scuPerBox), pricePerUnit: price / scuPerBox, totalRevenue: round(boxes * price) };
}
