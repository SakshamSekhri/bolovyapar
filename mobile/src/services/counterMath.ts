export type CounterTaxMode='none'|'intra'|'inter';
export type CounterAmountInput={quantity_milli:number;amount_paise:number;discount_bps:number;
  price_basis:'per_unit'|'line_total';gst_rate_bps?:number};

const round=(numerator:bigint,denominator:bigint)=>(numerator+denominator/2n)/denominator;
const safe=(value:bigint)=>{
  if(value<0n || value>BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Bill amount is too large');
  return Number(value);
};

export function calculateCounterAmounts(input:CounterAmountInput,mode:CounterTaxMode='none') {
  const {quantity_milli,amount_paise,discount_bps,price_basis,gst_rate_bps=0}=input;
  if(![quantity_milli,amount_paise,discount_bps,gst_rate_bps].every(Number.isSafeInteger) ||
    quantity_milli<=0 || amount_paise<0 || discount_bps<0 || discount_bps>10000 ||
    ![0,500,1200,1800,2800].includes(gst_rate_bps)) throw new Error('Invalid bill values');
  const gross=price_basis==='per_unit'?round(BigInt(quantity_milli)*BigInt(amount_paise),1000n):BigInt(amount_paise);
  const discount=round(gross*BigInt(discount_bps),10000n);
  const taxable=gross-discount;
  const rate=BigInt(gst_rate_bps);
  const cgst=mode==='intra'?round(taxable*rate,20000n):0n;
  const sgst=mode==='intra'?round(taxable*rate,20000n):0n;
  const igst=mode==='inter'?round(taxable*rate,10000n):0n;
  return {gross_paise:safe(gross),discount_paise:safe(discount),taxable_paise:safe(taxable),
    cgst_paise:safe(cgst),sgst_paise:safe(sgst),igst_paise:safe(igst),
    total_paise:safe(taxable+cgst+sgst+igst)};
}
