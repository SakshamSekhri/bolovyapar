-- Retail counter sales are separate from supplier wholesale orders.
-- Server routes own writes; signed-in businesses can read only their own counter data.

create table public.counter_products (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 160),
  aliases text[] not null default '{}',
  unit_name text not null check (char_length(trim(unit_name)) between 1 and 40),
  price_paise bigint not null check (price_paise between 0 and 100000000000),
  stock_quantity_milli bigint,
  reorder_point_milli bigint check (reorder_point_milli is null or reorder_point_milli >= 0),
  supplier_business_id uuid references public.businesses(id) on delete set null,
  wholesale_product_unit_id uuid references public.product_units(id),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (coalesce(array_length(aliases, 1), 0) <= 20)
);
create index counter_products_owner_name_idx on public.counter_products(business_id, lower(name));
create unique index counter_products_active_name_key on public.counter_products(business_id, lower(name))
  where archived_at is null;
create unique index counter_products_wholesale_unit_key on public.counter_products(wholesale_product_unit_id)
  where wholesale_product_unit_id is not null;

create table public.counter_customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 160),
  phone text check (phone is null or phone ~ '^[0-9]{10}$'),
  created_at timestamptz not null default now(),
  unique (id, business_id)
);
create index counter_customers_owner_name_idx on public.counter_customers(business_id, lower(name));

create table public.counter_receipt_counters (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  last_number bigint not null check (last_number > 0)
);

create table public.counter_sales (
  id uuid primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid,
  retailer_contact_id uuid references public.retailer_contacts(id),
  payment_method text not null check (payment_method in ('cash', 'credit')),
  receipt_number bigint not null check (receipt_number > 0),
  subtotal_paise bigint not null check (subtotal_paise >= 0),
  discount_paise bigint not null check (discount_paise >= 0),
  total_paise bigint not null check (total_paise >= 0),
  created_at timestamptz not null default now(),
  foreign key (customer_id, business_id) references public.counter_customers(id, business_id),
  check (payment_method <> 'credit' or num_nonnulls(customer_id, retailer_contact_id) = 1),
  unique (business_id, receipt_number)
);
create index counter_sales_owner_created_idx on public.counter_sales(business_id, created_at desc);

alter table public.stock_movements add column counter_sale_id uuid references public.counter_sales(id);
alter table public.stock_movements drop constraint if exists stock_movements_reason_check;
alter table public.stock_movements add constraint stock_movements_reason_check
  check (reason in ('opening','order_confirmed','adjustment','counter_sale'));

create table public.counter_sale_lines (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.counter_sales(id) on delete cascade,
  product_id uuid references public.counter_products(id),
  product_name text not null check (char_length(trim(product_name)) between 1 and 160),
  unit_name text not null check (char_length(trim(unit_name)) between 1 and 40),
  quantity_milli bigint not null check (quantity_milli between 1 and 1000000000),
  price_basis text not null check (price_basis in ('per_unit','line_total')),
  rate_paise bigint check (rate_paise between 0 and 100000000000),
  line_total_paise bigint check (line_total_paise between 0 and 100000000000),
  discount_bps integer not null check (discount_bps between 0 and 10000),
  gross_paise bigint not null check (gross_paise >= 0),
  discount_paise bigint not null check (discount_paise >= 0),
  total_paise bigint not null check (total_paise >= 0),
  position integer not null check (position >= 0),
  check ((price_basis = 'per_unit' and rate_paise is not null and line_total_paise is null)
    or (price_basis = 'line_total' and line_total_paise is not null and rate_paise is null)),
  unique (sale_id, position)
);

create table public.counter_stock_movements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid not null references public.counter_products(id),
  sale_id uuid references public.counter_sales(id),
  change_milli bigint not null,
  balance_milli bigint not null,
  reason text not null check (reason in ('opening', 'adjustment', 'sale')),
  note text check (note is null or char_length(note) <= 160),
  created_at timestamptz not null default now(),
  unique (sale_id, product_id)
);
create index counter_stock_product_idx on public.counter_stock_movements(product_id, created_at desc);

create table public.counter_customer_entries (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid not null,
  sale_id uuid unique references public.counter_sales(id),
  kind text not null check (kind in ('credit_sale', 'payment')),
  change_paise bigint not null check (change_paise <> 0),
  note text,
  created_at timestamptz not null default now(),
  foreign key (customer_id, business_id) references public.counter_customers(id, business_id)
);
create index counter_customer_entries_customer_idx on public.counter_customer_entries(customer_id, created_at desc);

create table public.counter_trade_payments (
  id uuid primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  sale_id uuid not null references public.counter_sales(id),
  amount_paise bigint not null check (amount_paise > 0),
  created_at timestamptz not null default now()
);
create index counter_trade_payments_sale_idx on public.counter_trade_payments(sale_id);

alter table public.businesses add column preferred_mode text not null default 'wholesale'
  check (preferred_mode in ('wholesale', 'counter'));

alter table public.voice_calls add column initiator_kind text not null default 'supplier'
  check (initiator_kind in ('supplier', 'retailer'));

do $$
declare item text;
begin
  foreach item in array array['counter_products', 'counter_customers', 'counter_receipt_counters',
    'counter_sales', 'counter_sale_lines', 'counter_stock_movements', 'counter_customer_entries',
    'counter_trade_payments'] loop
    execute format('alter table public.%I enable row level security', item);
  end loop;
end $$;

create policy counter_products_owner_read on public.counter_products for select to authenticated using (
  exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));
create policy counter_customers_owner_read on public.counter_customers for select to authenticated using (
  exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));
create policy counter_counters_owner_read on public.counter_receipt_counters for select to authenticated using (
  exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));
create policy counter_sales_owner_read on public.counter_sales for select to authenticated using (
  exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));
create policy counter_lines_owner_read on public.counter_sale_lines for select to authenticated using (
  exists (select 1 from public.counter_sales s join public.businesses b on b.id = s.business_id
    where s.id = sale_id and b.owner_id = (select auth.uid())));
create policy counter_stock_owner_read on public.counter_stock_movements for select to authenticated using (
  exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));
create policy counter_entries_owner_read on public.counter_customer_entries for select to authenticated using (
  exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));
create policy counter_trade_payments_owner_read on public.counter_trade_payments for select to authenticated using (
  exists (select 1 from public.businesses b where b.id = business_id and b.owner_id = (select auth.uid())));

grant select on public.counter_products, public.counter_customers, public.counter_receipt_counters,
  public.counter_sales, public.counter_sale_lines, public.counter_stock_movements,
  public.counter_customer_entries, public.counter_trade_payments to authenticated;
revoke insert, update, delete on public.counter_products, public.counter_customers,
  public.counter_receipt_counters, public.counter_sales, public.counter_sale_lines,
  public.counter_stock_movements, public.counter_customer_entries,
  public.counter_trade_payments from anon, authenticated;
