export type DispatchStatus='pending'|'packed'|'dispatched'|'delivered';

export function paymentSummary(total:bigint,paid:bigint) {
  if(total<0n || paid<0n || paid>total) throw new Error('Payment exceeds outstanding balance');
  return {paid_paise:Number(paid),outstanding_paise:Number(total-paid),
    payment_status:paid===0n?'unpaid':paid===total?'paid':'partial'} as const;
}

export function nextDispatch(status:DispatchStatus):Exclude<DispatchStatus,'pending'>|null {
  if(status==='pending') return 'packed';
  if(status==='packed') return 'dispatched';
  if(status==='dispatched') return 'delivered';
  return null;
}
