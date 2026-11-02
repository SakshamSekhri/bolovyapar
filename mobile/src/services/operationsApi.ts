import { defaultApiUrl } from './api';
import { authenticatedFetch } from './authenticatedFetch';
import type { Order, ReceivedBill } from './commerceApi';

export type Payment = { id: string; kind: 'payment' | 'reversal'; amount_paise: number;
  method: string; reference: string | null; note: string | null; received_at: string;
  reversal_of: string | null; created_at: string };
export type DispatchStatus = 'pending' | 'packed' | 'dispatched' | 'delivered';
export type DispatchEvent = { id: string; status: Exclude<DispatchStatus,'pending'>; note: string | null;
  occurred_at: string; created_at: string };
export type LedgerRow = { retailer_contact_id: string; retailer_name: string; order_count: number;
  billed_paise: number; paid_paise: number; outstanding_paise: number };
export type PaymentInput = { idempotency_key: string; amount_paise: number; method: 'cash' | 'upi' | 'bank_transfer' | 'card' | 'cheque' | 'other';
  reference: string | null; note: string | null; received_at: string };
export type DispatchInput = { idempotency_key: string; status: Exclude<DispatchStatus,'pending'>;
  note: string | null; occurred_at: string };
export type StockMovement = { id: string; order_id: string | null; reason: 'opening' | 'order_confirmed' | 'adjustment';
  change_milli: number; balance_milli: number; note: string | null; created_at: string };
export type DashboardSummary = {
  kind: 'supplier' | 'retailer';
  metrics: { orders_today: number; pending_confirmations: number; invoices_issued: number;
    confirmed_orders: number; sales_today_paise: number; sales_30d_paise: number;
    outstanding_paise: number; orders_with_balance: number; catalog_count?: number;
    retailer_count?: number; bills_sent?: number; bills_received?: number; supplier_count?: number };
  recent_orders: Pick<Order,'id'|'status'|'payment_status'|'total_paise'|'paid_paise'|'invoice_number'|'created_at'|'retailer_name'|'supplier_name'>[];
  top_retailers: {id:string;name:string;outstanding_paise:number}[];
  recent_bills: ReceivedBill[];
};

export class OperationApiError extends Error { constructor(public status: number, message: string) { super(message); } }
async function request<T>(token: string, path: string, method='GET', body?: object): Promise<T> {
  if (!defaultApiUrl) throw new Error('Set EXPO_PUBLIC_API_URL');
  const controller=new AbortController(); const timeout=setTimeout(()=>controller.abort(),20000);
  try {
    const response=await authenticatedFetch(token,`${defaultApiUrl.replace(/\/$/,'')}/api/account/operations${path}`,
      {method,cache:'no-store',signal:controller.signal,headers:{Accept:'application/json',
        ...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    const data=await response.json();
    if(!response.ok) throw new OperationApiError(response.status,data?.error?.message ?? `Operation failed (${response.status})`);
    return data as T;
  } finally {clearTimeout(timeout);}
}
export const operationsApi={
  dashboard:(token:string)=>request<DashboardSummary>(token,'/dashboard'),
  payments:(token:string,orderId:string)=>request<{payments:Payment[];outstanding_paise:number}>(token,`/orders/${orderId}/payments`),
  recordPayment:(token:string,orderId:string,input:PaymentInput)=>request(token,`/orders/${orderId}/payments`,'POST',input),
  reversePayment:(token:string,orderId:string,paymentId:string,idempotency_key:string,note:string)=>
    request(token,`/orders/${orderId}/payments/${paymentId}/reverse`,'POST',{idempotency_key,note}),
  dispatch:(token:string,orderId:string)=>request<{status:DispatchStatus;events:DispatchEvent[]}>(token,`/orders/${orderId}/dispatch`),
  advanceDispatch:(token:string,orderId:string,input:DispatchInput)=>request(token,`/orders/${orderId}/dispatch`,'POST',input),
  ledger:(token:string)=>request<{retailers:LedgerRow[]}>(token,'/ledger'),
  stock:(token:string,productId:string)=>request<{stock_quantity_milli:number|null;movements:StockMovement[]}>(token,`/products/${productId}/stock`)
};
