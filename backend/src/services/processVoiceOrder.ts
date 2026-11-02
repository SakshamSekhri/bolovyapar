import { pool } from '../database/pool.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { extractOrder, matchExtraction, recoverVoiceFieldsWithBackup, transcribeWithFallback,
  type AudioSample, type CatalogContact, type CatalogProduct } from './voice.js';

export async function processVoiceOrder(supplierBusinessId: string, sample: AudioSample, retailerBusinessId?: string) {
  const startedAt = Date.now();
  if (!env.GROQ_API_KEY) throw new Error('Groq API key is not configured');
  if (!pool) throw new Error('Database is not configured');
  const client = await pool.connect();
  let products: CatalogProduct[]; let contacts: CatalogContact[]; let linkedContactId: string | null = null;
  try {
    const productRows = await client.query(`select p.id,p.name,p.aliases,coalesce(jsonb_agg(jsonb_build_object('id',u.id,'unit_name',u.unit_name,
      'standard_price_paise',u.standard_price_paise,'stock_factor_milli',u.stock_factor_milli,'active',u.active))
      filter (where u.id is not null),'[]'::jsonb) units from public.products p left join public.product_units u on u.product_id=p.id
      where p.supplier_business_id=$1 and p.archived_at is null group by p.id order by p.name limit 500`, [supplierBusinessId]);
    const contactRows = await client.query(`select c.id,c.name,c.state,coalesce(jsonb_agg(jsonb_build_object('product_unit_id',rp.product_unit_id,
      'price_paise',rp.price_paise)) filter (where rp.product_unit_id is not null),'[]'::jsonb) prices
      from public.retailer_contacts c left join public.retailer_prices rp on rp.retailer_contact_id=c.id
      where c.supplier_business_id=$1 and c.archived_at is null group by c.id order by c.name limit 500`, [supplierBusinessId]);
    products = productRows.rows.map((row) => ({ ...row, units: row.units.map((unit: CatalogProduct['units'][number]) => ({ ...unit,
      standard_price_paise: Number(unit.standard_price_paise), stock_factor_milli: Number(unit.stock_factor_milli) })) }));
    contacts = contactRows.rows.map((row) => ({ ...row, prices: row.prices.map((price: CatalogContact['prices'][number]) => ({ ...price,
      price_paise: Number(price.price_paise) })) }));
    if (retailerBusinessId) {
      linkedContactId = (await client.query<{ id: string }>(`select id from public.retailer_contacts
        where supplier_business_id=$1 and retailer_business_id=$2 and archived_at is null limit 1`,
        [supplierBusinessId, retailerBusinessId])).rows[0]?.id ?? null;
    }
  } finally { client.release(); }
  const unitHints = products.length ? [...new Set(products.flatMap((product) => product.units.map((unit) => unit.unit_name)))].slice(0, 4)
    : ['लीटर', 'liter', 'किलो', 'kg'];
  const keyterms = [...unitHints, ...products.flatMap((product) => [product.name, ...product.aliases]).slice(0, 35),
    ...contacts.map((contact) => contact.name).slice(0, 10)];
  const firstSpeech = await transcribeWithFallback(sample, keyterms);
  logger.info({ provider: firstSpeech.provider, elapsedMs: Date.now() - startedAt }, 'Voice transcription completed');
  const firstExtraction = await extractOrder(firstSpeech.transcript);
  logger.info({ elapsedMs: Date.now() - startedAt, itemCount: firstExtraction.items.length }, 'Voice extraction completed');
  const { speech, extraction, recoveredRateIndices, recoveredProductIndices, replacedByBackupIndices,
    alternativeSpeech, alternativeExtraction } = env.SARVAM_API_KEY
    ? await recoverVoiceFieldsWithBackup(sample, keyterms, firstSpeech, firstExtraction, products, contacts)
    : { speech: firstSpeech, extraction: firstExtraction, recoveredRateIndices: [], recoveredProductIndices: [], replacedByBackupIndices: [],
      alternativeSpeech: null, alternativeExtraction: null };
  const matched = matchExtraction(extraction, speech.transcript, products, contacts);
  logger.info({ provider: speech.provider, elapsedMs: Date.now() - startedAt,
    itemCount: extraction.items.length, backupUsed: speech.provider !== firstSpeech.provider },
  'Voice order ready for review');
  if (linkedContactId) { matched.retailer_contact_id = linkedContactId; matched.retailer_issues = []; }
  for (const index of recoveredRateIndices) matched.lines[index]?.issues.push('Price recovered from backup transcription; verify it against the audio');
  for (const index of recoveredProductIndices) matched.lines[index]?.issues.push('Product name recovered from backup transcription; verify it against the audio');
  for (const index of replacedByBackupIndices) matched.lines[index]?.issues.push('Primary transcription was incomplete; verify this item’s name, quantity, unit and price against the audio');
  const alternativeMatched = alternativeSpeech && alternativeExtraction
    ? matchExtraction(alternativeExtraction, alternativeSpeech.transcript, products, contacts) : null;
  return { speech, alternative_speech: alternativeSpeech, alternative_extraction: alternativeExtraction,
    alternative_matched: alternativeMatched, extraction, matched,
    consent_recorded_at: new Date().toISOString(), audio_retained: false };
}
