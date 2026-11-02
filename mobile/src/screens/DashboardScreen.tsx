import { useCallback, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { RootStackParams } from '../../App';
import { useAuth } from '../auth/AuthProvider';
import { AppButton } from '../components/AppButton';
import { AppCard } from '../components/AppCard';
import { AppField } from '../components/AppField';
import { Screen } from '../components/Screen';
import { StatusPill } from '../components/StatusPill';
import { accountApi, type BusinessKind, type RetailerLink } from '../services/accountApi';
import { businessStore } from '../services/businessStore';
import { operationsApi, type DashboardSummary } from '../services/operationsApi';
import { colors, radius, spacing, type } from '../theme/tokens';
import { rupees } from './CommerceCommon';

type SupplierProps = NativeStackScreenProps<RootStackParams, 'SupplierDashboard'>;
type RetailerProps = NativeStackScreenProps<RootStackParams, 'RetailerDashboard'>;

export function SupplierDashboardScreen({ navigation }: SupplierProps) {
  return <Dashboard kind="supplier" openSettings={() => navigation.navigate('Settings')}
    openConnection={() => navigation.navigate('Connection')} openProducts={() => navigation.navigate('Products')}
    openContacts={() => navigation.navigate('Contacts')} openOrders={() => navigation.navigate('Orders')}
    openOrder={(id) => navigation.navigate('Orders', { orderId: id })}
    openVoice={() => navigation.navigate('VoiceOrder')} openCalls={() => navigation.navigate('Calls')} />;
}

export function RetailerDashboardScreen({ navigation }: RetailerProps) {
  return <Dashboard kind="retailer" openSettings={() => navigation.navigate('Settings')}
    openConnection={() => navigation.navigate('Connection')} openOrders={() => navigation.navigate('Orders')}
    openOrder={(id) => navigation.navigate('Orders', { orderId: id })}
    openCalls={() => navigation.navigate('Calls')} />;
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <View accessible accessibilityLabel={`${label}: ${value}${hint ? `. ${hint}` : ''}`} style={styles.metric}>
    <Text style={styles.metricLabel}>{label}</Text><Text style={styles.metricValue}>{value}</Text>
    {hint ? <Text style={styles.metricHint}>{hint}</Text> : null}
  </View>;
}

function Dashboard({ kind, openSettings, openConnection, openProducts, openContacts, openOrders, openOrder,
  openVoice, openCalls }: {
  kind: BusinessKind; openSettings: () => void; openConnection: () => void;
  openProducts?: () => void; openContacts?: () => void; openOrders: () => void; openOrder: (id: string) => void;
  openVoice?: () => void; openCalls: () => void;
}) {
  const { session, account } = useAuth();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [links, setLinks] = useState<RetailerLink[]>([]);
  const [retailerId, setRetailerId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const business = account?.business;

  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    const userId=session.user.id;
    try {
      const [savedSummary,savedLinks]=await Promise.all([
        businessStore.load<DashboardSummary>(userId,'dashboard','summary').catch(()=>null),
        businessStore.load<RetailerLink[]>(userId,'dashboard','links').catch(()=>null)]);
      if(savedSummary?.kind===kind) setSummary(savedSummary);
      if(savedLinks) setLinks(savedLinks);
      const [summaryResult,linkResult]=await Promise.allSettled([
        operationsApi.dashboard(session.access_token),accountApi.links(session.access_token)]);
      if(summaryResult.status==='fulfilled') {
        setSummary(summaryResult.value);
        void businessStore.save(userId,'dashboard','summary',summaryResult.value).catch(()=>{});
      }
      if(linkResult.status==='fulfilled') {
        setLinks(linkResult.value.links);
        void businessStore.save(userId,'dashboard','links',linkResult.value.links).catch(()=>{});
      }
      const failed=summaryResult.status==='rejected'?summaryResult.reason:
        linkResult.status==='rejected'?linkResult.reason:null;
      setOffline(Boolean(failed));
      setError(failed?`Could not refresh everything: ${failed instanceof Error?failed.message:'Connection unavailable'}. Showing saved information where available.`:null);
    } catch (cause) {
      setOffline(true);
      setError(`Could not refresh: ${cause instanceof Error ? cause.message : 'Connection unavailable'}. Showing saved information if available.`);
    } finally {setLoading(false);}
  }, [session,kind]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function requestLink() {
    if (!session) return;
    if (!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(retailerId.trim())) { setError('Enter the retailer’s full business ID'); return; }
    setBusy(true); setError(null); setMessage(null);
    try {
      await accountApi.requestLink(session.access_token, retailerId.trim());
      setRetailerId('');setMessage('Request sent. The retailer must accept it.');await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not request link'); }
    finally { setBusy(false); }
  }

  async function respond(id: string, accept: boolean) {
    if (!session) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      await accountApi.respondLink(session.access_token, id, accept);
      setMessage(accept ? 'Supplier connected.' : 'Request declined.');await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not respond'); }
    finally { setBusy(false); }
  }

  const metrics=summary?.metrics;
  return <Screen includeTopInset>
    <View style={styles.top}>
      <View style={styles.identity}><Text style={styles.eyebrow}>{kind === 'supplier' ? 'SUPPLIER WORKSPACE' : 'RETAILER WORKSPACE'}</Text>
        <Text style={styles.title}>{business?.name ?? 'BoloVyapar'}</Text></View>
      <Pressable accessibilityRole="button" onPress={openSettings} style={styles.textButton}><Text style={styles.textButtonLabel}>Edit profile</Text></Pressable>
    </View>
    {offline ? <Text accessibilityRole="alert" style={styles.offline}>Offline or sync unavailable · these figures may be out of date</Text> : null}
    {message ? <Text accessibilityRole="alert" style={styles.message}>{message}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {loading && !summary ? <ActivityIndicator color={colors.primary} size="large" /> : null}

    {metrics ? <>
      <View style={styles.metricGrid}>
        {kind==='supplier' ? <>
          <Metric label="Orders today" value={String(metrics.orders_today)} />
          <Metric label="Awaiting confirmation" value={String(metrics.pending_confirmations)} />
          <Metric label="Sales today" value={rupees(metrics.sales_today_paise)} hint="Confirmed orders" />
          <Metric label="Outstanding" value={rupees(metrics.outstanding_paise)} hint="Across confirmed orders" />
        </> : <>
          <Metric label="Order history" value={String(metrics.confirmed_orders)} />
          <Metric label="Bills received" value={String(metrics.bills_received ?? 0)} />
          <Metric label="Outstanding" value={rupees(metrics.outstanding_paise)} />
          <Metric label="Orders with balance" value={String(metrics.orders_with_balance)} />
        </>}
      </View>
      <AppCard style={styles.card}>
        <Text style={styles.heading}>{kind==='supplier'?'Business at a glance':'Your account'}</Text>
        <View style={styles.facts}>
          {kind==='supplier' ? <>
            <Text style={styles.body}>Last 30 days sales: <Text style={styles.strong}>{rupees(metrics.sales_30d_paise)}</Text></Text>
            <Text style={styles.body}>Invoices issued: <Text style={styles.strong}>{metrics.invoices_issued}</Text></Text>
            <Text style={styles.body}>Retailers: <Text style={styles.strong}>{metrics.retailer_count ?? 0}</Text> · Catalog products: <Text style={styles.strong}>{metrics.catalog_count ?? 0}</Text></Text>
            <Text style={styles.body}>Bills sent in app: <Text style={styles.strong}>{metrics.bills_sent ?? 0}</Text></Text>
          </> : <>
            <Text style={styles.body}>Connected suppliers: <Text style={styles.strong}>{metrics.supplier_count ?? 0}</Text></Text>
            <Text style={styles.body}>Tax invoices in order history: <Text style={styles.strong}>{metrics.invoices_issued}</Text></Text>
            <Text style={styles.body}>Payment details and PDF files are available in Bills and orders.</Text>
          </>}
        </View>
      </AppCard>
    </> : !loading ? <AppCard style={styles.card}><Text style={styles.body}>No dashboard data is saved yet. Connect and tap Refresh.</Text></AppCard> : null}

    <AppCard style={styles.card}>
      <Text style={styles.heading}>Quick actions</Text>
      <View style={styles.actions}>
        <View style={styles.action}><AppButton title={kind==='supplier'?'Orders & billing':'Bills and orders'} onPress={openOrders} /></View>
        {openVoice ? <View style={styles.action}><AppButton title="Voice to order" onPress={openVoice} /></View> : null}
        {openProducts ? <View style={styles.action}><AppButton title="Products" variant="secondary" onPress={openProducts} /></View> : null}
        {openContacts ? <View style={styles.action}><AppButton title="Retailers" variant="secondary" onPress={openContacts} /></View> : null}
        <View style={styles.action}><AppButton title={kind==='supplier'?'Call retailer':'Supplier calls'} variant="secondary" onPress={openCalls} /></View>
      </View>
    </AppCard>

    <View style={styles.layout}>
      <AppCard style={styles.columnCard}>
        <View style={styles.sectionHead}><Text style={styles.heading}>Recent orders</Text>
          <Pressable accessibilityRole="button" onPress={openOrders} style={styles.textButton}><Text style={styles.textButtonLabel}>View all</Text></Pressable></View>
        {!summary?.recent_orders.length ? <Text style={styles.body}>No orders yet. {kind==='supplier'?'Create one from Orders & billing.':'Orders from connected suppliers appear here.'}</Text> :
          summary.recent_orders.map((order)=><Pressable key={order.id} accessibilityRole="button"
            accessibilityLabel={`Open ${order.invoice_number ?? `order ${order.id.slice(0,8)}`}`}
            onPress={()=>openOrder(order.id)} style={styles.listRow}>
            <View style={styles.rowTop}><Text style={styles.rowName}>{order.invoice_number ?? `Order ${order.id.slice(0,8)}`}</Text>
              <StatusPill status={order.status} /></View>
            <Text style={styles.body}>{kind==='supplier'?order.retailer_name:order.supplier_name} · {new Date(order.created_at).toLocaleDateString('en-IN')}</Text>
            <Text style={styles.strong}>{rupees(order.total_paise)} · Due {rupees(order.total_paise-order.paid_paise)} · {order.payment_status}</Text>
          </Pressable>)}
      </AppCard>
      {kind==='supplier' ? <AppCard style={styles.columnCard}>
        <Text style={styles.heading}>Retailer balances</Text>
        {!summary?.top_retailers.length ? <Text style={styles.body}>No outstanding retailer balances.</Text> :
          summary.top_retailers.map((retailer)=><View key={retailer.id} style={styles.listRow}>
            <Text style={styles.rowName}>{retailer.name}</Text><Text style={styles.body}>Due {rupees(retailer.outstanding_paise)}</Text>
          </View>)}
        <AppButton title="Open retailer ledger" variant="secondary" onPress={openOrders} />
      </AppCard> : <AppCard style={styles.columnCard}>
        <View style={styles.sectionHead}><Text style={styles.heading}>Recent bills</Text>
          <Pressable accessibilityRole="button" onPress={openOrders} style={styles.textButton}><Text style={styles.textButtonLabel}>View all</Text></Pressable></View>
        {!summary?.recent_bills.length ? <Text style={styles.body}>No bill PDFs have been sent to your account yet.</Text> :
          summary.recent_bills.map((bill)=><View key={bill.id} style={styles.listRow}>
            <Text style={styles.rowName}>{bill.document_kind==='invoice'?bill.invoice_number ?? 'Tax invoice':'Order confirmation'}</Text>
            <Text style={styles.body}>{bill.supplier_name} · {rupees(bill.total_paise)} · {new Date(bill.sent_at).toLocaleDateString('en-IN')}</Text>
          </View>)}
        <AppButton title="Download or share a bill" variant="secondary" onPress={openOrders} />
      </AppCard>}
    </View>

    <AppCard style={styles.card}>
      <View style={styles.sectionHead}><Text style={styles.heading}>{kind==='supplier'?'Retailer network':'Supplier network'}</Text>
        <Pressable accessibilityRole="button" onPress={()=>void load()} style={styles.textButton}><Text style={styles.textButtonLabel}>Refresh</Text></Pressable></View>
      {kind==='supplier' ? <>
        <Text style={styles.body}>Enter a retailer’s business ID to request a connection.</Text>
        <AppField label="Retailer business ID" value={retailerId} onChangeText={setRetailerId}
          autoCapitalize="none" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
        <AppButton title={busy?'Sending…':'Request connection'} disabled={busy} onPress={()=>void requestLink()} />
      </> : <View style={styles.shareCode}><Text style={styles.metricLabel}>Your business ID</Text>
        <Text selectable style={styles.code}>{business?.id}</Text></View>}
      {loading && !links.length ? <ActivityIndicator color={colors.primary} /> : !links.length ?
        <Text style={styles.body}>No connections yet.</Text> : links.map((link)=><View key={link.id} style={styles.listRow}>
          <View style={styles.rowTop}><Text style={styles.rowName}>{kind==='supplier'?link.retailer?.name ?? 'Retailer':link.supplier?.name ?? 'Supplier'}</Text>
            <StatusPill status={link.status} /></View>
          {kind==='retailer' && link.status==='pending' ? <View style={styles.actions}>
            <View style={styles.action}><AppButton title="Accept" disabled={busy} onPress={()=>void respond(link.id,true)} /></View>
            <View style={styles.action}><AppButton title="Decline" variant="secondary" disabled={busy} onPress={()=>void respond(link.id,false)} /></View>
          </View> : null}
        </View>)}
    </AppCard>
    <Pressable accessibilityRole="button" onPress={openConnection} style={styles.connection}>
      <Text style={styles.textButtonLabel}>Check API and database connection</Text>
    </Pressable>
  </Screen>;
}

const styles=StyleSheet.create({
  top:{flexDirection:'row',alignItems:'flex-start',justifyContent:'space-between',gap:spacing.md,flexWrap:'wrap'},
  identity:{flexGrow:1,minWidth:0},eyebrow:{color:colors.primaryDark,fontSize:type.caption,fontWeight:'800',letterSpacing:1.2},
  title:{color:colors.ink,fontSize:type.title,fontWeight:'800',marginTop:spacing.xs},
  textButton:{minHeight:44,justifyContent:'center',paddingHorizontal:spacing.sm},
  textButtonLabel:{color:colors.primaryDark,fontSize:type.label,fontWeight:'700'},
  offline:{color:colors.error,backgroundColor:colors.errorSoft,padding:spacing.md,borderRadius:radius.sm},
  message:{color:colors.primaryDark,backgroundColor:colors.primarySoft,padding:spacing.md,borderRadius:radius.sm},
  error:{color:colors.error,backgroundColor:colors.errorSoft,padding:spacing.md,borderRadius:radius.sm},
  metricGrid:{flexDirection:'row',flexWrap:'wrap',gap:spacing.md},
  metric:{flexGrow:1,flexBasis:160,minWidth:0,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.border,
    borderRadius:radius.md,padding:spacing.lg,gap:spacing.xs,minHeight:110},
  metricLabel:{color:colors.muted,fontSize:type.label,fontWeight:'700'},
  metricValue:{color:colors.ink,fontSize:24,fontWeight:'800'},metricHint:{color:colors.muted,fontSize:type.caption},
  layout:{flexDirection:'row',flexWrap:'wrap',gap:spacing.lg},card:{minWidth:0,gap:spacing.md},
  columnCard:{flexGrow:1,flexBasis:340,minWidth:0,gap:spacing.md},
  heading:{color:colors.ink,fontSize:type.heading,fontWeight:'800'},body:{color:colors.muted,fontSize:type.body,lineHeight:24},
  strong:{color:colors.ink,fontSize:type.body,fontWeight:'700'},facts:{gap:spacing.xs},
  actions:{flexDirection:'row',flexWrap:'wrap',gap:spacing.sm},action:{flexGrow:1,flexBasis:150,minWidth:0},
  sectionHead:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:spacing.sm,flexWrap:'wrap'},
  listRow:{borderTopWidth:1,borderColor:colors.border,paddingTop:spacing.md,gap:spacing.xs,minHeight:60},
  rowTop:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:spacing.sm,flexWrap:'wrap'},
  rowName:{color:colors.ink,fontSize:type.body,fontWeight:'700',flexShrink:1},
  shareCode:{gap:spacing.sm,backgroundColor:colors.primarySoft,padding:spacing.lg,borderRadius:radius.sm},
  code:{color:colors.primaryDark,fontSize:type.label,fontWeight:'700'},
  connection:{minHeight:48,alignItems:'center',justifyContent:'center'}
});
