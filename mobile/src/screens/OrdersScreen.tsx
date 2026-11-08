import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ActivityIndicator, Alert, AppState, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as Speech from 'expo-speech';
import QRCode from 'react-native-qrcode-svg';
import type { RootStackParams } from '../../App';
import { useAuth } from '../auth/AuthProvider';
import { AppButton } from '../components/AppButton';
import { AppCard } from '../components/AppCard';
import { AppField } from '../components/AppField';
import { AppIcon } from '../components/AppIcon';
import { Screen } from '../components/Screen';
import { StatusPill } from '../components/StatusPill';
import { accountApi, type RetailerLink } from '../services/accountApi';
import { commerceApi, type Contact, type DocumentKind, type Order, type OrderDetail, type Product,
  type PdfDocument, type ReceivedBill, type SentBill } from '../services/commerceApi';
import { businessStore, type PendingOperation } from '../services/businessStore';
import { dispatchOperation, flushBusinessQueue, paymentOperation, submitOrQueue } from '../services/businessSync';
import { operationsApi, type DispatchEvent, type DispatchStatus, type LedgerRow, type Payment } from '../services/operationsApi';
import { orderAppLink } from '../services/orderLinks';
import { colors, spacing, type } from '../theme/tokens';
import { Choice, Notice, Row, SectionTitle, decimal, displayQuantity, displayUnit, parseDecimal, rupees } from './CommerceCommon';

type LineForm = { source: 'catalog' | 'one_off'; product_unit_id: string; product_name: string; unit_name: string;
  gst_rate: string; hsn_code: string; quantity: string; rate: string; lineTotal: string;
  discount: string; instructions: string };
const newLine = (): LineForm => ({ source: 'catalog', product_unit_id: '', product_name: '', unit_name: '',
  gst_rate: '', hsn_code: '', quantity: '1', rate: '', lineTotal: '', discount: '0', instructions: '' });
type Props = NativeStackScreenProps<RootStackParams, 'Orders'>;

export function OrdersScreen({ navigation, route }: Props) {
  const { session, account } = useAuth(); const supplier = account?.business?.kind === 'supplier';
  const scrollViewRef = useRef<ScrollView>(null);
  const [orders, setOrders] = useState<Order[]>([]); const [contacts, setContacts] = useState<Contact[]>([]);
  const [links, setLinks] = useState<RetailerLink[]>([]); const [sentBills, setSentBills] = useState<SentBill[]>([]);
  const [receivedBills, setReceivedBills] = useState<ReceivedBill[]>([]);
  const [deliveryOpen, setDeliveryOpen] = useState(false); const [recipientSearch, setRecipientSearch] = useState('');
  const [chooseRecipientOpen, setChooseRecipientOpen] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [recipientId, setRecipientId] = useState(''); const [documentKind, setDocumentKind] = useState<DocumentKind>('confirmation');
  const [acknowledgeOtherRecipient, setAcknowledgeOtherRecipient] = useState(false);
  const [products, setProducts] = useState<Product[]>([]); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<OrderDetail | null>(null); const [formOpen, setFormOpen] = useState(false); const [editingId, setEditingId] = useState<string | null>(null);
  const [editingVersion,setEditingVersion]=useState<string|null>(null);
  const [contactId, setContactId] = useState(''); const [place, setPlace] = useState(''); const [instructions, setInstructions] = useState('');
  const [lines, setLines] = useState<LineForm[]>([newLine()]); const [paid, setPaid] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<'cash'|'upi'|'bank_transfer'|'card'|'cheque'|'other'>('cash');
  const [paymentReference, setPaymentReference] = useState(''); const [paymentNote, setPaymentNote] = useState('');
  const [paymentDate,setPaymentDate]=useState(new Date().toISOString().slice(0,10));
  const [payments, setPayments] = useState<Payment[]>([]); const [dispatchStatus, setDispatchStatus] = useState<DispatchStatus>('pending');
  const [dispatchEvents, setDispatchEvents] = useState<DispatchEvent[]>([]); const [dispatchNote, setDispatchNote] = useState('');
  const [ledger, setLedger] = useState<LedgerRow[]>([]); const [pendingOps, setPendingOps] = useState<PendingOperation[]>([]);
  const [orderSearch,setOrderSearch]=useState('');
  const [orderFilter,setOrderFilter]=useState<'all'|'draft'|'confirmed'|'invoiced'|'outstanding'>('all');
  const [billSearch,setBillSearch]=useState('');
  const [focusedDeliveryId,setFocusedDeliveryId]=useState<string|null>(null);
  const billSectionY=useRef(0);
  const paymentWaiting = detail ? pendingOps.some((op) => op.orderId === detail.order.id && op.kind === 'payment') : false;
  const dispatchWaiting = detail ? pendingOps.some((op) => op.orderId === detail.order.id && op.kind === 'dispatch') : false;
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null); const [message, setMessage] = useState<string | null>(null);
  const [shareDocument, setShareDocument] = useState<PdfDocument | null>(null);
  const [readingBill, setReadingBill] = useState(false);
  const [readbackLanguage, setReadbackLanguage] = useState<'hi-IN' | 'en-IN'>('hi-IN');
  useEffect(() => () => { Speech.stop(); }, []);
  useEffect(() => { Speech.stop(); setReadingBill(false); }, [detail?.order.id]);
  useFocusEffect(useCallback(() => () => { Speech.stop(); setReadingBill(false); }, []));

  function readBillAloud() {
    if (!detail || detail.order.status === 'draft') return;
    Speech.stop();
    const hindi = readbackLanguage === 'hi-IN';
    const items = detail.lines.map((line) => `${displayQuantity(line.quantity_milli, line.unit_name)} ${line.product_name}, ${rupees(line.total_paise)}`);
    const summary = hindi
      ? `बिल ${detail.order.invoice_number ?? detail.order.id.slice(0, 8)}। ${items.join('। ')}। कुल राशि ${rupees(detail.order.total_paise)}। बकाया ${rupees(detail.order.total_paise - detail.order.paid_paise)}।`
      : `Bill ${detail.order.invoice_number ?? detail.order.id.slice(0, 8)}. ${items.join('. ')}. Total ${rupees(detail.order.total_paise)}. Balance due ${rupees(detail.order.total_paise - detail.order.paid_paise)}.`;
    setReadingBill(true);
    Speech.speak(summary, { language: readbackLanguage, rate: 0.9,
      onDone: () => setReadingBill(false), onStopped: () => setReadingBill(false),
      onError: () => { setReadingBill(false); setError('Speech playback is unavailable on this device'); } });
  }

  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    const userId=session.user.id;
    try {
      const cached=await businessStore.load<Order[]>(userId,'orders','list');
      if(cached) setOrders(cached);
      if(supplier) {
        const [savedContacts,savedProducts,savedLedger]=await Promise.all([
          businessStore.load<Contact[]>(userId,'contacts','list'),businessStore.load<Product[]>(userId,'products','list'),
          businessStore.load<LedgerRow[]>(userId,'ledger','list')]);
        if(savedContacts) setContacts(savedContacts);if(savedProducts) setProducts(savedProducts);if(savedLedger) setLedger(savedLedger);
        await flushBusinessQueue(session.access_token,userId);
        setPendingOps(await businessStore.pending(userId));
      }
      const orderResult = await commerceApi.orders(session.access_token);
      setOrders(orderResult.orders);
      await businessStore.save(userId,'orders','list',orderResult.orders);
      if (supplier) {
        const [contactResult, productResult, linkResult, ledgerResult] = await Promise.all([
          commerceApi.contacts(session.access_token), commerceApi.products(session.access_token),
          accountApi.links(session.access_token),operationsApi.ledger(session.access_token)]);
        setContacts(contactResult.contacts.filter((contact) => !contact.archived_at));
        setProducts(productResult.products.filter((product) => !product.archived_at));
        setLedger(ledgerResult.retailers);
        await Promise.all([businessStore.save(userId,'contacts','list',contactResult.contacts.filter((contact) => !contact.archived_at)),
          businessStore.save(userId,'products','list',productResult.products.filter((product) => !product.archived_at)),
          businessStore.save(userId,'ledger','list',ledgerResult.retailers)]);
        setLinks(linkResult.links.filter((link) => link.status === 'active'));
      } else {
        const bills=(await commerceApi.receivedBills(session.access_token)).deliveries;
        setReceivedBills(bills);await businessStore.save(userId,'received_bills','list',bills);
      }
      setOffline(false);setError(null);
    } catch (cause) {
      setOffline(true);
      if(!supplier) {const saved=await businessStore.load<ReceivedBill[]>(userId,'received_bills','list');if(saved) setReceivedBills(saved);}
      setError(`Could not sync: ${cause instanceof Error ? cause.message : 'Connection unavailable'}. Showing saved records if available.`);
    }
    finally { setLoading(false); }
  }, [session, supplier]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useEffect(()=>{
    if(!session || !supplier) return;
    const sync=()=>{void flushBusinessQueue(session.access_token,session.user.id).then(async(result)=>{
      setPendingOps(await businessStore.pending(session.user.id));
      if(result.sent) await load();
    }).catch(()=>{});};
    const timer=setInterval(sync,30000);
    const subscription=AppState.addEventListener('change',(state)=>{if(state==='active') sync();});
    return()=>{clearInterval(timer);subscription.remove();};
  },[session,supplier,load]);
  const show = useCallback(async (id: string, openDelivery = false) => {
    if (!session) return;
    setBusy(true); setError(null);
    try {
      const [result, sent] = await Promise.all([commerceApi.order(session.access_token, id),
        supplier ? commerceApi.sentBills(session.access_token, id) : Promise.resolve({ deliveries: [] as SentBill[] })]);
      setDetail(result); setPaid(decimal(result.order.total_paise-result.order.paid_paise, 2));
      await businessStore.save(session.user.id,'order_detail',id,result);
      const [paymentResult,dispatchResult]=await Promise.all([
        supplier?operationsApi.payments(session.access_token,id):Promise.resolve({payments:[] as Payment[]}),
        operationsApi.dispatch(session.access_token,id)]);
      setPayments(paymentResult.payments);setDispatchStatus(dispatchResult.status);setDispatchEvents(dispatchResult.events);
      await businessStore.save(session.user.id,'operations',id,{payments:paymentResult.payments,dispatch:dispatchResult});
      setSentBills(sent.deliveries); setDeliveryOpen(openDelivery); setChooseRecipientOpen(false); setDetailsExpanded(false);
      setRecipientId(result.order.retailer_business_id ?? ''); setRecipientSearch('');
      setDocumentKind(result.order.status === 'invoiced' ? 'invoice' : 'confirmation');
      setAcknowledgeOtherRecipient(false);
      requestAnimationFrame(() => scrollViewRef.current?.scrollTo({ y: 0, animated: true }));
    } catch (cause) {
      const saved=await businessStore.load<OrderDetail>(session.user.id,'order_detail',id);
      const ops=await businessStore.load<{payments:Payment[];dispatch:{status:DispatchStatus;events:DispatchEvent[]}}>(
        session.user.id,'operations',id);
      if(saved){setDetail(saved);setPaid(decimal(saved.order.total_paise-saved.order.paid_paise,2));}
      if(ops){setPayments(ops.payments);setDispatchStatus(ops.dispatch.status);setDispatchEvents(ops.dispatch.events);}
      setOffline(true);setError(saved?'Offline: showing the saved order. Changes will sync when connected.':
        cause instanceof Error ? cause.message : 'Could not open order');
    }
    finally { setBusy(false); }
  }, [session, supplier]);
  useEffect(() => {
    const target = route.params?.orderId;
    if (!target) return;
    void show(target, Boolean(route.params?.openSend));
    if (route.params?.notice) setMessage(route.params.notice);
    navigation.setParams({ orderId: undefined, openSend: undefined, notice: undefined });
  }, [route.params?.orderId, route.params?.openSend, route.params?.notice, navigation, show]);
  useEffect(() => {
    const deliveryId = route.params?.deliveryId;
    if (!deliveryId || supplier) return;
    setFocusedDeliveryId(deliveryId);
    setBillSearch('');
    void load();
    navigation.setParams({ deliveryId: undefined });
  }, [route.params?.deliveryId, supplier, navigation, load]);
  useEffect(() => {
    if (!focusedDeliveryId) return;
    const timer = setTimeout(() => scrollViewRef.current?.scrollTo({ y: billSectionY.current, animated: true }), 150);
    return () => clearTimeout(timer);
  }, [focusedDeliveryId, receivedBills]);
  function openNew() { setDetail(null); setEditingId(null); setEditingVersion(null); setContactId(''); setPlace(''); setInstructions(''); setLines([newLine()]); setFormOpen(true); setError(null); }
  function editDraft() {
    if (!detail || detail.order.status !== 'draft') return;
    setEditingId(detail.order.id);setEditingVersion(detail.order.updated_at); setContactId(detail.order.retailer_contact_id); setPlace(detail.order.place_of_supply_state);
    setInstructions(detail.order.instructions ?? ''); setLines(detail.lines.map((line) => ({
      source: line.source, product_unit_id: line.product_unit_id ?? '', product_name: line.product_name,
      unit_name: line.unit_name, gst_rate: decimal(line.gst_rate_bps, 2), hsn_code: line.hsn_code ?? '',
      quantity: decimal(line.quantity_milli, 3), rate: decimal(line.rate_paise, 2),
      lineTotal: line.line_total_paise === null ? '' : decimal(line.line_total_paise, 2),
      discount: decimal(line.discount_bps, 2),
      instructions: line.instructions ?? '' })));
    setFormOpen(true); setDetail(null); setError(null);
  }
  function updateLine(index: number, change: Partial<LineForm>) { setLines((current) => current.map((line, i) => i === index ? { ...line, ...change } : line)); }
  async function save() {
    if (!session) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      if (!contactId) throw new Error('Choose a retailer');
      const data = { retailer_contact_id: contactId, place_of_supply_state: place.trim(), instructions: instructions.trim() || null,
        ...(editingId && editingVersion?{expected_updated_at:editingVersion}:{}),
        lines: lines.map((line, index) => {
          const quantity_milli = parseDecimal(line.quantity, 3, `item ${index + 1} quantity`);
          if (quantity_milli <= 0) throw new Error(`Item ${index + 1}: quantity must be greater than zero`);
          const line_total_paise = line.lineTotal.trim() ? parseDecimal(line.lineTotal, 2, `item ${index + 1} whole-line price`) : null;
          const wholeLine = line_total_paise === null ? {} : { line_total_paise };
          const impliedRate = line_total_paise === null ? null : Math.round(line_total_paise * 1000 / quantity_milli);
          const discount_bps = parseDecimal(line.discount, 2, `item ${index + 1} discount`);
          const lineInstructions = line.instructions.trim() || null;
          if (line.source === 'one_off') {
            const hsn_code = line.hsn_code.trim() || null;
            if (hsn_code && !/^[0-9]{4,8}$/.test(hsn_code)) throw new Error(`Item ${index + 1}: HSN must be 4–8 digits`);
            return { source: 'one_off' as const, product_name: line.product_name.trim(), unit_name: line.unit_name.trim(),
              gst_rate_bps: parseDecimal(line.gst_rate, 2, 'GST rate'), hsn_code, quantity_milli,
              rate_paise: impliedRate ?? parseDecimal(line.rate, 2, 'rate'),
              ...wholeLine,discount_bps, instructions: lineInstructions };
          }
          return { product_unit_id: line.product_unit_id, quantity_milli,
            ...(impliedRate !== null ? { rate_paise: impliedRate } : line.rate.trim()
              ? { rate_paise: parseDecimal(line.rate, 2, 'rate') } : {}),...wholeLine,
            discount_bps, instructions: lineInstructions };
        }) };
      await commerceApi.saveOrder(session.access_token, data, editingId ?? undefined);
      setFormOpen(false); setMessage(editingId ? 'Draft updated.' : 'Draft order created.'); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save order'); }
    finally { setBusy(false); }
  }
  async function act(kind: 'confirm' | 'invoice' | 'whatsapp') {
    if (!session || !detail) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      const order = detail.order;
      if (kind === 'confirm') await commerceApi.confirm(session.access_token, order.id);
      if (kind === 'invoice') await commerceApi.invoice(session.access_token, order.id);
      if (kind === 'whatsapp') await commerceApi.whatsapp(order);
      if (kind === 'confirm' || kind === 'invoice') { await load(); await show(order.id); }
      setMessage(kind === 'confirm' ? 'Order confirmed. Download, share, or send its PDF when ready.'
        : kind === 'invoice' ? 'Tax invoice issued. Download, share, or send it when ready.' : null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Action failed'); }
    finally { setBusy(false); }
  }
  async function recordPayment() {
    if(!session || !detail) return;
    setBusy(true);setError(null);
    try {
      const amount=parseDecimal(paid,2,'payment amount');
      if(amount<=0) throw new Error('Enter a payment greater than zero');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) || Number.isNaN(Date.parse(`${paymentDate}T12:00:00+05:30`)))
        throw new Error('Enter a valid payment date as YYYY-MM-DD');
      const op=paymentOperation(session.user.id,detail.order.id,amount,paymentMethod,
        paymentReference.trim()||null,paymentNote.trim()||null,new Date(`${paymentDate}T12:00:00+05:30`).toISOString());
      const status=await submitOrQueue(session.access_token,op);
      setPendingOps(await businessStore.pending(session.user.id));
      setMessage(status==='queued'?'Payment saved on this device; it will sync when connected.':'Payment recorded in the ledger.');
      if(status==='sent'){setPaymentReference('');setPaymentNote('');await load();await show(detail.order.id);}
    } catch(cause){setError(cause instanceof Error?cause.message:'Could not record payment');}
    finally{setBusy(false);}
  }
  async function advanceDispatch() {
    if(!session || !detail) return;
    const next: 'packed'|'dispatched'|'delivered'|null={pending:'packed',packed:'dispatched',
      dispatched:'delivered',delivered:null}[dispatchStatus] as 'packed'|'dispatched'|'delivered'|null;
    if(!next) return;
    setBusy(true);setError(null);
    try {
      const op=dispatchOperation(session.user.id,detail.order.id,next,dispatchNote.trim()||null);
      const status=await submitOrQueue(session.access_token,op);
      setPendingOps(await businessStore.pending(session.user.id));
      setMessage(status==='queued'?'Dispatch update saved on this device; it will sync when connected.':`Order marked ${next}.`);
      if(status==='sent'){setDispatchNote('');await show(detail.order.id);}
    } catch(cause){setError(cause instanceof Error?cause.message:'Could not update dispatch');}
    finally{setBusy(false);}
  }
  async function reversePayment(payment:Payment) {
    if(!session || !detail) return;
    const reason=paymentNote.trim();
    if(!reason){setError('Enter a correction reason in the note field before reversing a payment');return;}
    setBusy(true);setError(null);
    try {
      await operationsApi.reversePayment(session.access_token,detail.order.id,payment.id,randomUUID(),reason);
      setPaymentNote('');setMessage('Payment reversal recorded in the ledger.');
      await load();await show(detail.order.id);
    } catch(cause){setError(cause instanceof Error?cause.message:'Could not reverse payment');}
    finally{setBusy(false);}
  }
  async function openPdf(kind: DocumentKind, share: boolean) {
    if (!session || !detail) return;
    setBusy(true); setError(null);
    try {
      const pdf = await commerceApi.pdf(session.access_token, detail.order, kind);
      if (share && Platform.OS === 'web') setShareDocument(pdf);
      else if (share) await commerceApi.sharePdf(pdf);
      else if (await commerceApi.downloadPdf(pdf) && Platform.OS !== 'web')
        setMessage(`${pdf.filename} saved to the folder you selected.`);
    }
    catch (cause) {
      const explanation = cause instanceof Error ? cause.message : 'Could not open PDF';
      setError(explanation);
      if (Platform.OS !== 'web') Alert.alert('PDF action failed', explanation);
    }
    finally { setBusy(false); }
  }
  async function sendBill() {
    if (!session || !detail || !selectedRecipient) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      const result = await commerceApi.sendBill(session.access_token, detail.order.id, recipientId, documentKind, acknowledgeOtherRecipient);
      setSentBills((await commerceApi.sentBills(session.access_token, detail.order.id)).deliveries);
      setMessage(result.delivery.already_sent ? 'This PDF was already sent to that retailer.' : 'Bill sent to the retailer’s in-app inbox.');
      setAcknowledgeOtherRecipient(false);
      setDeliveryOpen(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not send bill'); }
    finally { setBusy(false); }
  }
  async function openReceivedBill(bill: ReceivedBill, share: boolean) {
    if (!session) return;
    setBusy(true); setError(null);
    try {
      const pdf = await commerceApi.deliveryPdf(session.access_token, bill);
      if (share && Platform.OS === 'web') setShareDocument(pdf);
      else if (share) await commerceApi.sharePdf(pdf);
      else if (await commerceApi.downloadPdf(pdf) && Platform.OS !== 'web')
        setMessage(`${pdf.filename} saved to the folder you selected.`);
    }
    catch (cause) {
      const explanation = cause instanceof Error ? cause.message : 'Could not open received bill';
      setError(explanation);
      if (Platform.OS !== 'web') Alert.alert('PDF action failed', explanation);
    }
    finally { setBusy(false); }
  }
  async function chooseDeviceShare() {
    if (!shareDocument) return;
    const document = shareDocument;
    setBusy(true); setError(null);
    if (Platform.OS !== 'web') {
      setShareDocument(null);
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    try { await commerceApi.sharePdf(document); setShareDocument(null); }
    catch (cause) {
      if (!(cause instanceof Error && cause.name === 'AbortError'))
        setError(cause instanceof Error ? cause.message : 'Could not share PDF');
    } finally { setBusy(false); }
  }
  function chooseWebShare(destination: 'whatsapp' | 'gmail' | 'email' | 'download') {
    if (!shareDocument || Platform.OS !== 'web') return;
    try {
      commerceApi.downloadPdf(shareDocument);
      if (destination !== 'download') {
        const target = destination === 'whatsapp' ? 'https://web.whatsapp.com/'
          : destination === 'gmail' ? 'https://mail.google.com/mail/u/0/#compose' : 'mailto:';
        window.open(target, '_blank', 'noopener,noreferrer');
        const app = destination === 'whatsapp' ? 'WhatsApp Web' : destination === 'gmail' ? 'Gmail' : 'your email app';
        setMessage(`PDF downloaded as ${shareDocument.filename}. Attach it in ${app}. If it did not open, open it manually.`);
      } else setMessage(`PDF downloaded as ${shareDocument.filename}.`);
      setShareDocument(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not download PDF'); }
  }
  const units = products.flatMap((product) => product.units.filter((unit) => unit.active).map((unit) => ({ ...unit, productName: product.name })));
  const selectedContact = contacts.find((contact) => contact.id === contactId);
  const selectedRecipient = links.find((link) => link.retailer_business_id === recipientId);
  const otherRecipient = Boolean(detail && recipientId && recipientId !== detail.order.retailer_business_id);
  const taxInvoiceUnavailable = detail?.order.status === 'confirmed' && detail.order.tax_mode === 'none';
  const orderTerm=orderSearch.trim().toLocaleLowerCase();
  const visibleOrders=orders.filter((order)=>{
    if(orderFilter==='outstanding' && (order.status==='draft' || order.paid_paise>=order.total_paise)) return false;
    if(orderFilter!=='all' && orderFilter!=='outstanding' && order.status!==orderFilter) return false;
    return !orderTerm || [order.id,order.invoice_number,order.retailer_name,order.supplier_name]
      .some((value)=>value?.toLocaleLowerCase().includes(orderTerm));
  });
  const billTerm=billSearch.trim().toLocaleLowerCase();
  const visibleBills=receivedBills.filter((bill)=>(!focusedDeliveryId || bill.id===focusedDeliveryId) && (!billTerm ||
    [bill.supplier_name,bill.billed_to_name,bill.invoice_number,bill.order_id]
      .some((value)=>value?.toLocaleLowerCase().includes(billTerm))));
  const orderFilters: {value:typeof orderFilter;title:string}[]=[
    {value:'all',title:'All'},...(supplier?[{value:'draft' as const,title:'Drafts'}]:[]),
    {value:'confirmed',title:'Confirmed'},{value:'invoiced',title:'Tax invoices'},
    {value:'outstanding',title:'Balance due'}];

  return <Screen scrollViewRef={scrollViewRef}>
    <View style={styles.header}><View style={styles.headerCopy}>
      <Text style={styles.eyebrow}>{supplier ? 'ORDERS & BILLING' : 'RETAILER BILL INBOX'}</Text>
      <Text style={styles.pageTitle}>{supplier ? 'Orders made simple' : 'Your bills, all together'}</Text>
      <Text style={styles.muted}>{supplier ? 'Review drafts, confirm orders and send bills from one place.' :
        'Find every confirmation and tax invoice shared by your suppliers.'}</Text></View>
      <Row>{supplier ? <AppButton title="Create order" icon="plus" onPress={openNew} /> : null}
        <AppButton title="Refresh" icon="clock" variant="secondary" disabled={loading} onPress={() => void load()} /></Row></View>
    <Notice error={error} message={message} />
    {offline ? <Text style={styles.warning}>Offline or sync unavailable · saved records may be out of date</Text> : null}
    {supplier && pendingOps.length ? <AppCard style={styles.card}>
      <SectionTitle>Waiting to sync · {pendingOps.length}</SectionTitle>
      <Text style={styles.muted}>Payment and dispatch updates are sent when this device reconnects. A conflict needs your review.</Text>
      {pendingOps.map((op)=><View key={op.id} style={styles.detailLine}>
        <Text style={styles.name}>{op.kind} · order {op.orderId.slice(0,8)}</Text>
        <Text style={styles.muted}>{op.lastError??'Waiting for connection'} · attempts {op.attempts}</Text>
        {op.lastError?.startsWith('Conflict:') ? <AppButton title="Discard conflicting update" variant="secondary" onPress={()=>void businessStore.remove(session!.user.id,op.id).then(async()=>setPendingOps(await businessStore.pending(session!.user.id)))} />:null}
      </View>)}
      <AppButton title="Try sync now" variant="secondary" onPress={()=>void load()} />
    </AppCard>:null}
    {supplier && ledger.length && !detail ? <AppCard style={styles.card}>
      <SectionTitle>Retailer ledger</SectionTitle>
      {ledger.filter((row)=>row.order_count>0).map((row)=><Text key={row.retailer_contact_id} style={styles.muted}>
        {row.retailer_name} · Billed {rupees(row.billed_paise)} · Received {rupees(row.paid_paise)} · Due {rupees(row.outstanding_paise)}
      </Text>)}
    </AppCard>:null}
    {formOpen && supplier ? <AppCard style={styles.card}>
      <SectionTitle>{editingId ? 'Edit draft order' : 'New draft order'}</SectionTitle>
      <Text style={styles.label}>Retailer</Text>
      <View style={styles.choices}>{contacts.map((contact) => <Choice key={contact.id} title={contact.name} subtitle={contact.state ?? 'State missing'}
        selected={contactId === contact.id} onPress={() => { setContactId(contact.id); setPlace(contact.state ?? ''); }} />)}</View>
      <AppField label="Place of supply state" value={place} onChangeText={setPlace} hint="Check the correct place of supply before billing." />
      <AppField label="Order instructions" value={instructions} onChangeText={setInstructions} multiline />
      <Text style={styles.label}>Items</Text>
      {lines.map((line, index) => {
        const selected = units.find((unit) => unit.id === line.product_unit_id);
        const special = selectedContact?.prices.find((item) => item.product_unit_id === selected?.id);
        return <View key={`line-${index}`} style={styles.line}>
          <Text style={styles.label}>Item {index + 1}</Text>
          <Row><Choice title="Inventory product" selected={line.source === 'catalog'} onPress={() => updateLine(index, { source: 'catalog' })} />
            <Choice title="One-off item" selected={line.source === 'one_off'} onPress={() => updateLine(index, { source: 'one_off' })} /></Row>
          {line.source === 'catalog' ? <View style={styles.choices}>{units.map((unit) => <Choice key={unit.id} title={`${unit.productName} · ${unit.unit_name}`}
            subtitle={rupees(selectedContact?.prices.find((item) => item.product_unit_id === unit.id)?.price_paise ?? unit.standard_price_paise)}
            selected={line.product_unit_id === unit.id} onPress={() => updateLine(index, { product_unit_id: unit.id, rate: '' })} />)}</View> : <>
            <Text style={styles.muted}>This item is not added to inventory or deducted from stock.</Text>
            <AppField label="Product name" value={line.product_name} onChangeText={(value) => updateLine(index, { product_name: value })} />
            <Row><View style={styles.field}><AppField label="Selling unit" value={line.unit_name} onChangeText={(value) => updateLine(index, { unit_name: value })} /></View>
              <View style={styles.field}><AppField label="GST rate %" value={line.gst_rate} keyboardType="decimal-pad" onChangeText={(value) => updateLine(index, { gst_rate: value })} /></View>
              <View style={styles.field}><AppField label="HSN code for tax invoice" value={line.hsn_code} keyboardType="number-pad" onChangeText={(value) => updateLine(index, { hsn_code: value })} /></View></Row>
          </>}
          <Row><View style={styles.field}><AppField label="Quantity" value={line.quantity} onChangeText={(value) => updateLine(index, { quantity: value, lineTotal: '' })} keyboardType="decimal-pad" /></View>
            <View style={styles.field}><AppField label={line.source === 'one_off' ? 'Rate (₹)' : 'Rate (₹, optional override)'} value={line.rate} onChangeText={(value) => updateLine(index, { rate: value, lineTotal: '' })}
              keyboardType="decimal-pad" hint={selected ? `Default ${rupees(special?.price_paise ?? selected.standard_price_paise)}` : undefined} /></View>
            <View style={styles.field}><AppField label="Discount %" value={line.discount} onChangeText={(value) => updateLine(index, { discount: value })} keyboardType="decimal-pad" /></View></Row>
          <AppField label="Whole-line price (₹, optional)" value={line.lineTotal}
            onChangeText={(value) => updateLine(index, { lineTotal: value })} keyboardType="decimal-pad"
            hint="Use when the spoken amount pays for the full quantity, even if it cannot be divided evenly per unit." />
          <AppField label="Item instructions" value={line.instructions} onChangeText={(value) => updateLine(index, { instructions: value })} />
          {lines.length > 1 ? <AppButton title="Remove item" variant="secondary" onPress={() => setLines((current) => current.filter((_, i) => i !== index))} /> : null}
        </View>;
      })}
      <AppButton title="Add item" variant="secondary" onPress={() => setLines((current) => [...current, newLine()])} />
      <Row><AppButton title={busy ? 'Saving…' : 'Save draft'} disabled={busy} onPress={() => void save()} />
        <AppButton title="Cancel" variant="secondary" onPress={() => setFormOpen(false)} /></Row>
    </AppCard> : null}
    {detail ? <AppCard style={styles.card}>
      <View style={styles.header}><SectionTitle>{detail.order.invoice_number ?? `Order ${detail.order.id.slice(0, 8)}`}</SectionTitle>
        <AppButton title="Close" variant="secondary" onPress={() => setDetail(null)} /></View>
      {detail.order.status !== 'draft' && !detailsExpanded ? <>
        <View style={styles.confirmedHero}>
          <View style={styles.confirmedMark}><AppIcon name="check" size={25} color={colors.primaryDark} /></View>
          <Text style={styles.confirmedTitle}>{detail.order.status === 'invoiced' ? 'Tax invoice ready' : 'Order confirmed'}</Text>
          <Text style={styles.muted}>{supplier ? 'For' : 'From'} {supplier ? detail.order.retailer_name ?? 'retailer' : detail.order.supplier_name ?? 'supplier'} · {detail.lines.length} item{detail.lines.length === 1 ? '' : 's'}</Text>
          <Text style={styles.confirmedTotal}>{rupees(detail.order.total_paise)}</Text>
          <Text style={styles.muted}>Balance due {rupees(detail.order.total_paise - detail.order.paid_paise)}</Text>
        </View>
        <View style={styles.simpleActions}>
          <Text style={styles.label}>Order confirmation PDF</Text>
          <Row><AppButton title="Download PDF" icon="download" variant="secondary" disabled={busy} onPress={() => void openPdf('confirmation', false)} />
            <AppButton title="Share PDF" icon="send" variant="secondary" disabled={busy} onPress={() => void openPdf('confirmation', true)} /></Row>
          {detail.order.status === 'invoiced' ? <>
            <Text style={styles.label}>Tax invoice · {detail.order.invoice_number}</Text>
            <Row><AppButton title="Download invoice" icon="download" disabled={busy} onPress={() => void openPdf('invoice', false)} />
              <AppButton title="Share invoice" icon="send" variant="secondary" disabled={busy} onPress={() => void openPdf('invoice', true)} /></Row>
          </> : null}
          {supplier && detail.order.status === 'confirmed' ? taxInvoiceUnavailable ?
            <Text style={styles.muted}>Tax invoice unavailable: GST details were not complete for this order.</Text> :
            <AppButton title="Issue tax invoice separately" variant="secondary" disabled={busy} onPress={() => void act('invoice')} /> : null}
          {supplier ? <AppButton title={deliveryOpen ? 'Hide in-app sending' : 'Send PDF in app'} icon="send" variant="secondary"
            onPress={() => setDeliveryOpen((value) => !value)} /> : null}
        </View>
        <AppButton title="See items, payment, dispatch and QR" variant="secondary" onPress={() => setDetailsExpanded(true)} />
      </> : <>
      <Text style={styles.muted}>Order: {detail.order.status} · Dispatch: {dispatchStatus} · Payment: {detail.order.payment_status}</Text>
      <Text style={styles.muted}>Place of supply: {detail.order.place_of_supply_state} · Tax: {detail.order.tax_mode}</Text>
      {detail.lines.map((line) => <View key={line.id} style={styles.detailLine}>
        <Text style={styles.name}>{line.product_name}{line.source === 'one_off' ? ' · one-off' : ''}</Text>
        <Text style={styles.muted}>{line.line_total_paise === null
          ? `${displayQuantity(line.quantity_milli, line.unit_name)} × ${rupees(line.rate_paise)}/${displayUnit(line.unit_name)}`
          : `${displayQuantity(line.quantity_milli, line.unit_name)} · Whole-line price ${rupees(line.line_total_paise)}`} · Discount {decimal(line.discount_bps, 2)}% · GST {decimal(line.gst_rate_bps, 2)}%</Text>
        <Text style={styles.muted}>Taxable {rupees(line.taxable_paise)} · CGST {rupees(line.cgst_paise)} · SGST {rupees(line.sgst_paise)} · IGST {rupees(line.igst_paise)}</Text>
        <Text style={styles.name}>Line total {rupees(line.total_paise)}</Text>
      </View>)}
      <Text style={styles.name}>Subtotal {rupees(detail.order.subtotal_paise)} · Discount {rupees(detail.order.discount_paise)}</Text>
      <Text style={styles.muted}>Taxable {rupees(detail.order.taxable_paise)} · CGST {rupees(detail.order.cgst_paise)} · SGST {rupees(detail.order.sgst_paise)} · IGST {rupees(detail.order.igst_paise)}</Text>
      <Text style={styles.name}>Total {rupees(detail.order.total_paise)} · Paid {rupees(detail.order.paid_paise)} · Due {rupees(detail.order.total_paise-detail.order.paid_paise)}</Text>
      {detail.order.status !== 'draft' ? <View style={styles.delivery}>
        <SectionTitle>Listen to bill summary</SectionTitle>
        <Row><Choice title="Hindi" selected={readbackLanguage === 'hi-IN'} onPress={() => setReadbackLanguage('hi-IN')} />
          <Choice title="English" selected={readbackLanguage === 'en-IN'} onPress={() => setReadbackLanguage('en-IN')} /></Row>
        <Row><AppButton title={readingBill ? 'Read again' : 'Read bill aloud'} variant="secondary" onPress={readBillAloud} />
          {readingBill ? <AppButton title="Stop" variant="secondary" onPress={() => { Speech.stop(); setReadingBill(false); }} /> : null}</Row>
      </View> : null}
      {supplier && detail.order.status === 'draft' ? <Row><AppButton title="Edit draft" variant="secondary" onPress={editDraft} />
        <AppButton title="Confirm order" disabled={busy} onPress={() => void act('confirm')} /></Row> : null}
      {supplier && detail.order.status === 'confirmed' ? <View style={styles.invoiceStatus}>
        {taxInvoiceUnavailable ? <>
          <Text style={styles.warning}>Tax invoice unavailable for this confirmed order: it was created without GST calculation.</Text>
          <Text style={styles.muted}>Download the order-confirmation PDF below. To issue a GST tax invoice, complete the supplier GSTIN, retailer address, and product HSN codes, then create a new order.</Text>
        </> : <>
          <Text style={styles.muted}>Tax invoice not issued yet. Use the button below after checking the GST and address details.</Text>
          <AppButton title="Issue tax invoice" disabled={busy} onPress={() => void act('invoice')} />
        </>}
      </View> : null}
      {detail.order.status === 'invoiced' ? <Text style={styles.name}>Tax invoice issued: {detail.order.invoice_number}</Text> : null}
      {supplier && detail.order.status !== 'draft' ? <View style={styles.delivery}>
        <SectionTitle>Payments</SectionTitle>
        <Text style={styles.muted}>Record each amount received. The original entries stay in the ledger; corrections are reversals.</Text>
        {payments.map((payment)=><View key={payment.id} style={styles.detailLine}>
          <Text style={styles.name}>{payment.kind==='reversal'?'Reversed ':''}{rupees(payment.amount_paise)} · {payment.method}</Text>
          <Text style={styles.muted}>{new Date(payment.received_at).toLocaleString('en-IN')}{payment.reference?` · ${payment.reference}`:''}</Text>
          {payment.note?<Text style={styles.muted}>{payment.note}</Text>:null}
          {payment.kind==='payment' && !payments.some((entry)=>entry.reversal_of===payment.id) ?
            <AppButton title="Reverse this payment" variant="secondary" disabled={busy || !paymentNote.trim()}
              onPress={()=>void reversePayment(payment)} />:null}
        </View>)}
        <Row><View style={styles.field}><AppField label="New amount received (₹)" value={paid} onChangeText={setPaid} keyboardType="decimal-pad" /></View>
          <View style={styles.field}><Text style={styles.label}>Method</Text><View style={styles.choices}>
            {(['cash','upi','bank_transfer','card','cheque','other'] as const).map((method)=><Choice key={method} title={method.replace('_',' ')}
              selected={paymentMethod===method} onPress={()=>setPaymentMethod(method)} />)}
          </View></View></Row>
        <AppField label="Reference (optional)" value={paymentReference} onChangeText={setPaymentReference} />
        <AppField label="Date received (YYYY-MM-DD)" value={paymentDate} onChangeText={setPaymentDate} />
        <AppField label="Payment note or reversal reason" value={paymentNote} onChangeText={setPaymentNote} />
        {paymentWaiting ? <Text style={styles.warning}>A payment for this order is waiting to sync. Check it before recording another.</Text> : null}
        <AppButton title="Record payment" disabled={busy || paymentWaiting || detail.order.paid_paise>=detail.order.total_paise}
          onPress={()=>void recordPayment()} />
      </View>:null}
      {detail.order.status!=='draft'?<View style={styles.delivery}>
        <SectionTitle>Dispatch · {dispatchStatus}</SectionTitle>
        {dispatchEvents.map((event)=><Text key={event.id} style={styles.muted}>
          {event.status} · {new Date(event.occurred_at).toLocaleString('en-IN')}{event.note?` · ${event.note}`:''}
        </Text>)}
        {supplier && dispatchStatus!=='delivered'?<>
          <AppField label="Dispatch note (optional)" value={dispatchNote} onChangeText={setDispatchNote} />
          {dispatchWaiting ? <Text style={styles.warning}>A dispatch update is waiting to sync.</Text> : null}
          <AppButton title={`Mark ${dispatchStatus==='pending'?'packed':dispatchStatus==='packed'?'dispatched':'delivered'}`}
            disabled={busy || dispatchWaiting} onPress={()=>void advanceDispatch()} />
        </>:null}
      </View>:null}
      {detail.order.status !== 'draft' ? <>
        <View style={styles.qrSection}>
          <Text style={styles.label}>Scan to open this order</Text>
          <View style={styles.qrCanvas}><QRCode value={orderAppLink(detail.order.id)} size={184} color={colors.ink} backgroundColor={colors.surface} /></View>
          <Text style={styles.muted}>Scan with a phone that has BoloVyapar installed. Sign in as the supplier or linked retailer to view this order.</Text>
        </View>
        <Text style={styles.label}>Order confirmation PDF</Text>
        <Row><AppButton title="Download confirmation" variant="secondary" disabled={busy} onPress={() => void openPdf('confirmation', false)} />
          <AppButton title="Share confirmation" variant="secondary" disabled={busy} onPress={() => void openPdf('confirmation', true)} /></Row>
        {detail.order.status === 'invoiced' ? <><Text style={styles.label}>Tax invoice PDF · {detail.order.invoice_number}</Text>
          <Row><AppButton title="Download invoice" disabled={busy} onPress={() => void openPdf('invoice', false)} />
            <AppButton title="Share invoice" variant="secondary" disabled={busy} onPress={() => void openPdf('invoice', true)} /></Row></> : null}
        <AppButton title="WhatsApp summary" variant="secondary" disabled={busy} onPress={() => void act('whatsapp')} />
        {supplier ? <AppButton title={deliveryOpen ? 'Hide in-app sending' : 'Send bill in app'} variant="secondary"
          onPress={() => setDeliveryOpen((value) => !value)} /> : null}
      </> : null}
      {detail.order.status !== 'draft' ? <AppButton title="Show simple view" variant="secondary" onPress={() => setDetailsExpanded(false)} /> : null}
      </>}
      {supplier && deliveryOpen && detail.order.status !== 'draft' ? <View style={styles.delivery}>
        <SectionTitle>Send in app</SectionTitle>
        <Text style={styles.muted}>The PDF will appear in the connected retailer’s bill inbox.</Text>
        {selectedRecipient && !chooseRecipientOpen ? <Row><Text style={styles.name}>To {selectedRecipient.retailer?.name ?? 'retailer'}</Text>
          <AppButton title="Change retailer" variant="secondary" onPress={() => setChooseRecipientOpen(true)} /></Row> : null}
        {!selectedRecipient && !chooseRecipientOpen ? <>
          <Text style={styles.muted}>The billed retailer is not connected to this account.</Text>
          <AppButton title="Choose connected retailer" variant="secondary" onPress={() => setChooseRecipientOpen(true)} />
        </> : null}
        {chooseRecipientOpen ? <>
          <AppField label="Search connected retailers" value={recipientSearch} onChangeText={(value) => {
            setRecipientSearch(value); setRecipientId(''); setAcknowledgeOtherRecipient(false);
          }} hint="Leave blank to see everyone." />
          <View style={styles.choices}>{links.filter((link) => !recipientSearch ||
            (link.retailer?.name ?? '').toLocaleLowerCase().includes(recipientSearch.toLocaleLowerCase())).map((link) =>
            <Choice key={link.id} title={link.retailer?.name ?? 'Retailer'} selected={recipientId === link.retailer_business_id}
              onPress={() => { setRecipientId(link.retailer_business_id); setChooseRecipientOpen(false); setAcknowledgeOtherRecipient(false); }} />)}</View>
          {!links.length ? <Text style={styles.muted}>No connected retailers. Link one in Retailers first.</Text> : null}
        </> : null}
        {detail.order.status === 'invoiced' ? <><Text style={styles.label}>Document</Text>
          <Row><Choice title="Order confirmation" selected={documentKind === 'confirmation'} onPress={() => setDocumentKind('confirmation')} />
            <Choice title="Tax invoice" selected={documentKind === 'invoice'} onPress={() => setDocumentKind('invoice')} /></Row></> : null}
        {otherRecipient ? <>
          <Text style={styles.warning}>This PDF is billed to {detail.order.retailer_name ?? 'another retailer'}. You selected {selectedRecipient?.retailer?.name ?? 'another retailer'} to receive a copy.</Text>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: acknowledgeOtherRecipient }}
            onPress={() => setAcknowledgeOtherRecipient((value) => !value)}>
            <Text style={styles.warning}>{acknowledgeOtherRecipient ? '☑' : '☐'} I understand this recipient is different from the buyer named on the PDF</Text>
          </Pressable>
        </> : null}
        <AppButton title={busy ? 'Sending…' : documentKind === 'invoice' ? 'Send tax invoice' : 'Send confirmation'} disabled={!selectedRecipient || busy || (otherRecipient && !acknowledgeOtherRecipient)}
          onPress={() => void sendBill()} />
        {sentBills.length ? <><Text style={styles.label}>Sent copies</Text>{sentBills.map((bill) =>
          <Text key={bill.id} style={styles.muted}>{bill.document_kind === 'invoice' ? 'Invoice' : 'Order confirmation'} → {bill.recipient_name} · {new Date(bill.sent_at).toLocaleString('en-IN')}</Text>)}</> : null}
      </View> : null}
    </AppCard> : null}
    {!supplier ? <AppCard style={styles.card} onLayout={(event) => { billSectionY.current = event.nativeEvent.layout.y; }}>
      {receivedBills[0] ? <View style={styles.billHero}>
        <View style={styles.billHeroCopy}><Text style={styles.eyebrow}>NEW BILL</Text>
          <Text style={styles.billHeroTitle}>{receivedBills[0].document_kind === 'invoice' ? 'A tax invoice has arrived' : 'An order confirmation has arrived'}</Text>
          <Text style={styles.muted}>From {receivedBills[0].supplier_name} · Tap to open the PDF.</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Open latest bill" onPress={() => void openReceivedBill(receivedBills[0]!, false)}
          style={styles.billHeroButton}><AppIcon name="arrow" color={colors.primaryDark} size={20} /></Pressable>
      </View> : null}
      <SectionTitle>Bills received in app</SectionTitle>
      {focusedDeliveryId ? <Row><Text style={styles.name}>New bill received</Text>
        <AppButton title="Show all bills" variant="secondary" onPress={() => setFocusedDeliveryId(null)} /></Row> : null}
      <AppField label="Find bill by supplier or invoice number" value={billSearch} onChangeText={(value) => {
        setBillSearch(value); setFocusedDeliveryId(null);
      }} />
      {!receivedBills.length ? <Text style={styles.muted}>No bills have been sent to your account yet.</Text>
        : !visibleBills.length ? <Text style={styles.muted}>This bill is not available yet. Refresh or show all bills.</Text> : visibleBills.map((bill) =>
        <View key={bill.id} style={styles.billRow}>
          <View style={styles.billIcon}><AppIcon name="receipt" color={colors.primary} size={21} /></View>
          <View style={styles.billInfo}><Text style={styles.name}>{bill.document_kind === 'invoice' ? `Tax invoice ${bill.invoice_number ?? ''}` : 'Order confirmation'}</Text>
            <Text style={styles.muted}>From {bill.supplier_name} · Billed to {bill.billed_to_name}</Text>
            <Text style={styles.muted}>Sent {new Date(bill.sent_at).toLocaleString('en-IN')}</Text></View>
          <Text style={styles.billAmount}>{rupees(bill.total_paise)}</Text>
          <View style={styles.billActions}><AppButton title="Download PDF" icon="download" variant="secondary" disabled={busy} onPress={() => void openReceivedBill(bill, false)} />
            <AppButton title="Share PDF" icon="send" variant="secondary" disabled={busy} onPress={() => void openReceivedBill(bill, true)} /></View>
        </View>)}</AppCard> : null}
    <AppCard style={styles.card}>
      <SectionTitle>{supplier?'Order and invoice history':'Order history'}</SectionTitle>
      <AppField label="Search retailer, supplier, order or invoice" value={orderSearch} onChangeText={setOrderSearch} />
      <View style={styles.choices}>
        {orderFilters.map((filter)=><Choice key={filter.value} title={filter.title}
          selected={orderFilter===filter.value} onPress={()=>setOrderFilter(filter.value)} />)}
      </View>
      {loading ? <ActivityIndicator color={colors.primary} /> : !orders.length ? <Text style={styles.muted}>No orders yet.</Text>
        : !visibleOrders.length ? <Text style={styles.muted}>No orders match these filters.</Text> :
      <View style={styles.choices}>{visibleOrders.map((order) => <AppCard key={order.id} style={styles.order}>
        <View style={styles.orderTop}><View style={styles.orderAvatar}><AppIcon name="orders" size={20} color={colors.primary} /></View>
          <View style={styles.orderInfo}><Text style={styles.name}>{order.invoice_number ?? `Order ${order.id.slice(0, 8)}`}</Text>
            <Text style={styles.muted}>{supplier ? order.retailer_name : order.supplier_name} · {new Date(order.created_at).toLocaleDateString('en-IN')}</Text></View>
          <Text style={styles.billAmount}>{rupees(order.total_paise)}</Text></View>
        <Row><StatusPill status={order.status} /><StatusPill status={order.payment_status} />
          <Text style={styles.muted}>Due {rupees(order.total_paise-order.paid_paise)}</Text></Row>
        <AppButton title="Open order" icon="arrow" variant="secondary" onPress={() => void show(order.id)} />
      </AppCard>)}</View>}
    </AppCard>
    <Modal visible={Boolean(shareDocument)} transparent animationType="fade" onRequestClose={() => setShareDocument(null)}>
      <View style={styles.shareOverlay}>
        <AppCard style={styles.shareCard}>
          <SectionTitle>Share PDF</SectionTitle>
          <Text style={styles.muted}>{shareDocument?.filename}</Text>
          {Platform.OS === 'web' ? <>
            {shareDocument && commerceApi.canSharePdf(shareDocument)
              ? <AppButton title="Choose an app on this device" disabled={busy} onPress={() => void chooseDeviceShare()} /> : null}
            <AppButton title="WhatsApp Web" disabled={busy} onPress={() => void chooseWebShare('whatsapp')} />
            <AppButton title="Gmail" disabled={busy} onPress={() => void chooseWebShare('gmail')} />
            <AppButton title="Other email app" disabled={busy} onPress={() => void chooseWebShare('email')} />
            <AppButton title="Download PDF" variant="secondary" disabled={busy} onPress={() => void chooseWebShare('download')} />
            <Text style={styles.muted}>For WhatsApp Web or Gmail, the PDF downloads first. Attach it in the new tab before sending.</Text>
          </> : <AppButton title="Choose WhatsApp, Gmail, or another app" disabled={busy} onPress={() => void chooseDeviceShare()} />}
          <AppButton title="Cancel" variant="secondary" onPress={() => setShareDocument(null)} />
        </AppCard>
      </View>
    </Modal>
  </Screen>;
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.md },
  headerCopy: { flex: 1, minWidth: 250, gap: spacing.xs },
  eyebrow: { color: colors.primary, fontSize: type.caption, fontWeight: '900', letterSpacing: 1.4 },
  pageTitle: { color: colors.ink, fontSize: type.title, fontWeight: '800', letterSpacing: -0.6 },
  card: { gap: spacing.lg }, choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  label: { color: colors.ink, fontWeight: '700' }, muted: { color: colors.muted, fontSize: type.label, lineHeight: 19 },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '800' },
  confirmedHero: { gap: spacing.sm, padding: spacing.xl, borderRadius: 18,
    backgroundColor: colors.primarySoft, alignItems: 'flex-start' },
  confirmedMark: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.accent,
    alignItems: 'center', justifyContent: 'center' },
  confirmedTitle: { color: colors.primaryDark, fontSize: type.heading, fontWeight: '800' },
  confirmedTotal: { color: colors.primaryDark, fontSize: type.title, fontWeight: '900' },
  simpleActions: { gap: spacing.md },
  billHero: { backgroundColor: '#E6F4E5', borderColor: '#CEE4D1', borderWidth: 1, borderRadius: 16,
    padding: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  billHeroCopy: { flex: 1, gap: spacing.xs },
  billHeroTitle: { color: colors.ink, fontSize: type.body + 2, fontWeight: '800' },
  billHeroButton: { width: 42, height: 42, borderRadius: 12, backgroundColor: colors.accent,
    alignItems: 'center', justifyContent: 'center' },
  billRow: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: spacing.md,
    flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: spacing.md, backgroundColor: colors.surface },
  billIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: colors.primarySoft,
    alignItems: 'center', justifyContent: 'center' },
  billInfo: { flex: 1, minWidth: 140, gap: spacing.xs },
  billAmount: { color: colors.ink, fontSize: type.body, fontWeight: '800' },
  billActions: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  orderTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  orderAvatar: { width: 39, height: 39, borderRadius: 12, backgroundColor: colors.primarySoft,
    alignItems: 'center', justifyContent: 'center' },
  orderInfo: { flex: 1, minWidth: 110, gap: spacing.xs },
  field: { flexGrow: 1, flexBasis: 180, minWidth: 0 },
  line: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: spacing.md, gap: spacing.md },
  detailLine: { borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.md, gap: spacing.xs },
  delivery: { gap: spacing.md, borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.lg },
  invoiceStatus: { gap: spacing.sm, borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.md },
  warning: { color: colors.error, fontWeight: '700' },
  order: { flexGrow: 1, flexBasis: 280, minWidth: 0, gap: spacing.md },
  qrSection: { gap: spacing.md, borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.lg, alignItems: 'flex-start' },
  qrCanvas: { backgroundColor: colors.surface, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: 10 },
  shareOverlay: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.45)', justifyContent: 'center', alignItems: 'center', padding: spacing.lg },
  shareCard: { width: '100%', maxWidth: 440, gap: spacing.md }
});
