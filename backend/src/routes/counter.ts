import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from '../database/pool.js';
import { calculateCounterLine } from '../services/counterBilling.js';
import { renderCounterReceiptPdf } from '../services/counterPdf.js';
import { SarvamSpeechProvider, transcribeWithFallback } from '../services/voice.js';
import { env } from '../config/env.js';

export const counterRouter = Router();
const uuid = z.uuid();
const amount = z.number().int().min(0).max(100000000000);
const milli = z.number().int().min(0).max(1000000000);
const productInput = z.object({ name: z.string().trim().min(1).max(160),
  aliases: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  unit_name: z.string().trim().min(1).max(40), price_paise: amount,
  reorder_point_milli: milli.nullable(), supplier_business_id: uuid.nullable() }).strict();
const customerInput = z.object({ name: z.string().trim().min(1).max(160),
  phone: z.string().regex(/^[0-9]{10}$/).nullable() }).strict();
const lineBase = { product_id: uuid.nullable(), product_name: z.string().trim().min(1).max(160),
  unit_name: z.string().trim().min(1).max(40), quantity_milli: milli.min(1),
  discount_bps: z.number().int().min(0).max(10000).default(0) };
const lineInput = z.union([
  z.object({ ...lineBase, price_basis: z.literal('per_unit'), rate_paise: amount }).strict(),
  z.object({ ...lineBase, price_basis: z.literal('line_total'), line_total_paise: amount }).strict()
]);
const saleInput = z.object({ id: uuid, payment_method: z.enum(['cash', 'credit']),
  customer_id: uuid.nullable(), retailer_contact_id: uuid.nullable(), expected_total_paise: amount,
  lines: z.array(lineInput).min(1).max(100) }).strict();
const stockInput = z.object({ id: uuid, change_milli: z.number().int().min(-1000000000).max(1000000000),
  note: z.string().trim().max(160).nullable() }).strict();
const paymentInput = z.object({ id: uuid, amount_paise: amount.min(1), note: z.string().trim().max(160).nullable() }).strict();
type ProductInput = z.infer<typeof productInput>;

class CounterError extends Error { constructor(public status: number, message: string) { super(message); } }
const userId = (response: Response) => response.locals.account.user.id as string;
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new CounterError(400, parsed.error.issues[0]?.message ?? 'Invalid input');
  return parsed.data;
}
function ready() { if (!pool) throw new CounterError(503, 'Database is not configured'); return pool; }
function handle(work: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response) => { void work(request, response).catch((cause: unknown) => {
    const error = cause as { code?: string; message?: string };
    const status = cause instanceof CounterError ? cause.status : error.code === '23505' ? 409 :
      error.code === '23514' || error.code === '23503' ? 400 : 500;
    response.status(status).json({ error: { code: status === 500 ? 'COUNTER_ERROR' : 'INVALID_REQUEST',
      message: status === 500 ? 'Could not complete the counter request' : error.message } });
  }); };
}
async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await ready().connect();
  try { await client.query('begin'); const result = await work(client); await client.query('commit'); return result; }
  catch (error) { await client.query('rollback'); throw error; }
  finally { client.release(); }
}
async function business(client: PoolClient, ownerId: string) {
  const result = await client.query<{ id: string; kind: 'supplier' | 'retailer'; name: string; preferred_mode: string }>(
    'select id,kind,name,preferred_mode from public.businesses where owner_id=$1', [ownerId]);
  if (!result.rows[0]) throw new CounterError(403, 'Business account required');
  return result.rows[0];
}
function numeric<T extends Record<string, unknown>>(row: T): T {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key,
    /(_paise|_milli|receipt_number)$/.test(key) && value !== null ? Number(value) : value])) as T;
}
async function linkedSupplier(client: PoolClient, businessId: string, supplierId: string | null) {
  if (!supplierId) return;
  const result = await client.query(`select 1 from public.retailer_links where retailer_business_id=$1
    and supplier_business_id=$2 and status='active'`, [businessId, supplierId]);
  if (!result.rows[0]) throw new CounterError(400, 'Choose a connected wholesale supplier');
}

counterRouter.get('/mode', handle(async (_request, response) => {
  const client = await ready().connect();
  try { const owner = await business(client, userId(response)); response.json({ mode: owner.preferred_mode }); }
  finally { client.release(); }
}));
counterRouter.put('/mode', handle(async (request, response) => {
  const { mode } = parse(z.object({ mode: z.enum(['wholesale', 'counter']) }).strict(), request.body);
  const result = await ready().query(`update public.businesses set preferred_mode=$2 where owner_id=$1
    returning preferred_mode`, [userId(response), mode]);
  if (!result.rows[0]) throw new CounterError(403, 'Business account required');
  response.json({ mode: result.rows[0].preferred_mode });
}));

counterRouter.get('/suppliers', handle(async (_request, response) => {
  const client = await ready().connect();
  try {
    const owner = await business(client, userId(response));
    const result = await client.query(`select b.id,b.name from public.retailer_links l
      join public.businesses b on b.id=l.supplier_business_id
      where l.retailer_business_id=$1 and l.status='active' order by b.name`, [owner.id]);
    response.json({ suppliers: result.rows });
  } finally { client.release(); }
}));

counterRouter.get('/trade-contacts', handle(async (_request, response) => {
  const client = await ready().connect();
  try {
    const owner = await business(client, userId(response));
    const result = owner.kind === 'supplier' ? await client.query(`select c.id,c.name,c.retailer_business_id
      from public.retailer_contacts c join public.retailer_links l
      on l.supplier_business_id=c.supplier_business_id and l.retailer_business_id=c.retailer_business_id
      where c.supplier_business_id=$1 and c.archived_at is null and l.status='active'
      order by c.name`, [owner.id]) : { rows: [] };
    response.json({ contacts: result.rows });
  } finally { client.release(); }
}));

counterRouter.get('/products', handle(async (_request, response) => {
  const client = await ready().connect();
  try {
    const owner = await business(client, userId(response));
    const result = await client.query(`select p.*,
      case when p.wholesale_product_unit_id is not null then
        wp.stock_quantity_milli*1000/u.stock_factor_milli else p.stock_quantity_milli end stock_quantity_milli,
      b.name supplier_name from public.counter_products p
      left join public.businesses b on b.id=p.supplier_business_id
      left join public.product_units u on u.id=p.wholesale_product_unit_id
      left join public.products wp on wp.id=u.product_id
      where p.business_id=$1 and p.archived_at is null
        and (p.wholesale_product_unit_id is null or (u.active and wp.archived_at is null))
      order by p.name limit 1000`, [owner.id]);
    response.json({ products: result.rows.map(numeric) });
  } finally { client.release(); }
}));

counterRouter.post('/products/import-wholesale', handle(async (_request, response) => {
  const products = await transaction(async (client) => {
    const owner = await business(client, userId(response));
    if (owner.kind !== 'supplier') throw new CounterError(403, 'Supplier account required');
    await client.query(`insert into public.counter_products
      (business_id,name,aliases,unit_name,price_paise,wholesale_product_unit_id)
      select $1,left(p.name,110)||' ('||u.unit_name||')',array[p.name],u.unit_name,
        u.standard_price_paise,u.id from public.products p
      join public.product_units u on u.product_id=p.id
      where p.supplier_business_id=$1 and p.archived_at is null and u.active
      on conflict do nothing`, [owner.id]);
    return (await client.query(`select id from public.counter_products where business_id=$1
      and wholesale_product_unit_id is not null and archived_at is null`, [owner.id])).rows;
  });
  response.json({ imported_count: products.length });
}));

counterRouter.post('/products', handle(async (request, response) => {
  const data = parse(productInput.extend({ initial_stock_milli: milli.nullable().default(null) }), request.body);
  const product = await transaction(async (client) => {
    const owner = await business(client, userId(response));
    await linkedSupplier(client, owner.id, data.supplier_business_id);
    const result = await client.query(`insert into public.counter_products
      (business_id,name,aliases,unit_name,price_paise,stock_quantity_milli,reorder_point_milli,supplier_business_id)
      values($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
    [owner.id,data.name,data.aliases,data.unit_name,data.price_paise,data.initial_stock_milli,
      data.reorder_point_milli,data.supplier_business_id]);
    const row = result.rows[0];
    if (data.initial_stock_milli !== null) await client.query(`insert into public.counter_stock_movements
      (business_id,product_id,change_milli,balance_milli,reason) values($1,$2,$3,$3,'opening')`,
    [owner.id,row.id,data.initial_stock_milli]);
    return row;
  });
  response.status(201).json({ product: numeric(product) });
}));

counterRouter.put('/products/:id', handle(async (request, response) => {
  const productId = parse(uuid, request.params.id), data: ProductInput = parse(productInput, request.body);
  const product = await transaction(async (client) => {
    const owner = await business(client, userId(response));
    await linkedSupplier(client, owner.id, data.supplier_business_id);
    const previous = await client.query('select wholesale_product_unit_id from public.counter_products where id=$1 and business_id=$2',
      [productId,owner.id]);
    if (previous.rows[0]?.wholesale_product_unit_id)
      throw new CounterError(400, 'Edit this product in the wholesale catalog');
    const result = await client.query(`update public.counter_products set name=$3,aliases=$4,unit_name=$5,
      price_paise=$6,reorder_point_milli=$7,supplier_business_id=$8,updated_at=now()
      where id=$1 and business_id=$2 and archived_at is null returning *`,
    [productId,owner.id,data.name,data.aliases,data.unit_name,data.price_paise,
      data.reorder_point_milli,data.supplier_business_id]);
    if (!result.rows[0]) throw new CounterError(404, 'Product not found');
    return result.rows[0];
  });
  response.json({ product: numeric(product) });
}));

counterRouter.post('/products/:id/stock', handle(async (request, response) => {
  const productId = parse(uuid, request.params.id), data = parse(stockInput, request.body);
  if (!data.change_milli) throw new CounterError(400, 'Enter a stock change');
  const product = await transaction(async (client) => {
    const owner = await business(client, userId(response));
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [data.id]);
    const previous = await client.query(`select product_id from public.counter_stock_movements where id=$1
      and business_id=$2`, [data.id, owner.id]);
    if (previous.rows[0]) {
      if (previous.rows[0].product_id !== productId) throw new CounterError(409, 'Stock key already used');
      return (await client.query('select * from public.counter_products where id=$1 and business_id=$2',
        [productId,owner.id])).rows[0];
    }
    const found = await client.query(`select * from public.counter_products where id=$1 and business_id=$2
      and archived_at is null for update`, [productId,owner.id]);
    if (!found.rows[0]) throw new CounterError(404, 'Product not found');
    if (found.rows[0].wholesale_product_unit_id)
      throw new CounterError(400, 'Adjust this product in the wholesale catalog');
    const balance = BigInt(found.rows[0].stock_quantity_milli ?? 0) + BigInt(data.change_milli);
    await client.query('update public.counter_products set stock_quantity_milli=$2,updated_at=now() where id=$1',
      [productId,String(balance)]);
    await client.query(`insert into public.counter_stock_movements
      (id,business_id,product_id,change_milli,balance_milli,reason,note)
      values($1,$2,$3,$4,$5,'adjustment',$6)`, [data.id,owner.id,productId,data.change_milli,String(balance),data.note]);
    return { ...found.rows[0], stock_quantity_milli: String(balance) };
  });
  response.json({ product: numeric(product) });
}));

counterRouter.get('/customers', handle(async (_request, response) => {
  const client = await ready().connect();
  try {
    const owner = await business(client, userId(response));
    const result = await client.query(`select c.id,c.name,c.phone,coalesce(sum(e.change_paise),0) balance_paise
      from public.counter_customers c left join public.counter_customer_entries e on e.customer_id=c.id
      where c.business_id=$1 group by c.id order by c.name limit 1000`, [owner.id]);
    response.json({ customers: result.rows.map(numeric) });
  } finally { client.release(); }
}));
counterRouter.post('/customers', handle(async (request, response) => {
  const data = parse(customerInput, request.body);
  const customer = await transaction(async (client) => {
    const owner = await business(client, userId(response));
    return (await client.query(`insert into public.counter_customers(business_id,name,phone)
      values($1,$2,$3) returning id,name,phone`, [owner.id,data.name,data.phone])).rows[0];
  });
  response.status(201).json({ customer: { ...customer, balance_paise: 0 } });
}));
counterRouter.post('/customers/:id/payments', handle(async (request, response) => {
  const customerId = parse(uuid, request.params.id), data = parse(paymentInput, request.body);
  const result = await transaction(async (client) => {
    const owner = await business(client, userId(response));
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [data.id]);
    const customer = await client.query('select id from public.counter_customers where id=$1 and business_id=$2 for update',
      [customerId,owner.id]);
    if (!customer.rows[0]) throw new CounterError(404, 'Customer not found');
    const existing = await client.query('select * from public.counter_customer_entries where id=$1 and business_id=$2',
      [data.id,owner.id]);
    if (existing.rows[0]) {
      if (existing.rows[0].customer_id !== customerId || Number(existing.rows[0].change_paise) !== -data.amount_paise)
        throw new CounterError(409, 'Payment key already used');
      return existing.rows[0];
    }
    const balance = await client.query('select coalesce(sum(change_paise),0) balance from public.counter_customer_entries where customer_id=$1',
      [customerId]);
    if (BigInt(balance.rows[0].balance) < BigInt(data.amount_paise)) throw new CounterError(409, 'Payment exceeds customer balance');
    return (await client.query(`insert into public.counter_customer_entries
      (id,business_id,customer_id,kind,change_paise,note) values($1,$2,$3,'payment',$4,$5) returning *`,
    [data.id,owner.id,customerId,-data.amount_paise,data.note])).rows[0];
  });
  response.status(201).json({ entry: numeric(result) });
}));

counterRouter.get('/sales', handle(async (_request, response) => {
  const client = await ready().connect();
  try {
    const owner = await business(client, userId(response));
    const result = await client.query(`select s.*,coalesce(c.name,t.name) customer_name from public.counter_sales s
      left join public.counter_customers c on c.id=s.customer_id
      left join public.retailer_contacts t on t.id=s.retailer_contact_id
      where s.business_id=$1 order by s.created_at desc limit 100`, [owner.id]);
    response.json({ sales: result.rows.map(numeric) });
  } finally { client.release(); }
}));

counterRouter.post('/sales/:id/payments', handle(async (request, response) => {
  const saleId = parse(uuid, request.params.id), data = parse(paymentInput, request.body);
  const payment = await transaction(async (client) => {
    const owner = await business(client, userId(response));
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [saleId]);
    const existing = await client.query('select * from public.counter_trade_payments where id=$1 and business_id=$2',
      [data.id,owner.id]);
    if (existing.rows[0]) {
      if (existing.rows[0].sale_id !== saleId || Number(existing.rows[0].amount_paise) !== data.amount_paise)
        throw new CounterError(409, 'Payment key already used');
      return existing.rows[0];
    }
    const sale = await client.query(`select id,total_paise from public.counter_sales where id=$1 and business_id=$2
      and payment_method='credit' and retailer_contact_id is not null for update`, [saleId,owner.id]);
    if (!sale.rows[0]) throw new CounterError(404, 'Trade credit sale not found');
    const paid = await client.query('select coalesce(sum(amount_paise),0) amount from public.counter_trade_payments where sale_id=$1',
      [saleId]);
    if (BigInt(paid.rows[0].amount)+BigInt(data.amount_paise)>BigInt(sale.rows[0].total_paise))
      throw new CounterError(409, 'Payment exceeds sale balance');
    return (await client.query(`insert into public.counter_trade_payments(id,business_id,sale_id,amount_paise)
      values($1,$2,$3,$4) returning *`, [data.id,owner.id,saleId,data.amount_paise])).rows[0];
  });
  response.status(201).json({ payment: numeric(payment) });
}));

counterRouter.post('/sales', handle(async (request, response) => {
  const data = parse(saleInput, request.body);
  const result = await transaction(async (client) => {
    const owner = await business(client, userId(response));
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [data.id]);
    const existing = await client.query('select * from public.counter_sales where id=$1', [data.id]);
    if (existing.rows[0]) {
      if (existing.rows[0].business_id !== owner.id) throw new CounterError(409, 'Sale ID already used');
      return { sale: existing.rows[0], products: [] };
    }
    if (data.customer_id && data.retailer_contact_id)
      throw new CounterError(400, 'Choose one buyer for this sale');
    if (data.payment_method === 'credit' && !data.customer_id && !data.retailer_contact_id)
      throw new CounterError(400, 'Choose a customer for a credit sale');
    if (data.payment_method === 'credit' && owner.kind === 'supplier' && !data.retailer_contact_id)
      throw new CounterError(400, 'Choose a connected retailer for supplier credit');
    if (data.payment_method === 'credit' && owner.kind === 'retailer' && !data.customer_id)
      throw new CounterError(400, 'Choose a customer for store khata');
    if (data.customer_id) {
      const customer = await client.query('select id from public.counter_customers where id=$1 and business_id=$2',
        [data.customer_id,owner.id]);
      if (!customer.rows[0]) throw new CounterError(400, 'Customer not found');
    }
    if (data.retailer_contact_id) {
      const contact = await client.query(`select c.id from public.retailer_contacts c
        join public.retailer_links l on l.supplier_business_id=c.supplier_business_id
          and l.retailer_business_id=c.retailer_business_id
        where c.id=$1 and c.supplier_business_id=$2 and c.archived_at is null and l.status='active'`,
      [data.retailer_contact_id,owner.id]);
      if (!contact.rows[0]) throw new CounterError(400, 'Connected retailer not found');
    }
    const productIds = [...new Set(data.lines.flatMap((line) => line.product_id ? [line.product_id] : []))].sort();
    const productRows = productIds.length ? await client.query(`select * from public.counter_products
      where business_id=$1 and id=any($2::uuid[]) and archived_at is null order by id for update`,
    [owner.id,productIds]) : { rows: [] };
    const products = new Map(productRows.rows.map((row) => [row.id as string,row]));
    const wholesaleUnits = [...new Set(productRows.rows.flatMap((row) => row.wholesale_product_unit_id
      ? [String(row.wholesale_product_unit_id)] : []))];
    const wholesaleRows = wholesaleUnits.length ? await client.query(`select u.id unit_id,u.product_id,
      u.stock_factor_milli,u.active,p.stock_quantity_milli,p.archived_at
      from public.product_units u join public.products p on p.id=u.product_id
      where u.id=any($1::uuid[]) and p.supplier_business_id=$2 order by p.id for update of p`,
    [wholesaleUnits,owner.id]) : { rows: [] };
    const wholesale = new Map(wholesaleRows.rows.map((row) => [row.unit_id as string,row]));
    const calculated = data.lines.map((line) => {
      const product = line.product_id ? products.get(line.product_id) : null;
      if (line.product_id && !product) throw new CounterError(400, 'A catalog product is unavailable');
      if (product?.wholesale_product_unit_id) {
        const source = wholesale.get(String(product.wholesale_product_unit_id));
        if (!source || !source.active || source.archived_at)
          throw new CounterError(400, 'A wholesale catalog unit is unavailable');
      }
      if (product && line.unit_name.toLocaleLowerCase('en-IN') !== String(product.unit_name).toLocaleLowerCase('en-IN'))
        throw new CounterError(400, `Check the unit for ${product.name}`);
      const bill = calculateCounterLine(line);
      return { ...line, product_name: product ? String(product.name) : line.product_name, bill };
    });
    const totals = calculated.reduce((sum,line) => ({
      subtotal_paise: sum.subtotal_paise+line.bill.gross_paise,
      discount_paise: sum.discount_paise+line.bill.discount_paise,
      total_paise: sum.total_paise+line.bill.total_paise
    }), { subtotal_paise: 0, discount_paise: 0, total_paise: 0 });
    if (totals.total_paise !== data.expected_total_paise)
      throw new CounterError(409, 'Bill total changed. Review before collecting payment');
    const number = await client.query(`insert into public.counter_receipt_counters(business_id,last_number)
      values($1,1) on conflict(business_id) do update
      set last_number=public.counter_receipt_counters.last_number+1 returning last_number`, [owner.id]);
    const sale = (await client.query(`insert into public.counter_sales
      (id,business_id,customer_id,retailer_contact_id,payment_method,receipt_number,
       subtotal_paise,discount_paise,total_paise)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`, [data.id,owner.id,data.customer_id,
      data.retailer_contact_id,data.payment_method,number.rows[0].last_number,totals.subtotal_paise,
      totals.discount_paise,totals.total_paise])).rows[0];
    const saleLines = calculated.map((line,position) => ({
      product_id:line.product_id,product_name:line.product_name,unit_name:line.unit_name,
      quantity_milli:line.quantity_milli,price_basis:line.price_basis,
      rate_paise:line.price_basis==='per_unit'?line.rate_paise:null,
      line_total_paise:line.price_basis==='line_total'?line.line_total_paise:null,
      discount_bps:line.discount_bps,gross_paise:line.bill.gross_paise,
      discount_paise:line.bill.discount_paise,total_paise:line.bill.total_paise,position
    }));
    await client.query(`insert into public.counter_sale_lines
      (sale_id,product_id,product_name,unit_name,quantity_milli,price_basis,rate_paise,line_total_paise,
       discount_bps,gross_paise,discount_paise,total_paise,position)
      select $1::uuid, item.product_id,item.product_name,item.unit_name,item.quantity_milli,
        item.price_basis,item.rate_paise,item.line_total_paise,item.discount_bps,item.gross_paise,
        item.discount_paise,item.total_paise,item.position
      from jsonb_to_recordset($2::jsonb) as item(product_id uuid,product_name text,unit_name text,
        quantity_milli bigint,price_basis text,rate_paise bigint,line_total_paise bigint,
        discount_bps integer,gross_paise bigint,discount_paise bigint,total_paise bigint,position integer)`,
    [sale.id,JSON.stringify(saleLines)]);
    const updatedProducts = [];
    const wholesaleRemoved = new Map<string,bigint>();
    for (const productId of productIds) {
      const product = products.get(productId)!;
      const removed = calculated.filter((line) => line.product_id === productId)
        .reduce((sum, line) => sum + BigInt(line.quantity_milli), 0n);
      if (product.wholesale_product_unit_id) {
        const source = wholesale.get(String(product.wholesale_product_unit_id))!;
        const required = (removed*BigInt(source.stock_factor_milli)+999n)/1000n;
        wholesaleRemoved.set(String(source.product_id),
          (wholesaleRemoved.get(String(source.product_id)) ?? 0n)+required);
        continue;
      }
      if (product.stock_quantity_milli === null) continue;
      const balance = BigInt(product.stock_quantity_milli) - removed;
      const updated = (await client.query(`update public.counter_products set stock_quantity_milli=$2,updated_at=now()
        where id=$1 returning *`, [productId,String(balance)])).rows[0];
      await client.query(`insert into public.counter_stock_movements
        (business_id,product_id,sale_id,change_milli,balance_milli,reason)
        values($1,$2,$3,$4,$5,'sale')`, [owner.id,productId,sale.id,String(-removed),String(balance)]);
      updatedProducts.push(updated);
    }
    for (const [wholesaleProductId, removed] of wholesaleRemoved) {
      const source = wholesaleRows.rows.find((row) => row.product_id === wholesaleProductId)!;
      if (source.stock_quantity_milli === null) continue;
      const balance = BigInt(source.stock_quantity_milli)-removed;
      if (balance < 0n) throw new CounterError(409, 'Not enough tracked wholesale stock for this counter sale');
      await client.query('update public.products set stock_quantity_milli=$2 where id=$1',
        [wholesaleProductId,String(balance)]);
      await client.query(`insert into public.stock_movements
        (product_id,supplier_business_id,counter_sale_id,reason,change_milli,balance_milli,created_by)
        values($1,$2,$3,'counter_sale',$4,$5,$6)`,
      [wholesaleProductId,owner.id,sale.id,String(-removed),String(balance),userId(response)]);
    }
    if (data.payment_method === 'credit' && data.customer_id) await client.query(`insert into public.counter_customer_entries
      (business_id,customer_id,sale_id,kind,change_paise)
      values($1,$2,$3,'credit_sale',$4)`, [owner.id,data.customer_id,sale.id,totals.total_paise]);
    return { sale, products: updatedProducts };
  });
  response.status(201).json({ sale: numeric(result.sale), products: result.products.map(numeric) });
}));

counterRouter.get('/sales/:id/pdf', handle(async (request, response) => {
  const saleId = parse(uuid, request.params.id);
  const client = await ready().connect();
  try {
    const owner = await business(client, userId(response));
    const sale = await client.query(`select s.*,coalesce(c.name,t.name) customer_name from public.counter_sales s
      left join public.counter_customers c on c.id=s.customer_id
      left join public.retailer_contacts t on t.id=s.retailer_contact_id
      where s.id=$1 and s.business_id=$2`, [saleId,owner.id]);
    if (!sale.rows[0]) throw new CounterError(404, 'Receipt not found');
    const lines = await client.query('select * from public.counter_sale_lines where sale_id=$1 order by position', [saleId]);
    const pdf = await renderCounterReceiptPdf(owner.name, numeric(sale.rows[0]), lines.rows.map(numeric));
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Disposition', `attachment; filename="receipt-${sale.rows[0].receipt_number}.pdf"`);
    response.send(Buffer.from(pdf));
  } finally { client.release(); }
}));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 1 } });
const allowed = new Set(['audio/wav','audio/x-wav','audio/wave','audio/mpeg','audio/mp3','audio/mp4',
  'audio/m4a','audio/x-m4a','audio/aac','audio/webm','audio/ogg','application/ogg']);
function validAudio(buffer: Buffer) {
  if (buffer.length < 12) return false;
  const head = buffer.toString('ascii',0,4);
  return head === 'RIFF' && buffer.toString('ascii',8,12) === 'WAVE' || head === 'OggS' || head === 'ID3' ||
    buffer.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])) ||
    buffer.toString('ascii',4,8) === 'ftyp' || buffer[0] === 0xff && (buffer[1]! & 0xe0) === 0xe0;
}
counterRouter.post('/transcribe', (request,response,next) => upload.single('audio')(request,response,(error) => {
  if (error) { response.status(400).json({ error: { code: 'INVALID_AUDIO', message: 'Audio is too large or invalid' } }); return; }
  next();
}), handle(async (request,response) => {
  if (request.body.consent !== 'true') throw new CounterError(400, 'Record only with consent');
  if (!request.file || !allowed.has(request.file.mimetype) || !validAudio(request.file.buffer))
    throw new CounterError(400, 'Upload a valid audio recording');
  const client = await ready().connect();
  let terms: string[];
  try {
    const owner = await business(client, userId(response));
    const result = await client.query('select name,aliases from public.counter_products where business_id=$1 and archived_at is null order by name limit 35',
      [owner.id]);
    terms = result.rows.flatMap((row) => [String(row.name),...(row.aliases as string[])]).slice(0,45);
  } finally { client.release(); }
  const started = Date.now();
  const sample = { buffer: request.file.buffer, mimeType: request.file.mimetype,
    filename: request.file.originalname.slice(0,100) || 'counter.m4a', source: 'memo' as const };
  let speech = await transcribeWithFallback(sample, terms);
  const quality = speech.quality;
  if (speech.provider.startsWith('groq:') && env.SARVAM_API_KEY && quality &&
    (quality.avgLogprob !== null && quality.avgLogprob < -0.8 ||
      quality.maxCompressionRatio !== null && quality.maxCompressionRatio > 2.4 ||
      quality.maxNoSpeechProb !== null && quality.maxNoSpeechProb > 0.65)) {
    try { speech = await new SarvamSpeechProvider().transcribe(sample, terms); }
    catch { /* Keep the first transcript available for manual correction. */ }
  }
  response.json({ transcript: speech.transcript, provider: speech.provider, elapsed_ms: Date.now()-started });
}));
