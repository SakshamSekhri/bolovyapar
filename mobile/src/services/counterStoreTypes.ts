import type { CounterProduct, CounterSaleInput } from './counterApi';

export type CounterDraftLine = { id: string; productId: string | null; name: string; unit: string;
  quantity: string; amount: string; priceBasis: 'per_unit' | 'line_total';
  discount: string; basisNeedsReview: boolean; unitNeedsReview: boolean;
  spokenPrice: string | null; evidence: string };
export type HeldCounterBill = { id: string; lines: CounterDraftLine[]; customerId: string | null;
  retailerContactId: string | null; phone: string; savedAt: string };
export type PendingCounterSale = { id: string; input: CounterSaleInput;
  createdAt: string; lastError: string | null };
export type CounterStore = {
  saveCatalog: (userId: string,products: CounterProduct[])=>Promise<void>;
  patchCatalog: (userId: string,products: CounterProduct[])=>Promise<void>;
  loadCatalog: (userId: string)=>Promise<CounterProduct[]>;
  saveHeld: (userId: string,bill: HeldCounterBill)=>Promise<void>;
  held: (userId: string)=>Promise<HeldCounterBill[]>;
  removeHeld: (userId: string,id: string)=>Promise<void>;
  queueSale: (userId: string,input: CounterSaleInput)=>Promise<void>;
  pendingSales: (userId: string)=>Promise<PendingCounterSale[]>;
  removeSale: (userId: string,id: string)=>Promise<void>;
  saleError: (userId: string,id: string,error: string)=>Promise<void>;
};
