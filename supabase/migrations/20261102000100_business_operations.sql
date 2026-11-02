-- Milestone 6: append-only payment, dispatch and stock records.
create table public.order_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  supplier_business_id uuid not null references public.businesses(id),
  idempotency_key uuid not null,
  kind text not null default 'payment' check (kind in ('payment','reversal')),
  amount_paise bigint not null check (amount_paise > 0),
  method text not null check (method in ('cash','upi','bank_transfer','card','cheque','other','legacy')),
  reference text check (reference is null or char_length(reference) <= 120),
  note text check (note is null or char_length(note) <= 500),
  received_at timestamptz not null,
  reversal_of uuid unique references public.order_payments(id),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(supplier_business_id,idempotency_key),
  check ((kind='payment' and reversal_of is null) or (kind='reversal' and reversal_of is not null))
);
create index order_payments_order_idx on public.order_payments(order_id,created_at);

-- Preserve amounts entered before the ledger existed; their original method is unknown.
insert into public.order_payments(order_id,supplier_business_id,idempotency_key,amount_paise,method,received_at,note)
select id,supplier_business_id,gen_random_uuid(),paid_paise,'legacy',coalesce(invoice_issued_at,confirmed_at,created_at),
  'Opening balance imported from the previous payment field'
from public.orders where paid_paise > 0;

create table public.order_dispatch_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  supplier_business_id uuid not null references public.businesses(id),
  idempotency_key uuid not null,
  status text not null check (status in ('packed','dispatched','delivered')),
  note text check (note is null or char_length(note) <= 500),
  occurred_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(supplier_business_id,idempotency_key)
);
create index order_dispatch_events_order_idx on public.order_dispatch_events(order_id,created_at);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id),
  supplier_business_id uuid not null references public.businesses(id),
  order_id uuid references public.orders(id),
  reason text not null check (reason in ('opening','order_confirmed','adjustment')),
  idempotency_key uuid,
  change_milli bigint not null,
  balance_milli bigint not null check (balance_milli >= 0),
  note text check (note is null or char_length(note) <= 500),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index stock_movements_idempotency_idx on public.stock_movements(supplier_business_id,idempotency_key)
  where idempotency_key is not null;
create index stock_movements_product_idx on public.stock_movements(product_id,created_at);
insert into public.stock_movements(product_id,supplier_business_id,reason,change_milli,balance_milli,note)
select id,supplier_business_id,'opening',stock_quantity_milli,stock_quantity_milli,
  'Opening stock balance at ledger migration'
from public.products where stock_quantity_milli is not null;

create table public.business_audit_log (
  id bigint generated always as identity primary key,
  supplier_business_id uuid not null references public.businesses(id),
  actor_id uuid references auth.users(id),
  entity_type text not null,
  entity_id uuid not null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index business_audit_log_business_idx on public.business_audit_log(supplier_business_id,created_at desc);

create or replace function public.prevent_business_ledger_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Ledger entries are append-only';
end;
$$;
create trigger payments_append_only before update or delete on public.order_payments
  for each row execute function public.prevent_business_ledger_change();
create trigger dispatch_append_only before update or delete on public.order_dispatch_events
  for each row execute function public.prevent_business_ledger_change();
create trigger stock_append_only before update or delete on public.stock_movements
  for each row execute function public.prevent_business_ledger_change();
create trigger audit_append_only before update or delete on public.business_audit_log
  for each row execute function public.prevent_business_ledger_change();

alter table public.order_payments enable row level security;
alter table public.order_dispatch_events enable row level security;
alter table public.stock_movements enable row level security;
alter table public.business_audit_log enable row level security;
create policy order_payments_supplier_read on public.order_payments for select to authenticated using (
  exists (select 1 from public.businesses b where b.id=supplier_business_id and b.owner_id=(select auth.uid()))
);
create policy order_payments_retailer_read on public.order_payments for select to authenticated using (
  exists (select 1 from public.orders o join public.businesses b on b.id=o.retailer_business_id
    where o.id=order_id and b.owner_id=(select auth.uid()))
);
create policy order_dispatch_supplier_read on public.order_dispatch_events for select to authenticated using (
  exists (select 1 from public.businesses b where b.id=supplier_business_id and b.owner_id=(select auth.uid()))
);
create policy order_dispatch_retailer_read on public.order_dispatch_events for select to authenticated using (
  exists (select 1 from public.orders o join public.businesses b on b.id=o.retailer_business_id
    where o.id=order_id and b.owner_id=(select auth.uid()))
);
create policy stock_movements_supplier_read on public.stock_movements for select to authenticated using (
  exists (select 1 from public.businesses b where b.id=supplier_business_id and b.owner_id=(select auth.uid()))
);
create policy business_audit_supplier_read on public.business_audit_log for select to authenticated using (
  exists (select 1 from public.businesses b where b.id=supplier_business_id and b.owner_id=(select auth.uid()))
);
grant select on public.order_payments,public.order_dispatch_events,public.stock_movements,public.business_audit_log to authenticated;
revoke insert,update,delete on public.order_payments,public.order_dispatch_events,public.stock_movements,public.business_audit_log from anon,authenticated;
