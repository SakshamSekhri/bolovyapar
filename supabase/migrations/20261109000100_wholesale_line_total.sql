alter table public.order_lines
  add column line_total_paise bigint
  check (line_total_paise between 0 and 100000000000);
