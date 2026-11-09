export type CounterCatalogItem = { id: string; name: string; aliases: string[];
  unit_name: string; price_paise: number };
export type ParsedCounterLine = { product_id: string | null; product_name: string;
  unit_name: string; quantity_milli: number; price_basis: 'per_unit' | 'line_total';
  amount_paise: number | null; basis_needs_review: boolean; unit_needs_review: boolean;
  spoken_price: string | null; evidence: string };

const small: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, cheh: 6, saat: 7,
  aath: 8, nau: 9, dus: 10, pandrah: 15, pachis: 25, pachchees: 25,
  pachpan: 55, pachas: 50, sau: 100,
  एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, सात: 7, आठ: 8,
  नौ: 9, दस: 10, पंद्रह: 15, पन्द्रह: 15, पच्चीस: 25, पचपन: 55,
  बीस: 20, तीस: 30, चालीस: 40, पचास: 50, साठ: 60,
  सत्तर: 70, अस्सी: 80, नब्बे: 90, सौ: 100,
  डेढ़: 1.5, ढाई: 2.5, आधा: 0.5, सवा: 1.25, पौने: 0.75,
  half: 0.5, dedh: 1.5, dhai: 2.5, sawa: 1.25, paune: 0.75
};
const unitMap: Record<string, { name: string; factor: number }> = {
  kg: { name:'kg',factor:1 }, kilo: { name:'kg',factor:1 }, kilos: { name:'kg',factor:1 },
  kilogram: { name:'kg',factor:1 }, किलो: { name:'kg',factor:1 }, किल्लो: { name:'kg',factor:1 }, किलोग्राम: { name:'kg',factor:1 },
  g: { name:'g',factor:1 }, gm: { name:'g',factor:1 }, gram: { name:'g',factor:1 }, ग्राम: { name:'g',factor:1 },
  l: { name:'L',factor:1 }, lt: { name:'L',factor:1 }, ltr: { name:'L',factor:1 },
  litre: { name:'L',factor:1 }, liter: { name:'L',factor:1 }, लीटर: { name:'L',factor:1 }, लिटर: { name:'L',factor:1 },
  ml: { name:'ml',factor:1 }, मिलीलीटर: { name:'ml',factor:1 },
  packet: { name:'packet',factor:1 }, packets: { name:'packet',factor:1 }, pkt: { name:'packet',factor:1 },
  पैकेट: { name:'packet',factor:1 },
  piece: { name:'pc',factor:1 }, pieces: { name:'pc',factor:1 }, pc: { name:'pc',factor:1 },
  पीस: { name:'pc',factor:1 },
  bottle: { name:'bottle',factor:1 }, bottles: { name:'bottle',factor:1 }, बोतल: { name:'bottle',factor:1 },
  pouch: { name:'pouch',factor:1 }, पाउच: { name:'pouch',factor:1 },
  dabba: { name:'dabba',factor:1 }, डब्बा: { name:'dabba',factor:1 },
  carton: { name:'carton',factor:1 }, cartons: { name:'carton',factor:1 }, कार्टन: { name:'carton',factor:1 },
  peti: { name:'peti',factor:1 }, पेटी: { name:'peti',factor:1 },
  gatta: { name:'gatta',factor:1 }, गत्ता: { name:'gatta',factor:1 },
  bori: { name:'bori',factor:1 }, बोरी: { name:'bori',factor:1 },
  bora: { name:'bora',factor:1 }, बोरा: { name:'bora',factor:1 },
  bag: { name:'bag',factor:1 }, bags: { name:'bag',factor:1 }, बैग: { name:'bag',factor:1 },
  box: { name:'box',factor:1 }, boxes: { name:'box',factor:1 }, बॉक्स: { name:'box',factor:1 },
  case: { name:'case',factor:1 }, pack: { name:'pack',factor:1 },
  pav: { name:'kg',factor:0.25 }, pao: { name:'kg',factor:0.25 }, पाव: { name:'kg',factor:0.25 },
  paun: { name:'kg',factor:0.75 }, पौन: { name:'kg',factor:0.75 }
};
const currency = /^(?:₹|rs\.?|inr|rupees?|ruppees?|rupaye|rupiya|rupay|रुपये|रुपए|रुपय|रुपया|रुपयेका|रु\.?|रूपये)$/iu;
const filler = /^(?:का|की|के|ka|ki|ke|है|hai|is|the|at|for)$/iu;
const perWord = /^(?:per|each|प्रति|हरेक)$/iu;
const totalWord = /^(?:total|कुल|सबके|सभी|पूरे)$/iu;
const hindiDigits: Record<string,string> = { '०':'0','१':'1','२':'2','३':'3','४':'4','५':'5',
  '६':'6','७':'7','८':'8','९':'9' };
const normalizeDigits = (value: string) => value.replace(/[०-९]/gu,(digit) => hindiDigits[digit] ?? digit);
const key = (value: string) => value.normalize('NFKC').toLocaleLowerCase('en-IN')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');
const catalogKey=(value:string)=>key(value.replace(/चाय\s*पत्ती|चायपत्ती|चाय/gu,'tea')
  .replace(/\bchai\b/giu,'tea'));
function correctKnownTeaBrand(name:string) {
  // The shopkeeper confirmed this recurrent Android mishearing. Only correct it
  // in a tea phrase; an unrelated product called "gudri" stays untouched.
  if (!/(?:\b(?:tea|chai)\b|चाय|टी)/iu.test(name)) return name;
  const corrected=name.replace(/\b(?:gidik|godik|goodik|gudri|gudrik)\b|(?:गिडिक|गोडिक|गोडीक|गोदिक|गुडिक|गुडरी|गुड्री|गुडरिक)/giu,'Goodrick');
  return /^(?:Goodrick\s+(?:tea|chai|चाय(?:\s*पत्ती)?)|(?:tea|chai|चाय(?:\s*पत्ती)?)\s+Goodrick)$/iu
    .test(corrected)?'Goodrick tea':corrected;
}
const decimalMilli = (value: number) => Math.round(value*1000);

function readNumber(tokens: string[], start: number): { value: number; end: number } | null {
  const first = tokens[start]?.toLocaleLowerCase('en-IN');
  if (!first) return null;
  if (/^\d+(?:[.]\d{1,3})?$/.test(first)) return { value:Number(first),end:start+1 };
  const fraction=['साढ़े','साढ़े','साढे','साडे','sade','saade','saadhe','sadhe'].includes(first)?'half':
    first==='पौने'||first==='paune'?'quarter_before':
    first==='सवा'||first==='sawa'?'quarter_after':
    first==='डेढ़'||first==='dedh'?'one_half':
    first==='ढाई'||first==='dhai'?'two_half':null;
  if(fraction && tokens[start+1]) {
    const next=readNumber(tokens,start+1);
    if(next && next.value>0) {
      const scale=next.value>=1000 && next.value%1000===0?1000:
        next.value>=100 && next.value%100===0?100:1;
      const value=fraction==='half'?next.value+scale/2:
        fraction==='quarter_before'?next.value-scale/4:
        fraction==='quarter_after'?next.value+scale/4:
        fraction==='one_half'&&scale>1?next.value*1.5:
        fraction==='two_half'&&scale>1?next.value*2.5:null;
      if(value!==null) return {value,end:next.end};
    }
  }
  let value=0, chunk=0, end=start, seen=false;
  while(end<tokens.length && end-start<5) {
    const word=tokens[end]!.toLocaleLowerCase('en-IN');
    if (/^(?:सौ|hundred|sau)$/.test(word)) { chunk=Math.max(1,chunk)*100; seen=true;end++;continue; }
    if (/^(?:हजार|हज़ार|thousand|hazar)$/.test(word)) { value+=Math.max(1,chunk)*1000;chunk=0;seen=true;end++;continue; }
    const part=small[word];
    if (part===undefined || part>=100 && chunk>0) break;
    chunk+=part;seen=true;end++;
  }
  return seen?{value:value+chunk,end}:null;
}

function unit(value: string) { return unitMap[value.toLocaleLowerCase('en-IN').replace(/[.,]$/,'')]; }
function priceFirst(tokens:string[]) {
  const offset=currency.test(tokens[0]??'')?1:0;
  const amount=readNumber(tokens,offset);
  if(!amount || !currency.test(tokens[amount.end]??'') && !offset) return null;
  const afterCurrency=offset?amount.end:amount.end+1;
  if(!/^(?:की|का|के|ki|ka|ke|for|worth)$/iu.test(tokens[afterCurrency]??'')) return null;
  const quantity=readNumber(tokens,afterCurrency+1);
  if(!quantity || quantity.value<=0 || !unit(tokens[quantity.end]??'') ||
    quantity.end+1>=tokens.length) return null;
  return {amount:amount.value,quantity,quantityStart:afterCurrency+1,
    unitIndex:quantity.end,nameStart:quantity.end+1};
}
function conversion(from: string,to: string) {
  if (from===to) return 1;
  if (from==='g' && to==='kg' || from==='ml' && to==='L') return 0.001;
  if (from==='kg' && to==='g' || from==='L' && to==='ml') return 1000;
  return null;
}
function priceOnlyPart(part:string) {
  const tokens=part.replace(/₹/gu,' ₹ ').trim().split(/\s+/u).filter(Boolean);
  let start=currency.test(tokens[0]??'')?1:0;
  const amount=readNumber(tokens,start);
  if(!amount || amount.value<0) return false;
  start=amount.end;
  if(currency.test(tokens[start]??'')) start++;
  if(perWord.test(tokens[start]??'')) start++;
  if(unit(tokens[start]??'')) start++;
  if(totalWord.test(tokens[start]??'')) start++;
  return start===tokens.length;
}
function unfinishedItemPart(part:string) {
  const tokens=part.trim().split(/\s+/u).filter(Boolean);
  let start=-1;
  for(let index=0;index<tokens.length;index++) {
    const quantity=readNumber(tokens,index);
    if(!quantity || quantity.value<=0 || !unit(tokens[quantity.end]??'')) continue;
    start=quantity.end+1;
    index=quantity.end;
  }
  if(start<0) return false;
  const name=tokens.slice(start);
  return name.length>0 && name.every((word)=>!currency.test(word) && !readNumber([word],0));
}
function segments(transcript: string) {
  // Android may render spoken "साढ़े नौ किलो" as a clock time. Convert only
  // when a physical quantity unit follows; a bare time stays ambiguous.
  const clockUnits=Object.keys(unitMap).map((value)=>value.replace(/[.*+?^${}()|[\]\\]/gu,'\\$&')).join('|');
  const clockQuantity=new RegExp(`(?<!\\d)(\\d{1,2}):30(?=\\s+(?:${clockUnits})(?:\\s|[,;।]|$))`,'giu');
  const quantityText=normalizeDigits(transcript).replace(clockQuantity,
    (_, whole:string) => `${whole}.5`);
  const raw=quantityText.replace(/₹/g,' ₹ ').replace(/\b(?:aur|and)\b|और/giu,',')
    .split(/[,;।\n]+/u).map((part)=>part.trim()).filter(Boolean).map((part)=>{
      const clock=part.match(/^(\d{1,2}):30(?=\s+\p{L})/u);
      if(!clock || /^\d{1,2}:30\s+(?:बजे|baje|o'clock)\b/iu.test(part) ||
        !/\b\d+(?:\.\d+)?\b|₹|रुपये|रुपए|rupaye|rupees/iu.test(part.slice(clock[0].length))) return part;
      return `${clock[1]}.5${part.slice(clock[0].length)}`;
    });
  const joined:string[]=[];
  for(const part of raw) {
    if(joined.length && priceOnlyPart(part) && unfinishedItemPart(joined[joined.length-1]!))
      joined[joined.length-1]+=` ${part}`;
    else joined.push(part);
  }
  return joined.flatMap((part)=>{
      const tokens=part.trim().split(/\s+/u).filter(Boolean);
      if(!tokens.length) return [];
      const pieces:string[]=[];
      let start=0;
      const hasCompletedPrice=(end:number)=>{
        for(let at=start+1;at<end;at++) {
          const price=readNumber(tokens,at);
          if(price && price.end<=end &&
            (currency.test(tokens[at-1]??'') || currency.test(tokens[price.end]??'') ||
              // Android often omits "rupees" and punctuation. A bare amount
              // after the product, optionally followed by its rate unit,
              // still finishes this item before the next quantity/unit.
              at>=start+2 && (price.end===end ||
                price.end+1===end && Boolean(unit(tokens[price.end]??''))))) return true;
        }
        return false;
      };
      for(let index=1;index<tokens.length;index++) {
        const number=readNumber(tokens,index);
        if(!number || !unit(tokens[number.end]??'')) continue;
        if(index===priceFirst(tokens)?.quantityStart) continue;
        // A fresh quantity/unit after a stated price starts the next item even
        // when Android recognition omits punctuation between spoken items.
        if(!hasCompletedPrice(index) || number.end+1>=tokens.length) continue;
        pieces.push(tokens.slice(start,index).join(' '));
        start=index;index=number.end;
      }
      pieces.push(tokens.slice(start).join(' '));
      return pieces;
    }).map((part)=>part.trim()).filter(Boolean);
}

export function parseCounterTranscript(transcript: string,catalog: CounterCatalogItem[]) {
  const lines: ParsedCounterLine[]=[];
  const unparsed: string[]=[];
  for(const evidence of segments(transcript)) {
    if(priceOnlyPart(evidence)) {unparsed.push(evidence);continue;}
    const tokens=evidence.split(/\s+/).filter(Boolean);
    const firstPrice=priceFirst(tokens);
    let quantity=firstPrice?.quantity??readNumber(tokens,0);
    let start=quantity?.end ?? 0;
    const firstUnit=unit(tokens[0] ?? '');
    if (!quantity && firstUnit && firstUnit.factor!==1) { quantity={value:1,end:0};start=0; }
    if (!quantity || quantity.value<=0 || !Number.isFinite(quantity.value)) {unparsed.push(evidence);continue;}
    let spokenUnit='pc',factor=1;
    const possibleUnit=unit(tokens[start] ?? '');
    if (possibleUnit && start<tokens.length-1 &&
      !(possibleUnit.factor!==1 && tokens.length===start+2 && readNumber(tokens,start+1))) {
      spokenUnit=possibleUnit.name;factor=possibleUnit.factor;start++;
    }
    const remainder=firstPrice?tokens.slice(firstPrice.nameStart):tokens.slice(start);
    if(firstPrice) {spokenUnit=unit(tokens[firstPrice.unitIndex]!)!.name;
      factor=unit(tokens[firstPrice.unitIndex]!)!.factor;}
    let priceStart=-1,priceEnd=-1,priceValue:number|null=null;
    for(let index=0;index<remainder.length;index++) {
      const number=readNumber(remainder,index);
      if (!number || number.end<=index) continue;
      const followedByCurrency=currency.test(remainder[number.end] ?? '');
      const precededByCurrency=currency.test(remainder[index-1] ?? '');
      const atEnd=number.end===remainder.length;
      const followedByRateUnit=index>0 && (number.end+1===remainder.length &&
        Boolean(unit(remainder[number.end]??'')) || number.end+2===remainder.length &&
        perWord.test(remainder[number.end]??'') && Boolean(unit(remainder[number.end+1]??'')));
      if ((followedByCurrency || precededByCurrency || atEnd || followedByRateUnit) &&
        (!followedByRateUnit || priceStart<0)) {
        priceStart=precededByCurrency?index-1:index;priceEnd=number.end;
        priceValue=number.value;}
      index=number.end-1;
    }
    const nameWords=(priceStart>=0?remainder.slice(0,priceStart):remainder)
      .filter((word)=>!filler.test(word) && !totalWord.test(word) && !perWord.test(word));
    const spokenName=correctKnownTeaBrand(nameWords.join(' ').trim());
    if (!spokenName) {unparsed.push(evidence);continue;}
    const named=catalog.filter((product)=>[product.name,...product.aliases]
      .some((candidate)=>catalogKey(candidate)===catalogKey(spokenName)));
    const compatible=named.filter((product)=>conversion(spokenUnit,unit(product.unit_name)?.name??product.unit_name)!==null);
    const product=compatible.length===1?compatible[0]:null;
    const suffix=priceEnd>=0?remainder.slice(priceEnd):[];
    const explicitTotal=suffix.some((word)=>totalWord.test(word)) ||
      remainder.slice(0,priceStart>=0?priceStart:0).some((word)=>totalWord.test(word));
    const rateUnit=suffix.map((word)=>unit(word)?.name).find((name)=>name!==undefined);
    // Android sometimes drops a quantity unit but keeps "per kilo" or "per litre".
    // Use that explicit rate unit for an otherwise unitless quantity.
    if(!possibleUnit && rateUnit && !firstPrice) spokenUnit=rateUnit;
    const explicitPer=suffix.some((word)=>perWord.test(word)) ||
      suffix.some((word)=>unit(word)?.name===spokenUnit) ||
      priceStart>0 && /^(?:at|@)$/iu.test(remainder[priceStart-1]??'');
    const unitMismatch=Boolean(rateUnit && conversion(rateUnit,spokenUnit)===null);
    const outputUnit=product?.unit_name ?? (!unitMismatch && rateUnit ? rateUnit : spokenUnit);
    const normalizedOutputUnit=unit(outputUnit)?.name??outputUnit;
    const ratio=conversion(spokenUnit,normalizedOutputUnit);
    const quantityMilli=decimalMilli(quantity.value*factor*(ratio ?? 1));
    if (!Number.isSafeInteger(quantityMilli) || quantityMilli<=0) {unparsed.push(evidence);continue;}
    const priceBasis=firstPrice || explicitTotal?'line_total':'per_unit';
    const spokenPaise=firstPrice?Math.round(firstPrice.amount*100):
      priceValue===null?null:Math.round(priceValue*100);
    const rateRatio=rateUnit?conversion(normalizedOutputUnit,rateUnit):1;
    const convertedRate=spokenPaise!==null && rateRatio!==null?spokenPaise*rateRatio:null;
    const rateNeedsReview=convertedRate!==null && !Number.isInteger(convertedRate);
    const amount=unitMismatch || rateNeedsReview ? null :
      spokenPaise===null?product?.price_paise??null:
      priceBasis==='line_total'?spokenPaise:convertedRate;
    if (amount!==null && (!Number.isSafeInteger(amount)||amount<0)) {unparsed.push(evidence);continue;}
    lines.push({product_id:product?.id??null,product_name:product?.name??spokenName,
      unit_name:outputUnit,quantity_milli:quantityMilli,price_basis:priceBasis,
      amount_paise:amount,basis_needs_review:spokenPaise!==null && priceBasis!=='line_total' && !explicitPer && quantityMilli!==1000,
      unit_needs_review:unitMismatch || rateNeedsReview,spoken_price:(unitMismatch || rateNeedsReview) && spokenPaise!==null
        ? `₹${(spokenPaise/100).toFixed(2)} per ${rateUnit}`:null,evidence});
  }
  return {lines,unparsed};
}

export function counterTranscriptQuality(text:string,catalog:CounterCatalogItem[]) {
  const parsed=parseCounterTranscript(text,catalog);
  const complete=parsed.lines.filter((line)=>line.amount_paise!==null &&
    !line.unit_needs_review && !line.basis_needs_review).length;
  return {lineCount:parsed.lines.length,complete,unparsed:parsed.unparsed.length,
    needsReview:parsed.lines.length===0 || parsed.unparsed.length>0 || complete<parsed.lines.length};
}

export function betterCounterAlternative(first:string,alternative:string,catalog:CounterCatalogItem[]) {
  const original=counterTranscriptQuality(first,catalog);
  const checked=counterTranscriptQuality(alternative,catalog);
  return checked.lineCount>0 && checked.lineCount>=original.lineCount &&
    checked.complete>=original.complete && checked.unparsed<=original.unparsed;
}

export function counterPriceConflicts(primary:string,alternatives:ReadonlyArray<string>,
  catalog:CounterCatalogItem[]) {
  const original=parseCounterTranscript(primary,catalog);
  const conflicts=new Map<number,number[]>();
  for(const alternative of alternatives) {
    const other=parseCounterTranscript(alternative,catalog);
    if(other.lines.length!==original.lines.length || other.unparsed.length>original.unparsed.length) continue;
    other.lines.forEach((line,index)=>{
      const first=original.lines[index]!;
      if(line.product_name!==first.product_name || line.unit_name!==first.unit_name ||
        line.quantity_milli!==first.quantity_milli || line.price_basis!==first.price_basis ||
        line.amount_paise===null || first.amount_paise===null ||
        line.amount_paise===first.amount_paise) return;
      const amounts=conflicts.get(index)??[first.amount_paise];
      if(!amounts.includes(line.amount_paise)) amounts.push(line.amount_paise);
      conflicts.set(index,amounts);
    });
  }
  return conflicts;
}

export function selectCounterRecognition(
  results:ReadonlyArray<{transcript:string;confidence:number}>,catalog:CounterCatalogItem[]
) {
  const first=results[0];
  if(!first) return null;
  const baseline=parseCounterTranscript(first.transcript,catalog);
  const signature=(lines:ParsedCounterLine[])=>lines.map((line)=>
    `${line.quantity_milli}:${line.unit_name}`).join('|');
  const baselineSignature=signature(baseline.lines);
  const complete=(lines:ParsedCounterLine[])=>lines.filter((line)=>line.amount_paise!==null &&
    !line.basis_needs_review && !line.unit_needs_review).length;
  const linked=(lines:ParsedCounterLine[])=>lines.filter((line)=>line.product_id!==null).length;
  const directlyNamed=(text:string)=>catalog.filter((product)=>
    key(text).includes(key(product.name))).length;
  let best=first;
  let bestParsed=baseline;
  for(const candidate of results.slice(1)) {
    const parsed=parseCounterTranscript(candidate.transcript,catalog);
    if(parsed.lines.length!==baseline.lines.length || signature(parsed.lines)!==baselineSignature ||
      parsed.unparsed.length>baseline.unparsed.length) continue;
    const sameKnownPrices=parsed.lines.every((line,index)=>{
      const original=baseline.lines[index]!;
      return original.amount_paise===null || line.amount_paise===original.amount_paise;
    });
    if(!sameKnownPrices) continue;
    // A catalog name or a recovered price can win; confidence alone cannot
    // silently replace a complete first transcript with a different bill.
    if(complete(parsed.lines)>complete(bestParsed.lines) ||
      complete(parsed.lines)===complete(bestParsed.lines) && linked(parsed.lines)>linked(bestParsed.lines) ||
      complete(parsed.lines)===complete(bestParsed.lines) && linked(parsed.lines)===linked(bestParsed.lines) &&
        directlyNamed(candidate.transcript)>directlyNamed(best.transcript)) {
      best=candidate;bestParsed=parsed;
    }
  }
  return best;
}

export function counterNeedsCloudCheck(text:string,catalog:CounterCatalogItem[],confidence:number) {
  const parsed=parseCounterTranscript(text,catalog);
  if(!parsed.lines.length || parsed.unparsed.length || parsed.lines.some((line)=>
    line.amount_paise===null && !line.unit_needs_review)) return true;
  // A clear kg-versus-litre or whole-line-versus-unit conflict requires the
  // shopkeeper's choice, not another transcription of the same recording.
  if(parsed.lines.some((line)=>line.unit_needs_review || line.basis_needs_review)) return false;
  return confidence>0 && confidence<0.55;
}
