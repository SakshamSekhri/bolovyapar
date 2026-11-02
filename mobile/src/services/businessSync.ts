import { randomUUID } from 'expo-crypto';
import { businessStore, type PendingOperation } from './businessStore';
import { OperationApiError, operationsApi, type DispatchInput, type PaymentInput } from './operationsApi';

export function paymentOperation(userId:string,orderId:string,amount_paise:number,method:PaymentInput['method'],
  reference:string|null,note:string|null,receivedAt:string):PendingOperation {
  const id=randomUUID();
  return {id,userId,kind:'payment',orderId,attempts:0,lastError:null,retryAt:null,
    payload:{idempotency_key:id,amount_paise,method,reference,note,received_at:receivedAt} satisfies PaymentInput};
}
export function dispatchOperation(userId:string,orderId:string,status:DispatchInput['status'],note:string|null):PendingOperation {
  const id=randomUUID();
  return {id,userId,kind:'dispatch',orderId,attempts:0,lastError:null,retryAt:null,
    payload:{idempotency_key:id,status,note,occurred_at:new Date().toISOString()} satisfies DispatchInput};
}
function transient(error:unknown) {
  return error instanceof OperationApiError ? error.status>=500 :
    error instanceof Error && error.message !== 'Your session expired. Please sign in again.';
}
async function send(token:string,op:PendingOperation) {
  if(op.kind==='payment') await operationsApi.recordPayment(token,op.orderId,op.payload as PaymentInput);
  else await operationsApi.advanceDispatch(token,op.orderId,op.payload as DispatchInput);
}
export async function submitOrQueue(token:string,op:PendingOperation):Promise<'sent'|'queued'> {
  try {await send(token,op);return 'sent';}
  catch(error) {
    if(!transient(error)) throw error;
    await businessStore.queue(op);
    return 'queued';
  }
}
let flushing=false;
export async function flushBusinessQueue(token:string,userId:string) {
  if(flushing) return {sent:0,remaining:(await businessStore.pending(userId)).length};
  flushing=true;let sent=0;
  try {
    for(const op of await businessStore.pending(userId)) {
      if(op.lastError?.startsWith('Conflict:') || (op.retryAt && new Date(op.retryAt).getTime()>Date.now())) continue;
      try {await send(token,op);await businessStore.remove(userId,op.id);sent++;}
      catch(error) {
        const message=error instanceof Error?error.message:'Sync failed';
        await businessStore.retry(userId,op.id,transient(error)?message:`Conflict: ${message}`);
        if(transient(error)) break;
      }
    }
    return {sent,remaining:(await businessStore.pending(userId)).length};
  } finally {flushing=false;}
}
