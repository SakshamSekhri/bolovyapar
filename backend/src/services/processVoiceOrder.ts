import { pool } from '../database/pool.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { extractOrder, matchExtraction, recoverVoiceFieldsWithBackup, transcribeWithFallback,
  type AudioSample, type CatalogContact, type CatalogProduct, type SpeechResult } from './voice.js';
import { detectAudioPlaybackRanges, type PlaybackRange } from './audioPlaybackRanges.js';

export function evidenceClip(evidence: string, words: SpeechResult['words']) {
  if (!evidence || !words?.length) return null;
  const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase('en-IN')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const wanted = normalize(evidence).split(/\s+/).filter(Boolean);
  const heard = words.map((item) => normalize(item.word));
  if (!wanted.length) return null;
  for (let index = 0; index <= heard.length - wanted.length; index++) {
    if (!wanted.every((token, offset) => heard[index + offset] === token)) continue;
    const first = words[index]!, last = words[index + wanted.length - 1]!;
    if (!Number.isFinite(first.start) || !Number.isFinite(last.end) || last.end <= first.start) return null;
    const duration = Math.min(6, Math.max(3, last.end - first.start + 0.8));
    const start_sec = Math.max(0, (first.start + last.end - duration) / 2);
    return { start_sec: Math.round(start_sec * 10) / 10,
      end_sec: Math.round((start_sec + duration) * 10) / 10 };
  }
  return null;
}

export function speechPlaybackRanges(words: SpeechResult['words']) {
  if (!words?.length) return [];
  const ranges: { start_sec: number; end_sec: number }[] = [];
  for (const word of [...words].sort((a, b) => a.start - b.start)) {
    if (!Number.isFinite(word.start) || !Number.isFinite(word.end) || word.end <= word.start) continue;
    const start = Math.max(0, word.start - 0.3);
    const end = word.end + 0.4;
    const previous = ranges[ranges.length - 1];
    if (previous && start - previous.end_sec <= 0.8) previous.end_sec = Math.max(previous.end_sec, end);
    else ranges.push({ start_sec: start, end_sec: end });
  }
  return ranges.map((range) => ({ start_sec: Math.round(range.start_sec * 10) / 10,
    end_sec: Math.round(range.end_sec * 10) / 10 }));
}

export function itemPlaybackClips(items: { evidence: string; product_name?: string }[], words: SpeechResult['words'],
  ranges: PlaybackRange[], approximateWordTimes = false): (PlaybackRange & { approximate?: boolean } | null)[] {
  const exact = items.map((item) => evidenceClip(item.evidence, words));
  const normalized = (value: string) => value.normalize('NFKC').toLocaleLowerCase('en-IN')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const heard = words?.map((word) => normalized(word.word)) ?? [];
  const anchors = items.map((item) => {
    const name = normalized(item.product_name ?? '').split(/\s+/).filter(Boolean);
    if (!name.length || !words?.length) return -1;
    const matches = heard.flatMap((_, index) => name.every((token, offset) => heard[index + offset] === token) ? [index] : []);
    return matches.length === 1 ? matches[0]! : -1;
  });
  const activeSeconds = ranges.reduce((sum, range) => sum + Math.max(0, range.end_sec - range.start_sec), 0);
  const weights = items.map((item) => Math.max(2, Math.min(16, normalized(item.evidence).split(/\s+/u).filter(Boolean).length)));
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  const activeTime = (seconds: number) => {
    let remaining = seconds;
    for (const range of ranges) {
      const duration = range.end_sec - range.start_sec;
      if (remaining <= duration) return range.start_sec + remaining;
      remaining -= duration;
    }
    return ranges.at(-1)?.end_sec ?? 0;
  };
  let weightBefore = 0;
  const estimated = weights.map((weight) => {
    const start_sec = activeTime(activeSeconds * weightBefore / weightTotal);
    weightBefore += weight;
    const end_sec = activeTime(activeSeconds * weightBefore / weightTotal);
    return end_sec - start_sec >= 0.3 ? { start_sec: Math.round(start_sec * 10) / 10,
      end_sec: Math.round(end_sec * 10) / 10, approximate: true } : null;
  });
  // A pause between each spoken item gives an unambiguous sequential clip even
  // when Whisper's words differ from the chosen backup transcription.
  return exact.map((clip, index) => {
    if (clip) return approximateWordTimes ? { ...clip, approximate: true } : clip;
    if (ranges.length === items.length) return ranges[index] ?? null;
    const anchor = anchors[index]!;
    if (anchor < 0 || !words) return estimated[index] ?? null;
    const next = anchors.slice(index + 1).find((value) => value > anchor);
    const start_sec = Math.max(0, words[anchor]!.start - 1.4);
    const end_sec = Math.min(words.at(-1)!.end, words[anchor]!.end + 3.5,
      next === undefined ? Infinity : words[next]!.start - 0.1);
    return end_sec > start_sec ? { start_sec: Math.round(start_sec * 10) / 10,
      end_sec: Math.round(end_sec * 10) / 10, approximate: approximateWordTimes } : estimated[index] ?? null;
  });
}

export function selectSpeechRanges(client: PlaybackRange[], analyzed: PlaybackRange[], timed: PlaybackRange[]) {
  const hasLongPause = (ranges: PlaybackRange[]) => ranges.some((range, index) =>
    index > 0 && range.start_sec - ranges[index - 1]!.end_sec >= 1.2);
  const selected = [client, analyzed, timed].find(hasLongPause) ??
    [timed, analyzed, client].find((ranges) => ranges.length > 1) ??
    [analyzed, timed, client].find((ranges) => ranges.length > 0) ?? [];
  // A noisy handset meter can start a client range at zero despite several
  // silent seconds. The server's decoded-audio check can trim that leading gap.
  const firstSpeech = analyzed[0];
  if (selected.length && firstSpeech && firstSpeech.end_sec - firstSpeech.start_sec >= 0.5 &&
    firstSpeech.start_sec >= 1.2 && selected[0]!.start_sec + 0.8 < firstSpeech.start_sec) {
    return selected.map((range) => ({ ...range })).filter((range) => range.end_sec > firstSpeech.start_sec)
      .map((range) => ({ ...range, start_sec: Math.max(range.start_sec, firstSpeech.start_sec) }));
  }
  return selected;
}

export async function processVoiceOrder(supplierBusinessId: string, sample: AudioSample,
  retailerBusinessId?: string, prefetchedSpeech?: SpeechResult) {
  const startedAt = Date.now();
  if (!env.GROQ_API_KEY) throw new Error('Groq API key is not configured');
  if (!pool) throw new Error('Database is not configured');
  const playbackRangesPromise = detectAudioPlaybackRanges(sample).catch(() => [] as PlaybackRange[]);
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
  const firstSpeech = prefetchedSpeech ?? await transcribeWithFallback(sample, keyterms);
  logger.info({ provider: firstSpeech.provider, elapsedMs: Date.now() - startedAt }, 'Voice transcription completed');
  const firstExtraction = await extractOrder(firstSpeech.transcript);
  logger.info({ elapsedMs: Date.now() - startedAt, itemCount: firstExtraction.items.length }, 'Voice extraction completed');
  const { speech, extraction, recoveredRateIndices, recoveredProductIndices, replacedByBackupIndices,
    alternativeSpeech, alternativeExtraction, backupWarning } = env.SARVAM_API_KEY && !prefetchedSpeech
    ? await recoverVoiceFieldsWithBackup(sample, keyterms, firstSpeech, firstExtraction, products, contacts)
    : { speech: firstSpeech, extraction: firstExtraction, recoveredRateIndices: [], recoveredProductIndices: [], replacedByBackupIndices: [],
      alternativeSpeech: null, alternativeExtraction: null,
      backupWarning: sample.source === 'call' ? 'Second transcription is not configured. Verify every price against the call audio.' : null };
  const matched = matchExtraction(extraction, speech.transcript, products, contacts);
  logger.info({ provider: speech.provider, elapsedMs: Date.now() - startedAt,
    itemCount: extraction.items.length, backupChecked: Boolean(alternativeSpeech),
    backupUsed: speech.provider !== firstSpeech.provider },
  'Voice order ready for review');
  if (linkedContactId) { matched.retailer_contact_id = linkedContactId; matched.retailer_issues = []; }
  for (const index of recoveredRateIndices) matched.lines[index]?.issues.push('Price recovered from backup transcription; verify it against the audio');
  for (const index of recoveredProductIndices) matched.lines[index]?.issues.push('Product name recovered from backup transcription; verify it against the audio');
  for (const index of replacedByBackupIndices) matched.lines[index]?.issues.push('Backup transcription selected; verify this item’s name, quantity, unit and price against the audio');
  for (const [index,item] of extraction.items.entries()) {
    if(item.quantity===1.5 || item.quantity===2.5)
      matched.lines[index]?.issues.push('Fractional quantity: replay the audio and verify whether it was 1.5 or 2.5 before billing');
    const other=alternativeExtraction?.items.length===extraction.items.length ? alternativeExtraction.items[index] : null;
    if(item.quantity!==null && other?.quantity!==null && other?.quantity!==undefined &&
      item.quantity!==other.quantity)
      matched.lines[index]?.issues.push(`Transcriptions disagree on quantity: ${item.quantity} versus ${other.quantity}. Check the audio before billing`);
    if (item.rate !== null && other?.rate !== null && other?.rate !== undefined &&
      item.rate !== other.rate)
      matched.lines[index]?.issues.push(`Transcriptions disagree on price: ₹${item.rate} versus ₹${other.rate}. Check the audio before billing`);
  }
  if (backupWarning && sample.source === 'call')
    for (const line of matched.lines) line.issues.push(backupWarning);
  const alternativeMatched = alternativeSpeech && alternativeExtraction
    ? matchExtraction(alternativeExtraction, alternativeSpeech.transcript, products, contacts) : null;
  const detectedRanges = await playbackRangesPromise;
  const timedWords = speech.words ?? firstSpeech.words;
  const wordRanges = speechPlaybackRanges(timedWords);
  const speechRanges = selectSpeechRanges(sample.playbackRanges ?? [], detectedRanges, wordRanges);
  logger.info({ wordCount: timedWords?.length ?? 0, clientRangeCount: sample.playbackRanges?.length ?? 0,
    detectedRangeCount: detectedRanges.length,
    playbackRangeCount: speechRanges.length, elapsedMs: Date.now() - startedAt }, 'Voice playback ranges ready');
  const clips = itemPlaybackClips(extraction.items, timedWords, speechRanges, speech.approximateWordTimes);
  const alternativeClips = alternativeExtraction ? itemPlaybackClips(alternativeExtraction.items, timedWords,
    speechRanges, speech.approximateWordTimes) : null;
  const publicSpeech = { ...speech };
  delete publicSpeech.words;
  const publicAlternative = alternativeSpeech ? { ...alternativeSpeech } : null;
  if (publicAlternative) delete publicAlternative.words;
  if (prefetchedSpeech)
    for (const line of matched.lines) line.issues.push('This quick draft used overlapping audio parts; verify its product, quantity and final agreed price against the recording');
  return { speech: publicSpeech, alternative_speech: publicAlternative, alternative_extraction: alternativeExtraction,
    alternative_matched: alternativeMatched, extraction, matched,
    backup_warning: backupWarning ?? (prefetchedSpeech
      ? 'Whisper started during recording. Review each price and any later negotiation before confirming.' : null),
    audio_clips: clips, alternative_audio_clips: alternativeClips,
    speech_ranges: speechRanges,
    consent_recorded_at: new Date().toISOString(), audio_retained: false };
}
