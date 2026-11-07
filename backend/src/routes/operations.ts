import { Router, type Request, type Response } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from '../database/pool.js';
import { nextDispatch, paymentSummary, type DispatchStatus } from '../services/businessRules.js';

export const operationsRouter = Router();
const uuid = z.uuid();
const paymentInput = z.object({ idempotency_key: uuid, amount_paise: z.number().int().min(1).max(100000000000),
  method: z.enum(['cash','upi','bank_transfer','card','cheque','other']),
  reference: z.string().trim().max(120).nullable().optional(), note: z.string().trim().max(500).nullable().optional(),
  received_at: z.iso.datetime({ offset: true }).optional() }).strict();
const dispatchInput = z.object({ idempotency_key: uuid, status: z.enum(['packed','dispatched','delivered']),
  note: z.string().trim().max(500).nullable().optional(), occurred_at: z.iso.datetime({ offset: true }).optional() }).strict();
const adjustmentInput = z.object({ idempotency_key: uuid, change_milli: z.number().int().min(-100000000000).max(100000000000).refine((n) => n !== 0),
  note: z.string().trim().min(1).max(500) }).strict();

class OperationError extends Error { constructor(public status: number, message: string) { super(message); } }
function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new OperationError(400, result.error.issues[0]?.message ?? 'Invalid request');
  return result.data;
}
function handle(work: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response) => { void work(request, response).catch((cause: unknown) => {
    const status = cause instanceof OperationError ? cause.status : 500;
    response.status(status).json({ error: { code: 'BUSINESS_OPERATION_FAILED',
      message: cause instanceof OperationError ? cause.message : 'Could not complete the business operation' } });
  }); };
}
function db() { if (!pool) throw new OperationError(503, 'Database unavailable'); return pool; }
function actor(response: Response) { return response.locals.account.user.id as string; }
async function tx<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try { await client.query('begin'); const value = await work(client); await client.query('commit'); return value; }
  catch (error) { await client.query('rollback'); throw error; }
  finally { client.release(); }
}
async function supplier(client: PoolClient, userId: string) {
  const result = await client.query<{ id: string }>("select id from public.businesses where owner_id=$1 and kind='supplier'", [userId]);
  if (!result.rows[0]) throw new OperationError(403, 'Supplier account required');
  return result.rows[0].id;
}
async function lockKey(client:PoolClient,businessId:string,key:string) {
  await client.query('select pg_advisory_xact_lock(hashtext($1))',[`${businessId}:${key}`]);
}
async function ownedOrder(client: PoolClient, orderId: string, businessId: string) {
  const result = await client.query<{ id: string; status: string; total_paise: string; paid_paise: string; retailer_contact_id: string }>(
    'select id,status,total_paise,paid_paise,retailer_contact_id from public.orders where id=$1 and supplier_business_id=$2 for update',
    [orderId,businessId]);
  if (!result.rows[0]) throw new OperationError(404, 'Order not found');
  return result.rows[0];
}
async function audit(client: PoolClient, businessId: string, userId: string, entity: string, entityId: string, action: string,
  details: object) {
  await client.query(`insert into public.business_audit_log(supplier_business_id,actor_id,entity_type,entity_id,action,details)
    values($1,$2,$3,$4,$5,$6)`, [businessId,userId,entity,entityId,action,details]);
}
async function balance(client: PoolClient, orderId: string) {
  const result = await client.query<{ paid: string }>(`select coalesce(sum(case when kind='payment' then amount_paise else -amount_paise end),0) paid
    from public.order_payments where order_id=$1`, [orderId]);
  return BigInt(result.rows[0]?.paid ?? '0');
}
async function updatePaymentStatus(client: PoolClient, orderId: string, total: bigint) {
  const paid = await balance(client, orderId);
  let summary:ReturnType<typeof paymentSummary>;
  try {summary=paymentSummary(total,paid);} catch {throw new OperationError(409,'Payment would exceed the outstanding amount');}
  await client.query('update public.orders set paid_paise=$2,payment_status=$3 where id=$1',
    [orderId,String(paid),summary.payment_status]);
  return summary;
}

// Dashboard totals come from the database, not the 300-row history page.
operationsRouter.get('/dashboard', handle(async (_request,response) => {
  const client=await db().connect();
  try {
    const viewer=await client.query<{id:string;kind:'supplier'|'retailer'}>(
      'select id,kind from public.businesses where owner_id=$1',[actor(response)]);
    const business=viewer.rows[0];
    if(!business) throw new OperationError(403,'Business account required');
    const accessible=business.kind==='supplier' ? 'o.supplier_business_id=$1' : `o.retailer_business_id=$1 and o.status<>'draft'
      and exists(select 1 from public.retailer_links l where l.supplier_business_id=o.supplier_business_id
        and l.retailer_business_id=$1 and l.status='active')`;
    const [metrics,recent]=await Promise.all([
      client.query(`select
        count(*) filter(where (o.created_at at time zone 'Asia/Kolkata')::date=(now() at time zone 'Asia/Kolkata')::date)::integer orders_today,
        count(*) filter(where o.status='draft')::integer pending_confirmations,
        count(*) filter(where o.status='invoiced')::integer invoices_issued,
        count(*) filter(where o.status<>'draft')::integer confirmed_orders,
        coalesce(sum(o.total_paise) filter(where o.status<>'draft' and
          (o.confirmed_at at time zone 'Asia/Kolkata')::date=(now() at time zone 'Asia/Kolkata')::date),0) sales_today_paise,
        coalesce(sum(o.total_paise) filter(where o.status<>'draft' and o.confirmed_at>=now()-interval '30 days'),0) sales_30d_paise,
        coalesce(sum(o.total_paise-o.paid_paise) filter(where o.status<>'draft'),0) outstanding_paise,
        count(*) filter(where o.status<>'draft' and o.payment_status<>'paid')::integer orders_with_balance
        from public.orders o where ${accessible}`,[business.id]),
      client.query(`select o.id,o.status,o.payment_status,o.total_paise,o.paid_paise,o.invoice_number,o.created_at,
        c.name retailer_name,b.name supplier_name from public.orders o
        join public.retailer_contacts c on c.id=o.retailer_contact_id
        join public.businesses b on b.id=o.supplier_business_id
        where ${accessible} order by o.created_at desc,o.id desc limit 5`,[business.id])
    ]);
    const data=metrics.rows[0];
    const counts=business.kind==='supplier' ? await client.query(`select
      (select count(*)::integer from public.products where supplier_business_id=$1 and archived_at is null) catalog_count,
      (select count(*)::integer from public.retailer_contacts where supplier_business_id=$1 and archived_at is null) retailer_count,
      (select count(*)::integer from public.bill_deliveries d join public.orders o on o.id=d.order_id
        where o.supplier_business_id=$1) bills_sent`,[business.id])
      : await client.query(`select
        (select count(*)::integer from public.bill_deliveries d where d.recipient_retailer_business_id=$1
          and exists(select 1 from public.orders o join public.retailer_links l
            on l.supplier_business_id=o.supplier_business_id and l.retailer_business_id=$1 and l.status='active'
            where o.id=d.order_id)) bills_received,
        (select count(*)::integer from public.retailer_links where retailer_business_id=$1 and status='active') supplier_count`,[business.id]);
    const topRetailers=business.kind==='supplier' ? await client.query(`select c.id,c.name,
      coalesce(sum(o.total_paise-o.paid_paise) filter(where o.status<>'draft'),0) outstanding_paise
      from public.retailer_contacts c left join public.orders o on o.retailer_contact_id=c.id
        and o.supplier_business_id=c.supplier_business_id
      where c.supplier_business_id=$1 group by c.id,c.name
      having coalesce(sum(o.total_paise-o.paid_paise) filter(where o.status<>'draft'),0)>0
      order by outstanding_paise desc,c.name limit 3`,[business.id]) : {rows:[]};
    const recentBills=business.kind==='retailer' ? await client.query(`select d.id,d.order_id,d.document_kind,d.sent_at,
      o.total_paise,o.invoice_number,b.name supplier_name,c.name billed_to_name
      from public.bill_deliveries d join public.orders o on o.id=d.order_id
      join public.businesses b on b.id=o.supplier_business_id
      join public.retailer_contacts c on c.id=o.retailer_contact_id
      where d.recipient_retailer_business_id=$1 and exists(select 1 from public.retailer_links l
        where l.supplier_business_id=o.supplier_business_id and l.retailer_business_id=$1 and l.status='active')
      order by d.sent_at desc,d.id desc limit 3`,[business.id]) : {rows:[]};
    response.json({kind:business.kind,metrics:{...data,...counts.rows[0],
      sales_today_paise:Number(data.sales_today_paise),sales_30d_paise:Number(data.sales_30d_paise),
      outstanding_paise:Number(data.outstanding_paise)},
      recent_orders:recent.rows.map((row)=>({...row,total_paise:Number(row.total_paise),paid_paise:Number(row.paid_paise)})),
      top_retailers:topRetailers.rows.map((row)=>({...row,outstanding_paise:Number(row.outstanding_paise)})),
      recent_bills:recentBills.rows.map((row)=>({...row,total_paise:Number(row.total_paise)}))});
  } finally {client.release();}
}));

operationsRouter.get('/orders/:id/payments', handle(async (request,response) => {
  const orderId = parse(uuid,request.params.id), client = await db().connect();
  try {
    const businessId = await supplier(client,actor(response));
    const order = await client.query('select id,total_paise from public.orders where id=$1 and supplier_business_id=$2', [orderId,businessId]);
    if (!order.rows[0]) throw new OperationError(404,'Order not found');
    const entries = await client.query(`select id,kind,amount_paise,method,reference,note,received_at,reversal_of,created_at
      from public.order_payments where order_id=$1 order by created_at,id`, [orderId]);
    response.json({ payments: entries.rows.map((row) => ({ ...row, amount_paise: Number(row.amount_paise) })),
      outstanding_paise: Number(BigInt(order.rows[0].total_paise)-await balance(client,orderId)) });
  } finally { client.release(); }
}));

operationsRouter.post('/orders/:id/payments', handle(async (request,response) => {
  const orderId = parse(uuid,request.params.id), data = parse(paymentInput,request.body), userId=actor(response);
  const result = await tx(async (client) => {
    const businessId = await supplier(client,userId);
    await lockKey(client,businessId,data.idempotency_key);
    const order = await ownedOrder(client,orderId,businessId);
    if (order.status === 'draft') throw new OperationError(409,'Confirm the order before recording payment');
    const previous = await client.query(`select id,order_id,kind,amount_paise,method,reference,note,received_at
      from public.order_payments where supplier_business_id=$1 and idempotency_key=$2`, [businessId,data.idempotency_key]);
    if (previous.rows[0]) {
      const p=previous.rows[0];
      if (p.order_id!==orderId || p.kind!=='payment' || Number(p.amount_paise)!==data.amount_paise || p.method!==data.method ||
          (p.reference ?? null)!==(data.reference ?? null) || (p.note ?? null)!==(data.note ?? null) ||
          (data.received_at && new Date(p.received_at).getTime()!==new Date(data.received_at).getTime()))
        throw new OperationError(409,'This payment key was already used for different details');
      return { payment_id:p.id,duplicate:true,...await updatePaymentStatus(client,orderId,BigInt(order.total_paise)) };
    }
    if (await balance(client,orderId)+BigInt(data.amount_paise)>BigInt(order.total_paise))
      throw new OperationError(409,'Payment exceeds outstanding balance');
    const inserted = await client.query<{ id: string }>(`insert into public.order_payments
      (order_id,supplier_business_id,idempotency_key,amount_paise,method,reference,note,received_at,created_by)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [orderId,businessId,data.idempotency_key,data.amount_paise,data.method,data.reference ?? null,data.note ?? null,
        data.received_at ?? new Date(),userId]);
    await audit(client,businessId,userId,'payment',inserted.rows[0]!.id,'recorded',{order_id:orderId,amount_paise:data.amount_paise});
    return { payment_id:inserted.rows[0]!.id,duplicate:false,...await updatePaymentStatus(client,orderId,BigInt(order.total_paise)) };
  });
  response.status(result.duplicate?200:201).json(result);
}));

operationsRouter.post('/orders/:id/payments/:paymentId/reverse', handle(async (request,response) => {
  const orderId=parse(uuid,request.params.id), paymentId=parse(uuid,request.params.paymentId);
  const data=parse(z.object({ idempotency_key:uuid, note:z.string().trim().min(1).max(500) }).strict(),request.body);
  const userId=actor(response);
  const result=await tx(async(client)=>{
    const businessId=await supplier(client,userId);
    await lockKey(client,businessId,data.idempotency_key);
    const order=await ownedOrder(client,orderId,businessId);
    const original=await client.query<{ amount_paise:string; method:string }>(`select amount_paise,method from public.order_payments
      where id=$1 and order_id=$2 and kind='payment'`,[paymentId,orderId]);
    if(!original.rows[0]) throw new OperationError(404,'Payment not found');
    const existing=await client.query<{ id:string; reversal_of:string; note:string }>(`select id,reversal_of,note from public.order_payments
      where supplier_business_id=$1 and idempotency_key=$2`,[businessId,data.idempotency_key]);
    if(existing.rows[0]) {
      if(existing.rows[0].reversal_of!==paymentId || existing.rows[0].note!==data.note)
        throw new OperationError(409,'This reversal key was already used');
      return { reversal_id:existing.rows[0].id,duplicate:true,...await updatePaymentStatus(client,orderId,BigInt(order.total_paise)) };
    }
    const reversed=await client.query('select id from public.order_payments where reversal_of=$1',[paymentId]);
    if(reversed.rows[0]) throw new OperationError(409,'This payment has already been reversed');
    const inserted=await client.query<{ id:string }>(`insert into public.order_payments
      (order_id,supplier_business_id,idempotency_key,kind,amount_paise,method,note,received_at,reversal_of,created_by)
      values($1,$2,$3,'reversal',$4,$5,$6,now(),$7,$8) returning id`,
      [orderId,businessId,data.idempotency_key,original.rows[0].amount_paise,original.rows[0].method,data.note,paymentId,userId]);
    await audit(client,businessId,userId,'payment',inserted.rows[0]!.id,'reversed',{order_id:orderId,reversal_of:paymentId});
    return { reversal_id:inserted.rows[0]!.id,duplicate:false,...await updatePaymentStatus(client,orderId,BigInt(order.total_paise)) };
  });
  response.status(result.duplicate?200:201).json(result);
}));

operationsRouter.get('/orders/:id/dispatch', handle(async(request,response)=>{
  const orderId=parse(uuid,request.params.id),client=await db().connect();
  try {
    const userId=actor(response);
    const access=await client.query(`select o.id from public.orders o join public.businesses s on s.id=o.supplier_business_id
      left join public.businesses r on r.id=o.retailer_business_id where o.id=$1 and
      (s.owner_id=$2 or (r.owner_id=$2 and o.status<>'draft'))`,[orderId,userId]);
    if(!access.rows[0]) throw new OperationError(404,'Order not found');
    const events=await client.query(`select id,status,note,occurred_at,created_at from public.order_dispatch_events
      where order_id=$1 order by created_at,id`,[orderId]);
    response.json({ status:events.rows.at(-1)?.status ?? 'pending',events:events.rows });
  } finally {client.release();}
}));

operationsRouter.post('/orders/:id/dispatch', handle(async(request,response)=>{
  const orderId=parse(uuid,request.params.id),data=parse(dispatchInput,request.body),userId=actor(response);
  const result=await tx(async(client)=>{
    const businessId=await supplier(client,userId);
    await lockKey(client,businessId,data.idempotency_key);
    const order=await ownedOrder(client,orderId,businessId);
    if(order.status==='draft') throw new OperationError(409,'Confirm the order before dispatch');
    const previous=await client.query<{id:string;order_id:string;status:string;note:string;occurred_at:Date}>(
      `select id,order_id,status,note,occurred_at from public.order_dispatch_events
       where supplier_business_id=$1 and idempotency_key=$2`,[businessId,data.idempotency_key]);
    if(previous.rows[0]) {
      const p=previous.rows[0];
      if(p.order_id!==orderId || p.status!==data.status || (p.note??null)!==(data.note??null) ||
        (data.occurred_at && new Date(p.occurred_at).getTime()!==new Date(data.occurred_at).getTime()))
        throw new OperationError(409,'This dispatch key was already used for different details');
      return { event_id:p.id,status:p.status,duplicate:true };
    }
    const latest=await client.query<{status:string}>(`select status from public.order_dispatch_events where order_id=$1
      order by created_at desc,id desc limit 1`,[orderId]);
    const current=(latest.rows[0]?.status ?? 'pending') as DispatchStatus;
    const next=nextDispatch(current);
    if(next!==data.status) throw new OperationError(409,`Mark the order ${next ?? 'complete'} next`);
    const inserted=await client.query<{id:string}>(`insert into public.order_dispatch_events
      (order_id,supplier_business_id,idempotency_key,status,note,occurred_at,created_by)
      values($1,$2,$3,$4,$5,$6,$7) returning id`,[orderId,businessId,data.idempotency_key,data.status,
        data.note??null,data.occurred_at??new Date(),userId]);
    await audit(client,businessId,userId,'dispatch',inserted.rows[0]!.id,data.status,{order_id:orderId});
    return {event_id:inserted.rows[0]!.id,status:data.status,duplicate:false};
  });
  response.status(result.duplicate?200:201).json(result);
}));

operationsRouter.get('/ledger', handle(async(request,response)=>{
  const client=await db().connect();
  try {
    const businessId=await supplier(client,actor(response));
    const result=await client.query(`select c.id retailer_contact_id,c.name retailer_name,
      (coalesce(o.order_count,0)+coalesce(s.sale_count,0))::integer order_count,
      coalesce(o.billed,0)+coalesce(s.billed,0) billed_paise,
      coalesce(o.paid,0)+coalesce(s.paid,0) paid_paise,
      coalesce(o.billed-o.paid,0)+coalesce(s.billed-s.paid,0) outstanding_paise
      from public.retailer_contacts c
      left join lateral (select count(*) order_count,coalesce(sum(total_paise),0) billed,
        coalesce(sum(paid_paise),0) paid from public.orders
        where retailer_contact_id=c.id and supplier_business_id=c.supplier_business_id
          and status<>'draft') o on true
      left join lateral (select count(*) sale_count,coalesce(sum(cs.total_paise),0) billed,
        coalesce(sum(cp.paid),0) paid from public.counter_sales cs
        left join lateral (select coalesce(sum(amount_paise),0) paid from public.counter_trade_payments
          where sale_id=cs.id) cp on true
        where cs.retailer_contact_id=c.id and cs.business_id=c.supplier_business_id
          and cs.payment_method='credit') s on true
      where c.supplier_business_id=$1 order by c.name`,[businessId]);
    response.json({retailers:result.rows.map((row)=>({...row,billed_paise:Number(row.billed_paise),
      paid_paise:Number(row.paid_paise),outstanding_paise:Number(row.outstanding_paise)}))});
  } finally {client.release();}
}));

operationsRouter.get('/products/:id/stock', handle(async(request,response)=>{
  const productId=parse(uuid,request.params.id),client=await db().connect();
  try {
    const businessId=await supplier(client,actor(response));
    const product=await client.query('select id,stock_quantity_milli from public.products where id=$1 and supplier_business_id=$2',
      [productId,businessId]);
    if(!product.rows[0]) throw new OperationError(404,'Product not found');
    const movements=await client.query(`select id,order_id,reason,change_milli,balance_milli,note,created_at
      from public.stock_movements where product_id=$1 order by created_at desc,id desc limit 100`,[productId]);
    response.json({stock_quantity_milli:product.rows[0].stock_quantity_milli===null?null:Number(product.rows[0].stock_quantity_milli),
      movements:movements.rows.map((row)=>({...row,change_milli:Number(row.change_milli),balance_milli:Number(row.balance_milli)}))});
  } finally {client.release();}
}));

operationsRouter.post('/products/:id/stock', handle(async(request,response)=>{
  const productId=parse(uuid,request.params.id),data=parse(adjustmentInput,request.body),userId=actor(response);
  const result=await tx(async(client)=>{
    const businessId=await supplier(client,userId);
    await lockKey(client,businessId,data.idempotency_key);
    const product=await client.query<{stock_quantity_milli:string|null}>(`select stock_quantity_milli from public.products
      where id=$1 and supplier_business_id=$2 for update`,[productId,businessId]);
    if(!product.rows[0]) throw new OperationError(404,'Product not found');
    if(product.rows[0].stock_quantity_milli===null) throw new OperationError(409,'Enable stock tracking for this product first');
    const previous=await client.query<{id:string;product_id:string;change_milli:string;note:string;balance_milli:string}>(
      `select id,product_id,change_milli,note,balance_milli from public.stock_movements where supplier_business_id=$1 and idempotency_key=$2`,
      [businessId,data.idempotency_key]);
    if(previous.rows[0]) {
      if(previous.rows[0].product_id!==productId || Number(previous.rows[0].change_milli)!==data.change_milli ||
          previous.rows[0].note!==data.note)
        throw new OperationError(409,'This stock key was already used for different details');
      return {movement_id:previous.rows[0].id,balance_milli:Number(previous.rows[0].balance_milli),duplicate:true};
    }
    const balance=BigInt(product.rows[0].stock_quantity_milli)+BigInt(data.change_milli);
    if(balance<0n) throw new OperationError(409,'Stock cannot be negative');
    await client.query('update public.products set stock_quantity_milli=$2 where id=$1',[productId,String(balance)]);
    const inserted=await client.query<{id:string}>(`insert into public.stock_movements
      (product_id,supplier_business_id,idempotency_key,reason,change_milli,balance_milli,note,created_by)
      values($1,$2,$3,'adjustment',$4,$5,$6,$7) returning id`,
      [productId,businessId,data.idempotency_key,data.change_milli,String(balance),data.note,userId]);
    await audit(client,businessId,userId,'stock_movement',inserted.rows[0]!.id,'adjusted',
      {product_id:productId,change_milli:data.change_milli});
    return {movement_id:inserted.rows[0]!.id,balance_milli:Number(balance),duplicate:false};
  });
  response.status(result.duplicate?200:201).json(result);
}));
