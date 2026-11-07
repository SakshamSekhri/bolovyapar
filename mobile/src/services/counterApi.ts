import { File } from 'expo-file-system';
import { Linking, Platform } from 'react-native';
import { defaultApiUrl } from './api';
import { authenticatedFetch, NetworkUnavailableError } from './authenticatedFetch';
import { commerceApi, type PdfDocument } from './commerceApi';

export type CounterMode = 'wholesale' | 'counter';
export type CounterProduct = { id: string; business_id: string; name: string; aliases: string[];
  unit_name: string; price_paise: number; stock_quantity_milli: number | null;
  reorder_point_milli: number | null; supplier_business_id: string | null;
  wholesale_product_unit_id: string | null; supplier_name?: string | null };
export type CounterCustomer = { id: string; name: string; phone: string | null; balance_paise: number };
export type CounterTradeContact = { id: string; name: string; retailer_business_id: string };
export type CounterSaleLine = { product_id: string | null; product_name: string;
  unit_name: string; quantity_milli: number; discount_bps: number } &
  ({ price_basis: 'per_unit'; rate_paise: number } | { price_basis: 'line_total'; line_total_paise: number });
export type CounterSaleInput = { id: string; payment_method: 'cash' | 'credit';
  customer_id: string | null; retailer_contact_id: string | null;
  expected_total_paise: number; lines: CounterSaleLine[] };
export type CounterSale = { id: string; business_id: string; customer_id: string | null;
  retailer_contact_id: string | null; customer_name?: string | null;
  payment_method: 'cash' | 'credit'; receipt_number: number;
  subtotal_paise: number; discount_paise: number; total_paise: number; created_at: string };
export type CounterSample = { uri: string; name: string; mimeType: string; file?: globalThis.File };

function url(path: string) {
  if (!defaultApiUrl) throw new Error('Set EXPO_PUBLIC_API_URL to your backend address');
  return `${defaultApiUrl.replace(/\/$/,'')}/api/account/counter${path}`;
}
async function request<T>(token: string,path: string,method='GET',body?: object): Promise<T> {
  const retrySafe=method==='GET' || method==='POST' && path==='/sales';
  for(let attempt=0;attempt<(retrySafe?2:1);attempt++) {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),method==='GET'?20000:30000);
    try {
      const response=await authenticatedFetch(token,url(path),{method,signal:controller.signal,
        headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},
        body:body?JSON.stringify(body):undefined});
      if(retrySafe && attempt===0 && [500,502,503,504].includes(response.status)) continue;
      const result: unknown=await response.json();
      if(!response.ok) {
        const error=result as {error?:{message?:string}};
        throw new CounterApiError(response.status,error.error?.message??`Counter API returned ${response.status}`);
      }
      return result as T;
    } catch(error) {
      if(error instanceof Error && error.name==='AbortError') {
        if(retrySafe && attempt===0) continue;
        throw new NetworkUnavailableError();
      }
      if(error instanceof NetworkUnavailableError && retrySafe && attempt===0) continue;
      throw error;
    } finally {clearTimeout(timer);}
  }
  throw new NetworkUnavailableError();
}
export class CounterApiError extends Error { constructor(public status: number,message: string) {super(message);} }

async function receiptPdf(token: string,sale: CounterSale): Promise<PdfDocument> {
  const response=await authenticatedFetch(token,url(`/sales/${sale.id}/pdf`));
  if(!response.ok) throw new Error('Could not download counter receipt');
  const filename=`counter-receipt-${sale.receipt_number}.pdf`;
  return Platform.OS==='web'?{filename,blob:await response.blob()}:
    {filename,bytes:new Uint8Array(await response.arrayBuffer())};
}

async function transcribe(token: string,sample: CounterSample) {
  const form=new FormData();
  if(Platform.OS==='web') {
    const file=sample.file??new globalThis.File([await (await fetch(sample.uri)).blob()],sample.name,
      {type:sample.mimeType});
    form.append('audio',file,sample.name);
  } else form.append('audio',new File(sample.uri) as unknown as Blob,sample.name);
  form.append('consent','true');
  const response=await authenticatedFetch(token,url('/transcribe'),{method:'POST',body:form});
  const result=await response.json();
  if(!response.ok) throw new Error(result.error?.message??'Could not transcribe the counter recording');
  return result as {transcript:string;provider:string;elapsed_ms:number};
}

export const counterApi={
  mode:(token:string)=>request<{mode:CounterMode}>(token,'/mode'),
  setMode:(token:string,mode:CounterMode)=>request<{mode:CounterMode}>(token,'/mode','PUT',{mode}),
  products:(token:string)=>request<{products:CounterProduct[]}>(token,'/products'),
  createProduct:(token:string,data:{name:string;aliases:string[];unit_name:string;price_paise:number;
    initial_stock_milli:number|null;reorder_point_milli:number|null;supplier_business_id:string|null})=>
    request<{product:CounterProduct}>(token,'/products','POST',data),
  updateProduct:(token:string,id:string,data:{name:string;aliases:string[];unit_name:string;
    price_paise:number;reorder_point_milli:number|null;supplier_business_id:string|null})=>
    request<{product:CounterProduct}>(token,`/products/${id}`,'PUT',data),
  adjustStock:(token:string,id:string,change_milli:number,note:string|null,operationId:string)=>
    request<{product:CounterProduct}>(token,`/products/${id}/stock`,'POST',
      {id:operationId,change_milli,note}),
  importWholesale:(token:string)=>request<{imported_count:number}>(token,'/products/import-wholesale','POST'),
  suppliers:(token:string)=>request<{suppliers:{id:string;name:string}[]}>(token,'/suppliers'),
  tradeContacts:(token:string)=>request<{contacts:CounterTradeContact[]}>(token,'/trade-contacts'),
  customers:(token:string)=>request<{customers:CounterCustomer[]}>(token,'/customers'),
  createCustomer:(token:string,name:string,phone:string|null)=>request<{customer:CounterCustomer}>(
    token,'/customers','POST',{name,phone}),
  customerPayment:(token:string,id:string,paymentId:string,amount_paise:number,note:string|null)=>
    request(token,`/customers/${id}/payments`,'POST',{id:paymentId,amount_paise,note}),
  sales:(token:string)=>request<{sales:CounterSale[]}>(token,'/sales'),
  checkout:(token:string,input:CounterSaleInput)=>request<{sale:CounterSale;products:CounterProduct[]}>(
    token,'/sales','POST',input),
  tradePayment:(token:string,id:string,paymentId:string,amount_paise:number)=>
    request(token,`/sales/${id}/payments`,'POST',{id:paymentId,amount_paise,note:null}),
  transcribe,receiptPdf,
  downloadReceipt:commerceApi.downloadPdf,
  shareReceipt:commerceApi.sharePdf,
  whatsappText:(phone:string,sale:CounterSale)=>Linking.openURL(`https://wa.me/91${phone}?text=${encodeURIComponent(
    `Receipt #${sale.receipt_number}\nTotal: ₹${(sale.total_paise/100).toFixed(2)}\nThank you for shopping with us.`)}`)
};
