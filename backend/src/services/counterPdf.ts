import { readFileSync } from 'node:fs';
import 'regenerator-runtime/runtime.js';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { displayQuantity } from './displayQuantity.js';

type Row = Record<string, unknown>;
const clean = (value: unknown) => String(value ?? '').replace(/[^\x20-\x7e\u0900-\u097f]/g, ' ')
  .replace(/\s+/g, ' ').trim();
const money = (paise: unknown) => `Rs ${(Number(paise) / 100).toLocaleString('en-IN',
  { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function renderCounterReceiptPdf(businessName: string, sale: Row, lines: Row[]): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  const hindi = await document.embedFont(readFileSync(new URL('../../assets/fonts/NotoSansDevanagariUI-Regular.ttf', import.meta.url)),
    { subset: true });
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1,0.17,0.16), muted = rgb(0.36,0.42,0.4), green = rgb(0.03,0.34,0.28);
  let page: PDFPage = document.addPage([300,600]);
  let y = 566;
  function text(value: unknown, x: number, baseline: number, size = 10, face: PDFFont = regular,
    color = ink) {
    let cursor = x;
    for (const part of clean(value).match(/[\u0900-\u097f]+|[^\u0900-\u097f]+/g) ?? []) {
      const font = /[\u0900-\u097f]/.test(part) ? hindi : face;
      page.drawText(part, { x: cursor, y: baseline, size, font, color });
      cursor += font.widthOfTextAtSize(part,size);
    }
  }
  function right(value: unknown, edge: number, baseline: number, size = 9, face: PDFFont = regular) {
    const printed = clean(value);
    text(printed, edge-face.widthOfTextAtSize(printed,size),baseline,size,face);
  }
  function rule(at: number) { page.drawLine({ start: { x: 20,y: at }, end: { x: 280,y: at },
    thickness: 0.6, color: muted }); }
  function header(continuation = false) {
    text(businessName,20,y,16,bold,green); y-=22;
    text(continuation ? 'RETAIL RECEIPT (continued)' : 'RETAIL RECEIPT',20,y,10,bold); y-=18;
    text(`Receipt #${String(sale.receipt_number).padStart(5,'0')}`,20,y,9); y-=15;
    if (!continuation) {
      const date = new Date(String(sale.created_at)).toLocaleString('en-IN',{ timeZone:'Asia/Kolkata' });
      text(date,20,y,9); y-=15;
      if (sale.customer_name) { text(`Customer: ${clean(sale.customer_name)}`,20,y,9); y-=15; }
    }
    rule(y); y-=18;
  }
  header();
  for (const line of lines) {
    if (y<125) { page = document.addPage([300,600]); y=566; header(true); }
    const name = clean(line.product_name);
    const chunks = name.match(/.{1,38}(?:\s|$)|.{1,38}/gu) ?? [name];
    for (const chunk of chunks) { text(chunk.trim(),20,y,10,bold); y-=15; }
    text(line.price_basis === 'line_total'
      ? `${displayQuantity(Number(line.quantity_milli),String(line.unit_name))} · line price`
      : `${displayQuantity(Number(line.quantity_milli),String(line.unit_name))} x ${money(line.rate_paise)}`,22,y,9);
    right(money(line.total_paise),280,y,9,bold); y-=18;
    if (Number(line.discount_paise)>0) { text(`Discount: ${money(line.discount_paise)}`,22,y,8); y-=15; }
    rule(y); y-=17;
  }
  if (y<115) { page = document.addPage([300,600]); y=566; header(true); }
  right(`Subtotal ${money(sale.subtotal_paise)}`,280,y,10); y-=18;
  if (Number(sale.discount_paise)>0) { right(`Discount -${money(sale.discount_paise)}`,280,y,10); y-=18; }
  right(`TOTAL ${money(sale.total_paise)}`,280,y,14,bold); y-=22;
  text(sale.payment_method === 'credit' ? 'Added to customer khata' : 'Paid in cash',20,y,9,bold,green); y-=24;
  text('Counter receipt. Tax invoice is separate.',20,y,8,regular,muted); y-=14;
  text('Thank you for shopping with us.',20,y,9,regular,muted);
  return document.save();
}
