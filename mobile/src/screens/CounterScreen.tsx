import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { ActivityIndicator, Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RootStackParams } from '../../App';
import { useAuth } from '../auth/AuthProvider';
import { AppButton } from '../components/AppButton';
import { AppIcon } from '../components/AppIcon';
import { AppCard } from '../components/AppCard';
import { AppField } from '../components/AppField';
import { Screen } from '../components/Screen';
import { counterApi, CounterApiError, type CounterCustomer, type CounterProduct,
  type CounterSale, type CounterSaleInput, type CounterTradeContact } from '../services/counterApi';
import { betterCounterAlternative, counterNeedsCloudCheck, counterPriceConflicts, parseCounterTranscript,
  selectCounterRecognition } from '../services/counterParser';
import { calculateCounterAmounts } from '../services/counterMath';
import { counterStore } from '../services/counterStore';
import type { CounterDraftLine, HeldCounterBill, PendingCounterSale } from '../services/counterStoreTypes';
import { colors, radius, spacing, type } from '../theme/tokens';
import { Choice, Notice, Row, decimal, parseDecimal, rupees } from './CommerceCommon';

type Props=NativeStackScreenProps<RootStackParams,'Counter'>;
const errorText=(cause:unknown)=>cause instanceof Error?cause.message:'Could not complete this action';
const money=(value:string)=>parseDecimal(value,2,'price');
const qty=(value:string)=>parseDecimal(value,3,'quantity');
const itemAmounts=(line:CounterDraftLine) => {
  try {
    return calculateCounterAmounts({quantity_milli:qty(line.quantity),amount_paise:money(line.amount),
      discount_bps:parseDecimal(line.discount,2,'discount'),price_basis:line.priceBasis});
  } catch {return null;}
};
const itemTotal=(line:CounterDraftLine)=>itemAmounts(line)?.total_paise??null;
const blank=():CounterDraftLine=>({id:randomUUID(),productId:null,name:'',unit:'pc',quantity:'1',
  amount:'',priceBasis:'per_unit',discount:'0',basisNeedsReview:false,unitNeedsReview:false,
  spokenPrice:null,evidence:''});
const normalized=(value:string)=>value.normalize('NFKC').toLocaleLowerCase('en-IN').trim().replace(/\s+/g,' ');
const sameUnit=(a:string,b:string)=>normalized(a)===normalized(b);
const spokenRate=(value:string|null)=>{
  const parts=/^₹(\d+(?:\.\d{2})?) per (.+)$/u.exec(value??'');
  return parts?{amount:parts[1]!,unit:parts[2]!}:null;
};

function CounterMicMeter() {
  // Keep frequent volume updates inside this tiny view. Re-rendering the
  // entire bill for every microphone sample makes long bills feel laggy.
  const [level,setLevel]=useState(0);
  useSpeechRecognitionEvent('volumechange',(event)=>
    setLevel(Math.max(0,Math.min(1,(event.value+1)/9))));
  return <View style={styles.micFeedback}>
    <Text style={styles.hint}>Microphone {level<0.12?'· speak a little closer':level>0.85?
      '· move slightly away':'· hearing you'}</Text>
    <View style={styles.micTrack}><View style={[styles.micFill,
      {width:`${Math.max(4,Math.round(level*100))}%`}]} /></View>
  </View>;
}

export function CounterScreen({navigation}:Props) {
  const {session,account}=useAuth();
  const recorder=useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY,numberOfChannels:1,
    android:{...RecordingPresets.HIGH_QUALITY.android,audioSource:'voice_communication'} });
  const webRecorder=useRef<MediaRecorder|null>(null);
  const webChunks=useRef<Blob[]>([]);
  const recordStarted=useRef(0);
  const [recording,setRecording]=useState(false);
  const [fastRecording,setFastRecording]=useState(false),[liveText,setLiveText]=useState('');
  const micPulse=useRef(new Animated.Value(1)).current;
  const [cloudSuggestion,setCloudSuggestion]=useState<{text:string;ids:string[]}|null>(null);
  const fastActive=useRef(false),fastSegments=useRef<string[]>([]),fastPartial=useRef('');
  const fastAlternatives=useRef<string[][]>([]);
  const [priceConflicts,setPriceConflicts]=useState<Record<string,number[]>>({});
  const fastConfidence=useRef(-1);
  const fastAudioUri=useRef<string|null>(null);
  const billGeneration=useRef(0);
  const checkoutInProgress=useRef(false);
  const [recordedSeconds,setRecordedSeconds]=useState(0);
  const [consent,setConsent]=useState(false),[transcribing,setTranscribing]=useState(false);
  const [catalog,setCatalog]=useState<CounterProduct[]>([]);
  const [customers,setCustomers]=useState<CounterCustomer[]>([]);
  const [tradeContacts,setTradeContacts]=useState<CounterTradeContact[]>([]);
  const [suppliers,setSuppliers]=useState<{id:string;name:string}[]>([]);
  const [sales,setSales]=useState<CounterSale[]>([]),[lastSale,setLastSale]=useState<CounterSale|null>(null);
  const [held,setHeld]=useState<HeldCounterBill[]>([]),[heldOpen,setHeldOpen]=useState(false);
  const [activeHeldId,setActiveHeldId]=useState<string|null>(null);
  const [pending,setPending]=useState<PendingCounterSale[]>([]);
  const [lines,setLines]=useState<CounterDraftLine[]>([]);
  const [typed,setTyped]=useState(''),[showType,setShowType]=useState(false);
  const [transcript,setTranscript]=useState(''),[unparsed,setUnparsed]=useState<string[]>([]);
  const [paymentMethod,setPaymentMethod]=useState<'cash'|'credit'>('cash');
  const [customerId,setCustomerId]=useState<string|null>(null);
  const [retailerContactId,setRetailerContactId]=useState<string|null>(null);
  const [phone,setPhone]=useState('');
  const [catalogOpen,setCatalogOpen]=useState(false),[productEditId,setProductEditId]=useState<string|null>(null);
  const [productName,setProductName]=useState(''),[productUnit,setProductUnit]=useState('pc');
  const [productAliases,setProductAliases]=useState(''),[productPrice,setProductPrice]=useState('');
  const [initialStock,setInitialStock]=useState(''),[reorderPoint,setReorderPoint]=useState('');
  const [productSupplierId,setProductSupplierId]=useState<string|null>(null);
  const [stockProductId,setStockProductId]=useState<string|null>(null),[stockChange,setStockChange]=useState('');
  const [busy,setBusy]=useState(false),[offline,setOffline]=useState(false);
  const [error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null);
  const isSupplier=account?.business?.kind==='supplier';
  const userId=session?.user.id??'';

  const refresh=useCallback(async()=>{
    if(!session) return;
    setBusy(true);setError(null);
    const cached=await Promise.allSettled([counterStore.loadCatalog(session.user.id),
      counterStore.held(session.user.id),counterStore.pendingSales(session.user.id)]);
    if(cached[0].status==='fulfilled') setCatalog(cached[0].value);
    if(cached[1].status==='fulfilled') setHeld(cached[1].value);
    if(cached[2].status==='fulfilled') setPending(cached[2].value);
    const results=await Promise.allSettled([counterApi.products(session.access_token),
      counterApi.customers(session.access_token),counterApi.tradeContacts(session.access_token),
      counterApi.suppliers(session.access_token),counterApi.sales(session.access_token)]);
    if(results[0].status==='fulfilled') {
      let products=results[0].value.products;
      if(isSupplier && !products.length) {
        try {await counterApi.importWholesale(session.access_token);
          products=(await counterApi.products(session.access_token)).products;} catch { /* Existing catalog remains available. */ }
      }
      setCatalog(products);await counterStore.saveCatalog(session.user.id,products);
    }
    if(results[1].status==='fulfilled') setCustomers(results[1].value.customers);
    if(results[2].status==='fulfilled') setTradeContacts(results[2].value.contacts);
    if(results[3].status==='fulfilled') setSuppliers(results[3].value.suppliers);
    if(results[4].status==='fulfilled') setSales(results[4].value.sales);
    setOffline(results.some((result)=>result.status==='rejected'));
    setBusy(false);
  },[session,isSupplier]);
  useFocusEffect(useCallback(()=>{
    void refresh().then(()=>flushPending());
    if(session) void counterApi.setMode(session.access_token,'counter').catch(()=>{});
  },[refresh,session]));
  useEffect(()=>{
    if(!recording) return;
    const timer=setInterval(()=>setRecordedSeconds(Math.floor((Date.now()-recordStarted.current)/1000)),250);
    return()=>clearInterval(timer);
  },[recording]);
  useEffect(()=>()=>{webRecorder.current?.stream.getTracks().forEach((track)=>track.stop());},[]);
  useEffect(()=>()=>{if(fastActive.current) ExpoSpeechRecognitionModule.abort();},[]);
  useEffect(()=>{
    if(!fastRecording && !recording) {micPulse.setValue(1);return;}
    const loop=Animated.loop(Animated.sequence([
      Animated.timing(micPulse,{toValue:1.035,duration:650,useNativeDriver:true}),
      Animated.timing(micPulse,{toValue:1,duration:650,useNativeDriver:true})
    ]));
    loop.start();
    return()=>loop.stop();
  },[fastRecording,recording,micPulse]);

  useSpeechRecognitionEvent('result',(event)=>{
    if(!fastActive.current) return;
    const chosen=event.isFinal?selectCounterRecognition(event.results,catalog):event.results[0];
    const value=chosen?.transcript?.trim()??'';
    if(!value) return;
    if(event.isFinal) {
      if(fastSegments.current.at(-1)!==value) {
        fastSegments.current.push(value);
        fastAlternatives.current.push(event.results.map((result)=>result.transcript.trim()).filter(Boolean));
      }
      fastConfidence.current=chosen?.confidence??-1;
      fastPartial.current='';
    } else fastPartial.current=value;
    setLiveText([...fastSegments.current,fastPartial.current].filter(Boolean).join(', '));
  });
  useSpeechRecognitionEvent('audioend',(event)=>{
    if(fastActive.current) fastAudioUri.current=event.uri;
  });
  useSpeechRecognitionEvent('error',(event)=>{
    if(fastActive.current && !fastSegments.current.length && !fastPartial.current)
      setError(`Live recognition: ${event.message || event.error}. Try long recording if needed.`);
  });
  useSpeechRecognitionEvent('end',()=>{
    if(!fastActive.current) return;
    fastActive.current=false;setFastRecording(false);
    const value=[...fastSegments.current,fastPartial.current].filter(Boolean).join(', ').trim();
    setLiveText('');
    const uri=fastAudioUri.current;
    if(value) {
      const ids=addText(value);
      const variations=fastAlternatives.current.flatMap((choices,index)=>choices.slice(1).map((choice)=>
        fastSegments.current.map((part,at)=>at===index?choice:part).join(', ')));
      const conflicts=counterPriceConflicts(value,variations,catalog);
      if(conflicts.size) {
        const byId:Record<string,number[]>={};
        conflicts.forEach((amounts,index)=>{if(ids[index]) byId[ids[index]!]=amounts;});
        setPriceConflicts(byId);
      }
      const needsCheck=counterNeedsCloudCheck(value,catalog,fastConfidence.current);
      setNotice(needsCheck && uri && session ?
        'Fast draft ready. Checking the unclear parts in the background.' :
        'Fast draft ready. Check names, quantities and prices.');
      if(uri && session && needsCheck) void verifyFastDraft(uri,value,ids);
      else if(uri) try {const file=new File(uri);if(file.exists) file.delete();} catch { /* Cleanup. */ }
    } else if(uri && session) void transcribe({uri,name:'counter.wav',mimeType:'audio/wav'});
    else setError('No speech was recognized. Try long recording or type the items.');
  });

  const totals=useMemo(()=>lines.map(itemTotal),[lines]);
  const livePreview=useMemo(()=>liveText?parseCounterTranscript(liveText,catalog):null,[liveText,catalog]);
  const total=totals.reduce<number>((sum,value)=>sum+(value??0),0);
  const lowStock=catalog.filter((product)=>product.stock_quantity_milli!==null &&
    product.reorder_point_milli!==null && product.stock_quantity_milli<=product.reorder_point_milli);
  const ready=lines.length>0 && lines.every((line,index)=>line.name.trim() && line.unit.trim() &&
    totals[index]!==null && !line.basisNeedsReview && !line.unitNeedsReview && !priceConflicts[line.id]) &&
    (paymentMethod==='cash' || (isSupplier?Boolean(retailerContactId):Boolean(customerId)));
  useEffect(()=>{if(!lines.length)checkoutInProgress.current=false;},[lines.length]);

  function editLine(id:string,changes:Partial<CounterDraftLine>) {
    setLines((current)=>current.map((line)=>line.id===id?{...line,...changes}:line));
  }
  function matchName(name:string,unit:string) {
    const matches=catalog.filter((item)=>[item.name,...item.aliases].some((alias)=>normalized(alias)===normalized(name))
      && sameUnit(item.unit_name,unit));
    return matches.length===1?matches[0]:null;
  }
  function addText(value:string) {
    const result=parseCounterTranscript(value,catalog);
    const added=result.lines.map((line):CounterDraftLine=>({id:randomUUID(),productId:line.product_id,
      name:line.product_name,unit:line.unit_name,quantity:decimal(line.quantity_milli,3),
      amount:line.amount_paise===null?'':decimal(line.amount_paise,2),priceBasis:line.price_basis,
      discount:'0',basisNeedsReview:line.basis_needs_review,unitNeedsReview:line.unit_needs_review,
      spokenPrice:line.spoken_price,evidence:line.evidence}));
    if(added.length) setLines((current)=>[...current,...added]);
    setTranscript(value);setUnparsed(result.unparsed);
    setNotice(added.length?`${added.length} editable item${added.length===1?'':'s'} added. Check prices before checkout.`:null);
    if(!added.length) setError('Could not find a quantity and product. Add the item manually below.');
    else setError(null);
    return added.map((line)=>line.id);
  }

  async function verifyFastDraft(uri:string,firstText:string,ids:string[]) {
    if(!session) return;
    const generation=billGeneration.current;
    setTranscribing(true);
    try {
      const result=await counterApi.transcribe(session.access_token,
        {uri,name:'counter.wav',mimeType:'audio/wav'});
      if(generation!==billGeneration.current) return;
      const rows=(text:string)=>parseCounterTranscript(text,catalog).lines.map((line)=>({
        name:normalized(line.product_name),unit:line.unit_name,quantity:line.quantity_milli,
        price:line.amount_paise,basis:line.price_basis}));
      const checked=rows(result.transcript);
      if(!checked.length) setNotice('Whisper could not make bill lines. Keep and check the fast draft.');
      else if(!betterCounterAlternative(firstText,result.transcript,catalog))
        setNotice('Whisper did not improve the fast draft. Check the visible bill lines.');
      else if(JSON.stringify(checked)!==JSON.stringify(rows(firstText))) {
        setCloudSuggestion({text:result.transcript,ids});
        setNotice('Whisper heard different words. Compare both versions before checkout.');
      } else setNotice('Fast draft and Whisper bill lines agree. Check the prices before checkout.');
    } catch(cause) {setNotice(`Fast draft is ready. AI check failed: ${errorText(cause)}`);}
    finally {setTranscribing(false);try {const file=new File(uri);if(file.exists) file.delete();} catch { /* Cleanup. */ }}
  }
  async function startFastRecording() {
    if(!consent) {setError('Record only after everyone who may be heard agrees.');return;}
    if(!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
      await startRecording();return;
    }
    try {
      const permission=await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if(!permission.granted) throw new Error('Allow microphone access to dictate a bill');
      fastSegments.current=[];fastAlternatives.current=[];fastPartial.current='';fastAudioUri.current=null;fastConfidence.current=-1;
      setLiveText('');setCloudSuggestion(null);setError(null);setNotice(null);
      fastActive.current=true;setFastRecording(true);
      ExpoSpeechRecognitionModule.start({lang:'hi-IN',interimResults:true,continuous:true,maxAlternatives:3,
        contextualStrings:[...catalog.flatMap((product)=>[product.name,...product.aliases]),
          'Goodrick tea','गुडरिक चाय'].slice(0,100),
        recordingOptions:{persist:ExpoSpeechRecognitionModule.supportsRecording()},
        volumeChangeEventOptions:{enabled:true,intervalMillis:180}});
    } catch(cause){fastActive.current=false;setFastRecording(false);setError(errorText(cause));}
  }
  function useCloudSuggestion() {
    if(!cloudSuggestion) return;
    const {text,ids}=cloudSuggestion;
    setLines((current)=>current.filter((line)=>!ids.includes(line.id)));
    addText(text);setCloudSuggestion(null);
  }

  async function transcribe(sample:{uri:string;name:string;mimeType:string;file?:globalThis.File}) {
    if(!session) return;
    setTranscribing(true);setError(null);setNotice(null);
    try {const result=await counterApi.transcribe(session.access_token,sample);addText(result.transcript);}
    catch(cause){setError(errorText(cause));}
    finally {
      setTranscribing(false);
      if(Platform.OS!=='web') try {const file=new File(sample.uri);if(file.exists) file.delete();} catch { /* OS cache cleanup. */ }
    }
  }
  async function startRecording() {
    if(!consent) {setError('Record only after everyone who may be heard agrees.');return;}
    setError(null);setNotice(null);
    try {
      if(Platform.OS==='web') {
        const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
        const preferred=['audio/webm;codecs=opus','audio/webm','audio/mp4'].find((item)=>MediaRecorder.isTypeSupported(item));
        const media=new MediaRecorder(stream,preferred?{mimeType:preferred}:undefined);
        webChunks.current=[];webRecorder.current=media;
        media.ondataavailable=(event)=>{if(event.data.size) webChunks.current.push(event.data);};
        media.onstop=()=>{
          stream.getTracks().forEach((track)=>track.stop());
          const mimeType=media.mimeType.startsWith('audio/mp4')?'audio/mp4':'audio/webm';
          const name=mimeType==='audio/mp4'?'counter.mp4':'counter.webm';
          const file=new globalThis.File(webChunks.current,name,{type:mimeType});
          void transcribe({uri:'',name,mimeType,file});
        };
        media.start();
      } else {
        const permission=await requestRecordingPermissionsAsync();
        if(!permission.granted) throw new Error('Allow microphone access to dictate a bill');
        await setAudioModeAsync({allowsRecording:true,playsInSilentMode:true});
        await recorder.prepareToRecordAsync();recorder.record();
      }
      recordStarted.current=Date.now();setRecordedSeconds(0);setRecording(true);
    } catch(cause){setError(errorText(cause));}
  }
  async function stopRecording() {
    try {
      if(Platform.OS==='web') webRecorder.current?.stop();
      else {await recorder.stop();if(!recorder.uri) throw new Error('Recording was not saved');
        void transcribe({uri:recorder.uri,name:'counter.m4a',mimeType:'audio/mp4'});}
    } catch(cause){setError(errorText(cause));}
    finally {setRecording(false);}
  }
  function toggleVoice() {
    if(fastRecording) ExpoSpeechRecognitionModule.stop();
    else if(recording) void stopRecording();
    else if(Platform.OS==='android') void startFastRecording();
    else void startRecording();
  }

  async function holdBill() {
    if(!userId || !lines.length) return;
    const bill:HeldCounterBill={id:activeHeldId??randomUUID(),lines,customerId,
      retailerContactId,phone,savedAt:new Date().toISOString()};
    try {await counterStore.saveHeld(userId,bill);setHeld(await counterStore.held(userId));
      billGeneration.current++;setCloudSuggestion(null);
      setLines([]);setActiveHeldId(null);setCustomerId(null);setRetailerContactId(null);setPhone('');
      setNotice('Bill held safely on this device.');}
    catch(cause){setError(errorText(cause));}
  }
  function resumeBill(bill:HeldCounterBill) {
    if(lines.length) {setError('Hold or finish the current bill before opening another.');setHeldOpen(false);return;}
    billGeneration.current++;setCloudSuggestion(null);
    setLines(bill.lines);setCustomerId(bill.customerId);setRetailerContactId(bill.retailerContactId);
    setPhone(bill.phone);setActiveHeldId(bill.id);setHeldOpen(false);setNotice('Held bill resumed.');
  }
  async function syncSale(input:CounterSaleInput) {
    if(!session) return;
    try {
      const result=await counterApi.checkout(session.access_token,input);
      setLastSale(result.sale);setSales((current)=>[result.sale,...current.filter((sale)=>sale.id!==result.sale.id)]);
      if(result.products.length) {
        const changed=new Map(result.products.map((product)=>[product.id,product]));
        setCatalog((current)=>current.map((product)=>changed.has(product.id)?
          {...product,...changed.get(product.id)}:product));
        void counterStore.patchCatalog(userId,result.products).catch(()=>undefined);
      }
      setNotice(`Receipt #${result.sale.receipt_number} saved. ${input.payment_method==='cash'?'Cash recorded.':'Credit added to khata.'}`);
      await counterStore.removeSale(userId,input.id);
      setPending((current)=>current.filter((sale)=>sale.id!==input.id));
    } catch(cause) {
      const problem=cause instanceof CounterApiError && cause.status<500
        ? `Needs review: ${cause.message}`:errorText(cause);
      await counterStore.saleError(userId,input.id,problem);
      setPending(await counterStore.pendingSales(userId));
      setError(`Sale saved on this device but has not synced: ${problem}`);
    }
  }
  async function flushPending() {
    if(!session) return;
    for(const item of await counterStore.pendingSales(userId)) {
      if(item.lastError?.startsWith('Needs review:')) continue;
      await syncSale(item.input);
    }
  }
  async function restorePending(item:PendingCounterSale) {
    if(lines.length) {setError('Hold or finish the current bill before restoring this sale.');return;}
    const restored:CounterDraftLine[]=item.input.lines.map((line)=>({
      id:randomUUID(),productId:line.product_id,name:line.product_name,unit:line.unit_name,
      quantity:decimal(line.quantity_milli,3),amount:decimal(
        line.price_basis==='per_unit'?line.rate_paise:line.line_total_paise,2),
      priceBasis:line.price_basis,discount:decimal(line.discount_bps,2),
      basisNeedsReview:false,unitNeedsReview:false,spokenPrice:null,evidence:''
    }));
    billGeneration.current++;setCloudSuggestion(null);
    setLines(restored);setPaymentMethod(item.input.payment_method);
    setCustomerId(item.input.customer_id);setRetailerContactId(item.input.retailer_contact_id);
    await counterStore.removeSale(userId,item.id);
    setPending(await counterStore.pendingSales(userId));
    setNotice('Sale restored for correction. Check each line before checkout.');setError(null);
  }
  async function checkout(method:'cash'|'credit') {
    if(!userId || !ready) {setError('Check each product, quantity and price before checkout.');return;}
    if(checkoutInProgress.current)return;
    checkoutInProgress.current=true;
    let saved=false;
    const input:CounterSaleInput={id:randomUUID(),payment_method:method,
      customer_id:method==='credit'&&!isSupplier?customerId:null,
      retailer_contact_id:method==='credit'&&isSupplier?retailerContactId:null,
      expected_total_paise:total,lines:lines.map((line)=>({...{product_id:line.productId,
        product_name:line.name.trim(),unit_name:line.unit.trim(),quantity_milli:qty(line.quantity),
        discount_bps:parseDecimal(line.discount,2,'discount')},
        ...(line.priceBasis==='per_unit'
          ?{price_basis:'per_unit' as const,rate_paise:money(line.amount)}
          :{price_basis:'line_total' as const,line_total_paise:money(line.amount)})}))};
    try {
      await counterStore.queueSale(userId,input);
      saved=true;
      const heldId=activeHeldId;
      billGeneration.current++;setCloudSuggestion(null);
      setPending((current)=>current.some((sale)=>sale.id===input.id)?current:[...current,
        {id:input.id,input,createdAt:new Date().toISOString(),lastError:null}]);
      if(heldId)setHeld((current)=>current.filter((bill)=>bill.id!==heldId));
      setLines([]);setActiveHeldId(null);setCustomerId(null);setRetailerContactId(null);
      setLastSale(null);
      setNotice('Sale saved on this device. Ready for the next customer; syncing receipt and stock.');setError(null);
      void (async()=>{
        if(heldId)try {await counterStore.removeHeld(userId,heldId);}
          catch {setError('Sale saved, but the held bill could not be removed from local storage.');}
        await syncSale(input);
      })();
    } catch(cause){setError(`Could not save the sale on this device: ${errorText(cause)}`);}
    finally {if(!saved)checkoutInProgress.current=false;}
  }

  function clearProductForm() {setProductEditId(null);setProductName('');setProductUnit('pc');
    setProductAliases('');setProductPrice('');setInitialStock('');setReorderPoint('');setProductSupplierId(null);}
  function editProduct(product:CounterProduct) {setProductEditId(product.id);setProductName(product.name);
    setProductUnit(product.unit_name);setProductAliases(product.aliases.join(', '));
    setProductPrice(decimal(product.price_paise,2));setInitialStock('');
    setReorderPoint(product.reorder_point_milli===null?'':decimal(product.reorder_point_milli,3));
    setProductSupplierId(product.supplier_business_id);setCatalogOpen(true);}
  async function saveProduct() {
    if(!session) return;
    setBusy(true);setError(null);
    try {
      const core={name:productName.trim(),aliases:productAliases.split(',').map((item)=>item.trim()).filter(Boolean),
        unit_name:productUnit.trim(),price_paise:money(productPrice),
        reorder_point_milli:reorderPoint.trim()?qty(reorderPoint):null,
        supplier_business_id:productSupplierId};
      if(!core.name || !core.unit_name) throw new Error('Enter a product name and selling unit');
      if(productEditId) await counterApi.updateProduct(session.access_token,productEditId,core);
      else await counterApi.createProduct(session.access_token,{...core,
        initial_stock_milli:initialStock.trim()?qty(initialStock):null});
      const fresh=(await counterApi.products(session.access_token)).products;
      setCatalog(fresh);await counterStore.saveCatalog(userId,fresh);clearProductForm();
      setNotice('Counter product saved. Its name and aliases now work in voice billing.');
    } catch(cause){setError(errorText(cause));} finally {setBusy(false);}
  }
  async function adjustStock() {
    if(!session || !stockProductId) return;
    setBusy(true);setError(null);
    try {const change=stockChange.trim();const sign=change.startsWith('-')?-1:1;
      const milli=qty(change.replace(/^[+-]/,''))*sign;
      await counterApi.adjustStock(session.access_token,stockProductId,milli,null,randomUUID());
      const fresh=(await counterApi.products(session.access_token)).products;
      setCatalog(fresh);await counterStore.saveCatalog(userId,fresh);
      setStockChange('');setStockProductId(null);setNotice('Stock adjusted.');
    } catch(cause){setError(errorText(cause));} finally {setBusy(false);}
  }
  async function addCustomer() {
    if(!session) return;
    const name=typed.trim();
    if(!name) {setError('Enter the customer name in the quick text field first.');return;}
    try {const saved=await counterApi.createCustomer(session.access_token,name,null);
      setCustomers((current)=>[...current,saved.customer]);setCustomerId(saved.customer.id);
      setTyped('');setNotice('Customer added to khata.');}
    catch(cause){setError(errorText(cause));}
  }
  async function shareReceipt(action:'download'|'share'|'whatsapp') {
    if(!session || !lastSale) return;
    try {
      if(action==='whatsapp') {
        if(!/^[0-9]{10}$/.test(phone)) throw new Error('Enter a 10-digit mobile number');
        await counterApi.whatsappText(phone,lastSale);return;
      }
      const pdf=await counterApi.receiptPdf(session.access_token,lastSale);
      if(action==='download') await counterApi.downloadReceipt(pdf);
      else await counterApi.shareReceipt(pdf);
    } catch(cause){setError(errorText(cause));}
  }
  async function leaveCounter() {
    if(!session) return;
    try {await counterApi.setMode(session.access_token,'wholesale');}
    catch { /* The dashboard remains available when offline. */ }
    navigation.navigate(isSupplier?'SupplierDashboard':'RetailerDashboard');
  }

  return <Screen>
    <View style={styles.top}><View style={styles.topCopy}><Text style={styles.eyebrow}>RETAIL COUNTER MODE</Text>
      <Text style={styles.title}>Bill the customer in front of you</Text>
      <Text style={styles.hint}>Speak or type items, check the editable lines, then save the cash or credit sale.</Text></View>
      <AppButton title="Wholesale workspace" variant="secondary" onPress={()=>void leaveCounter()} /></View>
    {offline?<Text style={styles.warning}>Offline. Saved catalog and held bills remain available; sales sync when connected.</Text>:null}
    <Notice error={error} message={notice} />
    <View style={styles.statRow}><AppCard style={styles.stat}><Text style={styles.hint}>CURRENT BILL</Text>
      <Text style={styles.total}>{rupees(total)}</Text><Text style={styles.hint}>{lines.length} item{lines.length===1?'':'s'}</Text></AppCard>
      <AppCard style={styles.stat}><Text style={styles.hint}>HELD / PENDING</Text>
        <Text style={styles.statNumber}>{held.length} / {pending.length}</Text>
        <Row><AppButton title="Held bills" variant="secondary" onPress={()=>setHeldOpen(true)} />
          <AppButton title="Sync" variant="secondary" onPress={()=>void flushPending()} /></Row></AppCard></View>
    <AppCard style={styles.card}>
      <Text style={styles.heading}>Bill by voice</Text>
      <Text style={styles.hint}>Clear speech gives a fast draft. Unclear words or prices stay editable before checkout.</Text>
      <Pressable accessibilityRole="checkbox" accessibilityState={{checked:consent}} onPress={()=>setConsent(!consent)}>
        <Text style={styles.consent}>{consent?'☑':'☐'} Everyone who may be heard agrees to recording and speech processing.</Text>
      </Pressable>
      <Text style={styles.hint}>Speak each item with quantity and price. Check the editable draft before checkout.</Text>
      <Animated.View style={{transform:[{scale:micPulse}]}}><Pressable accessibilityRole="button"
        accessibilityLabel={fastRecording||recording?'Finish speaking':'Start speaking'}
        accessibilityState={{disabled:transcribing}}
        disabled={transcribing} onPress={toggleVoice}
        style={({pressed})=>[styles.voiceButton,(fastRecording||recording)&&styles.voiceButtonActive,
          (pressed||transcribing)&&styles.voiceButtonPressed]}>
        <View style={styles.voiceIcon}><AppIcon name="mic" size={22} color={colors.surface} /></View>
        <View style={styles.voiceCopy}><Text style={styles.voiceTitle}>
          {fastRecording||recording?'Finish speaking':'Speak to make a bill'}</Text>
          <Text style={styles.voiceSubtitle}>{fastRecording||recording?'Listening now · tap when done':
            'One tap to start, one tap to finish'}</Text></View>
      </Pressable></Animated.View>
      {fastRecording?<CounterMicMeter />:null}
      {liveText?<View style={styles.item}><Text style={styles.itemTitle}>Live: {liveText}</Text>
        {livePreview?.lines.map((line,index)=><Text key={index} style={styles.hint}>
          {line.product_name} · {line.quantity_milli/1000} {line.unit_name==='pc'?'piece':line.unit_name} · {line.amount_paise===null?'Price missing':`₹${(line.amount_paise/100).toFixed(2)}`}
        </Text>)}</View>:null}
      {recording?<Text style={styles.hint}>Recording · {recordedSeconds}s</Text>:null}
      {transcribing?<Row><ActivityIndicator color={colors.primary} /><Text style={styles.hint}>
        {lines.length?'Checking uncertain words…':'Transcribing speech…'}</Text></Row>:null}
      {cloudSuggestion?<View style={styles.item}><Text style={styles.itemTitle}>Whisper heard something different:</Text>
        <Text style={styles.hint}>{cloudSuggestion.text}</Text>
        <Row><AppButton title="Use Whisper version" onPress={useCloudSuggestion} />
          <AppButton title="Keep fast draft" variant="secondary" onPress={()=>setCloudSuggestion(null)} /></Row>
      </View>:null}
      <AppButton title={showType?'Hide typed entry':'Type a quick bill instead'} variant="secondary"
        onPress={()=>setShowType(!showType)} />
      {showType?<><AppField label="Quick bill phrase" value={typed} onChangeText={setTyped}
        placeholder="3 packet ABC Biscuit 20 rupees" multiline />
        <AppButton title="Add items from text" disabled={!typed.trim()} onPress={()=>{addText(typed);setTyped('');}} /></>:null}
      {transcript?<Text style={styles.hint}>Heard: {transcript}</Text>:null}
      {unparsed.length?<Text style={styles.warning}>Add manually: {unparsed.join(' · ')}</Text>:null}
    </AppCard>
    <AppCard style={styles.card}>
      <View style={styles.rowBetween}><Text style={styles.heading}>Bill items</Text>
        <AppButton title="Add item" variant="secondary" icon="plus" onPress={()=>setLines((current)=>[...current,blank()])} /></View>
      {!lines.length?<Text style={styles.hint}>No items yet. Record a bill, type a phrase, or add a line manually.</Text>:null}
      {lines.map((line,index)=>{
        const amounts=itemAmounts(line);
        const rate=spokenRate(line.spokenPrice);
        const matches=catalog.filter((product)=>[product.name,...product.aliases]
          .some((alias)=>normalized(alias)===normalized(line.name)) && sameUnit(product.unit_name,line.unit));
        return <View key={line.id} style={styles.item}>
          <View style={styles.rowBetween}><Text style={styles.itemTitle}>Item {index+1}{line.productId?' · Catalog':' · Ad-hoc'}</Text>
            <AppButton title="Remove" variant="secondary" onPress={()=>setLines((current)=>current.filter((item)=>item.id!==line.id))} /></View>
          <AppField label="Product" value={line.name} onChangeText={(value)=>{
            const found=matchName(value,line.unit);editLine(line.id,{name:value,productId:found?.id??null});}} />
          {!line.productId && matches.map((product)=><Choice key={product.id}
            title={`Link to ${product.name}`} selected={false} onPress={()=>editLine(line.id,{productId:product.id,
              name:product.name,unit:product.unit_name,amount:line.amount||decimal(product.price_paise,2)})} />)}
          <View style={styles.fields}><View style={styles.field}><AppField label="Quantity" value={line.quantity}
            keyboardType="decimal-pad" onChangeText={(value)=>editLine(line.id,{quantity:value})} /></View>
            <View style={styles.field}><AppField label="Unit" value={line.unit==='pc'?'piece':line.unit}
              onChangeText={(value)=>editLine(line.id,{unit:normalized(value)==='piece'?'pc':value,productId:null})} /></View>
            <View style={styles.field}><AppField label={line.priceBasis==='per_unit'?'Price per unit ₹':'Line total ₹'}
              value={line.amount} keyboardType="decimal-pad" onChangeText={(value)=>{
                editLine(line.id,{amount:value,unitNeedsReview:false});
                setPriceConflicts((current)=>{if(!current[line.id]) return current;
                  const next={...current};delete next[line.id];return next;});
              }} /></View>
            <View style={styles.field}><AppField label="Discount %" value={line.discount}
              keyboardType="decimal-pad" onChangeText={(value)=>editLine(line.id,{discount:value})} /></View></View>
          {priceConflicts[line.id]?<View style={styles.reviewBox}>
            <Text style={styles.warning}>The phone heard different prices. Choose the one you said before checkout.</Text>
            <Row>{priceConflicts[line.id]!.map((amount)=><Choice key={amount}
              title={`₹${(amount/100).toFixed(2)}`} selected={false} onPress={()=>{
                editLine(line.id,{amount:decimal(amount,2)});
                setPriceConflicts((current)=>{const next={...current};delete next[line.id];return next;});
              }} />)}</Row>
          </View>:null}
          {line.basisNeedsReview?<Text style={styles.warning}>Was ₹{line.amount} for each unit or for this whole line? Tap one option.</Text>:null}
          {line.unitNeedsReview?<View style={styles.reviewBox}>
            <Text style={styles.warning}>You said {line.quantity} {line.unit} at {line.spokenPrice}.
              The quantity and rate use different units, so there is no safe total yet.</Text>
            {rate && !sameUnit(rate.unit,line.unit)?<AppButton title={`I meant ${line.quantity} ${rate.unit}`}
              variant="secondary" onPress={()=>editLine(line.id,{unit:rate.unit,amount:rate.amount,
                productId:null,priceBasis:'per_unit',basisNeedsReview:false,unitNeedsReview:false})} />:null}
            <Text style={styles.hint}>Otherwise, enter the price per {line.unit} above. No automatic unit conversion is assumed.</Text>
          </View>:null}
          <Row><Choice title="Price per unit" selected={line.priceBasis==='per_unit'&&!line.basisNeedsReview}
            onPress={()=>editLine(line.id,{priceBasis:'per_unit',basisNeedsReview:false})} />
            <Choice title="Price for whole line" selected={line.priceBasis==='line_total'&&!line.basisNeedsReview}
              onPress={()=>editLine(line.id,{priceBasis:'line_total',basisNeedsReview:false})} /></Row>
          {amounts?<><Text style={styles.hint}>Gross {rupees(amounts.gross_paise)} · Discount {rupees(amounts.discount_paise)}</Text>
            <Text style={styles.lineTotal}>Line total {rupees(amounts.total_paise)}</Text></>:
            <Text style={styles.lineTotal}>Enter a valid quantity and price</Text>}
          {line.evidence?<Text style={styles.hint}>Heard: {line.evidence}</Text>:null}
        </View>;
      })}
      <View style={styles.rowBetween}><Text style={styles.heading}>Total</Text><Text style={styles.total}>{rupees(total)}</Text></View>
      <Text style={styles.hint}>Quick counter receipts use the spoken or saved price. Tax invoices remain in Wholesale Mode.</Text>
    </AppCard>
    <AppCard style={styles.card}>
      <Text style={styles.heading}>Checkout</Text>
      <Row><Choice title="Cash" selected={paymentMethod==='cash'} onPress={()=>setPaymentMethod('cash')} />
        <Choice title="Customer khata" selected={paymentMethod==='credit'} onPress={()=>setPaymentMethod('credit')} /></Row>
      {paymentMethod==='credit'?isSupplier?<><Text style={styles.hint}>Select a connected retailer. This sale appears in your wholesale retailer ledger.</Text>
        <Row>{tradeContacts.map((contact)=><Choice key={contact.id} title={contact.name}
          selected={retailerContactId===contact.id} onPress={()=>setRetailerContactId(contact.id)} />)}</Row>
        {!tradeContacts.length?<Text style={styles.warning}>Connect a retailer before making a trade credit sale.</Text>:null}</>:
        <><Text style={styles.hint}>Select a regular customer for store khata.</Text>
          <Row>{customers.map((customer)=><Choice key={customer.id}
            title={`${customer.name} · due ${rupees(customer.balance_paise)}`}
            selected={customerId===customer.id} onPress={()=>setCustomerId(customer.id)} />)}</Row>
          <AppField label="New customer name" value={typed} onChangeText={setTyped} />
          <AppButton title="Add customer" variant="secondary" disabled={!typed.trim()} onPress={()=>void addCustomer()} /></>:null}
      <Row><AppButton title="Hold bill" variant="secondary" disabled={!lines.length} onPress={()=>void holdBill()} />
        <AppButton title={paymentMethod==='cash'?'Cash & Done':'Add to khata'} icon="check"
          disabled={!ready} onPress={()=>void checkout(paymentMethod)} /></Row>
      {!ready && lines.length?<Text style={styles.warning}>Complete and check every item and buyer before checkout. No popup is required.</Text>:null}
    </AppCard>
    {pending.length?<AppCard style={styles.card}><Text style={styles.heading}>Sale saved · receipt syncing</Text>
      {pending.map((sale)=><View key={sale.id} style={styles.catalogRow}>
        <Text style={sale.lastError?.startsWith('Needs review:')?styles.warning:styles.hint}>
          {rupees(sale.input.expected_total_paise)} · {sale.lastError??'Saved on this device; waiting for official receipt'}
        </Text>
        {sale.lastError?.startsWith('Needs review:')?<AppButton title="Edit this sale" variant="secondary"
          onPress={()=>void restorePending(sale)} />:null}
      </View>)}<AppButton title="Retry sync" variant="secondary" onPress={()=>void flushPending()} /></AppCard>:null}
    {lastSale?<AppCard style={styles.card}><Text style={styles.heading}>Receipt #{lastSale.receipt_number} ready</Text>
      <Text style={styles.hint}>{rupees(lastSale.total_paise)} · {lastSale.payment_method==='cash'?'Cash paid':'Khata credit'}</Text>
      <Row><AppButton title="Download PDF" variant="secondary" onPress={()=>void shareReceipt('download')} />
        <AppButton title="Share PDF" variant="secondary" onPress={()=>void shareReceipt('share')} /></Row>
      <AppField label="Customer WhatsApp number (optional)" value={phone} onChangeText={setPhone}
        keyboardType="phone-pad" maxLength={10} placeholder="10-digit number" />
      <AppButton title="Open WhatsApp message" variant="secondary" disabled={!/^[0-9]{10}$/.test(phone)}
        onPress={()=>void shareReceipt('whatsapp')} />
      <Text style={styles.hint}>Share PDF lets you choose WhatsApp or another app. The number button opens a prefilled text message.</Text>
    </AppCard>:null}
    {lowStock.length?<AppCard style={styles.card}><Text style={styles.heading}>Low stock</Text>
      {lowStock.map((product)=><Text key={product.id} style={styles.warning}>{product.name} · {decimal(product.stock_quantity_milli!,3)} {product.unit_name} left</Text>)}
      {lowStock.some((item)=>item.supplier_business_id)?<AppButton title="Call supplier to restock" icon="call"
        onPress={()=>navigation.navigate('Calls',{startSupplierId:lowStock.find((item)=>item.supplier_business_id)?.supplier_business_id??undefined})} />:
        <Text style={styles.hint}>Link a supplier to a counter product to enable a restock call.</Text>}</AppCard>:null}
    <AppCard style={styles.card}><View style={styles.rowBetween}><Text style={styles.heading}>Counter catalog</Text>
      <AppButton title={catalogOpen?'Close':'Manage'} variant="secondary" onPress={()=>setCatalogOpen(!catalogOpen)} /></View>
      <Text style={styles.hint}>{catalog.length} saved product{catalog.length===1?'':'s'}. Spoken items outside the catalog still go on the bill.</Text>
      {catalogOpen?<>
        {isSupplier?<AppButton title="Import wholesale catalog" variant="secondary" onPress={()=>void (async()=>{
          if(!session)return;try {await counterApi.importWholesale(session.access_token);await refresh();
            setNotice('Wholesale products are available for counter billing.');} catch(cause){setError(errorText(cause));}})()} />:null}
        <Text style={styles.itemTitle}>{productEditId?'Edit counter product':'Add counter product'}</Text>
        <AppField label="Product name" value={productName} onChangeText={setProductName} />
        <View style={styles.fields}><View style={styles.field}><AppField label="Selling unit" value={productUnit} onChangeText={setProductUnit} /></View>
          <View style={styles.field}><AppField label="Price per unit ₹" value={productPrice} keyboardType="decimal-pad" onChangeText={setProductPrice} /></View>
          {!productEditId?<View style={styles.field}><AppField label="Opening stock (optional)" value={initialStock}
            keyboardType="decimal-pad" onChangeText={setInitialStock} /></View>:null}
          <View style={styles.field}><AppField label="Low-stock point (optional)" value={reorderPoint}
            keyboardType="decimal-pad" onChangeText={setReorderPoint} /></View></View>
        <AppField label="Voice aliases (comma separated)" value={productAliases} onChangeText={setProductAliases} />
        {!isSupplier && suppliers.length?<><Text style={styles.hint}>Supplier for one-tap restock call</Text>
          <Row><Choice title="No supplier" selected={!productSupplierId} onPress={()=>setProductSupplierId(null)} />
            {suppliers.map((supplier)=><Choice key={supplier.id} title={supplier.name}
              selected={productSupplierId===supplier.id} onPress={()=>setProductSupplierId(supplier.id)} />)}</Row></>:null}
        <Row><AppButton title={productEditId?'Save changes':'Add product'} disabled={busy||!productName.trim()||!productPrice.trim()}
          onPress={()=>void saveProduct()} /><AppButton title="Clear form" variant="secondary" onPress={clearProductForm} /></Row>
        {catalog.map((product)=><View key={product.id} style={styles.catalogRow}>
          <Text style={styles.itemTitle}>{product.name}</Text>
          <Text style={styles.hint}>{rupees(product.price_paise)}/{product.unit_name} · Stock {product.stock_quantity_milli===null?'not tracked':decimal(product.stock_quantity_milli,3)}</Text>
          {!product.wholesale_product_unit_id?<AppButton title="Edit" variant="secondary" onPress={()=>editProduct(product)} />:null}
        </View>)}
        <Text style={styles.itemTitle}>Adjust tracked stock</Text>
        <Row>{catalog.filter((product)=>!product.wholesale_product_unit_id).map((product)=><Choice key={product.id}
          title={product.name} selected={stockProductId===product.id} onPress={()=>setStockProductId(product.id)} />)}</Row>
        <AppField label="Change in selling units (+ or -)" value={stockChange} onChangeText={setStockChange}
          keyboardType="numbers-and-punctuation" placeholder="10 or -2" />
        <AppButton title="Apply stock change" variant="secondary" disabled={!stockProductId||!stockChange.trim()||busy}
          onPress={()=>void adjustStock()} />
      </>:null}
    </AppCard>
    {sales.length?<AppCard style={styles.card}><Text style={styles.heading}>Recent counter receipts</Text>
      {sales.slice(0,10).map((sale)=><Pressable accessibilityRole="button" key={sale.id}
        onPress={()=>setLastSale(sale)} style={styles.catalogRow}><Text style={styles.itemTitle}>#{sale.receipt_number} · {rupees(sale.total_paise)}</Text>
        <Text style={styles.hint}>{sale.customer_name??(sale.payment_method==='cash'?'Walk-in cash':'Credit')} · {new Date(sale.created_at).toLocaleDateString('en-IN')}</Text></Pressable>)}</AppCard>:null}
    <Modal visible={heldOpen} transparent animationType="slide" onRequestClose={()=>setHeldOpen(false)}>
      <View style={styles.modalShade}><View style={styles.drawer}>
        <View style={styles.rowBetween}><Text style={styles.heading}>Held bills</Text>
          <AppButton title="Close" variant="secondary" onPress={()=>setHeldOpen(false)} /></View>
        <ScrollView>{held.length?held.map((bill)=><Pressable key={bill.id} accessibilityRole="button"
          onPress={()=>resumeBill(bill)} style={styles.catalogRow}>
          <Text style={styles.itemTitle}>{bill.lines.length} items · {rupees(bill.lines.reduce((sum,line)=>sum+(itemTotal(line)??0),0))}</Text>
          <Text style={styles.hint}>{new Date(bill.savedAt).toLocaleString('en-IN')}</Text>
        </Pressable>):<Text style={styles.hint}>No held bills.</Text>}</ScrollView>
      </View></View>
    </Modal>
  </Screen>;
}

const styles=StyleSheet.create({
  top:{flexDirection:'row',alignItems:'flex-start',justifyContent:'space-between',flexWrap:'wrap',gap:spacing.md},
  topCopy:{flex:1,minWidth:240,gap:spacing.xs},eyebrow:{fontSize:type.caption,fontWeight:'900',color:colors.primaryDark,letterSpacing:1.2},
  title:{fontSize:type.title,fontWeight:'800',color:colors.ink},hint:{fontSize:type.caption,color:colors.muted,lineHeight:20},
  warning:{fontSize:type.label,color:colors.error,lineHeight:21},consent:{fontSize:type.label,color:colors.ink,paddingVertical:spacing.sm},
  statRow:{flexDirection:'row',flexWrap:'wrap',gap:spacing.md},stat:{flexGrow:1,flexBasis:260,gap:spacing.sm},
  statNumber:{fontSize:28,fontWeight:'800',color:colors.ink},total:{fontSize:29,fontWeight:'900',color:colors.primaryDark},
  card:{gap:spacing.md},heading:{fontSize:type.heading,fontWeight:'800',color:colors.ink},
  voiceButton:{minHeight:78,borderRadius:radius.lg,backgroundColor:colors.primary,padding:spacing.lg,
    flexDirection:'row',alignItems:'center',gap:spacing.md},
  voiceButtonActive:{backgroundColor:colors.primaryDark},voiceButtonPressed:{opacity:0.75},
  voiceIcon:{width:44,height:44,borderRadius:22,backgroundColor:'#FFFFFF33',alignItems:'center',justifyContent:'center'},
  voiceCopy:{flex:1,gap:spacing.xs},voiceTitle:{fontSize:type.body+2,fontWeight:'900',color:colors.surface},
  voiceSubtitle:{fontSize:type.caption,color:'#E6F8F0'},
  micFeedback:{gap:spacing.xs},micTrack:{height:6,borderRadius:3,backgroundColor:colors.primarySoft,overflow:'hidden'},
  micFill:{height:6,borderRadius:3,backgroundColor:colors.primary},
  rowBetween:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:spacing.sm},
  item:{borderWidth:1,borderColor:colors.border,borderRadius:radius.md,padding:spacing.md,gap:spacing.md,backgroundColor:'#FBFDFB'},
  reviewBox:{borderWidth:1,borderColor:colors.amber,borderRadius:radius.sm,
    padding:spacing.md,gap:spacing.sm,backgroundColor:colors.amberSoft},
  itemTitle:{fontSize:type.body,fontWeight:'800',color:colors.ink},fields:{flexDirection:'row',flexWrap:'wrap',gap:spacing.md},
  field:{flexGrow:1,flexBasis:155,minWidth:130},lineTotal:{fontSize:type.heading,fontWeight:'800',color:colors.primaryDark},
  catalogRow:{borderTopWidth:1,borderTopColor:colors.border,paddingTop:spacing.md,gap:spacing.xs,marginTop:spacing.sm},
  modalShade:{flex:1,justifyContent:'flex-end',backgroundColor:'#071C1888'},
  drawer:{backgroundColor:colors.surface,borderTopLeftRadius:radius.lg,borderTopRightRadius:radius.lg,
    padding:spacing.lg,gap:spacing.md,maxHeight:'75%'}
});
