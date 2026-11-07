import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppIcon, type AppIconName } from './AppIcon';
import { useAuth } from '../auth/AuthProvider';
import { callsApi, type Call } from '../services/callsApi';
import { commerceApi, type ReceivedBill } from '../services/commerceApi';
import { colors, radius, spacing, type } from '../theme/tokens';

export type WorkspaceSection = 'home' | 'counter' | 'voice' | 'orders' | 'calls' | 'retailers' | 'products' | 'settings';
type Props = { kind: 'supplier' | 'retailer'; name: string; active: WorkspaceSection;
  onNavigate: (section: WorkspaceSection) => void;
  onOpenActivityItem?: (section: 'calls' | 'orders', id: string) => void };
type Item = { key: WorkspaceSection; label: string; icon: AppIconName };

function sections(kind: Props['kind']): Item[] {
  return kind === 'supplier' ? [
    { key: 'home', label: 'Overview', icon: 'home' },
    { key: 'counter', label: 'Retail counter', icon: 'receipt' },
    { key: 'voice', label: 'Voice to order', icon: 'mic' },
    { key: 'orders', label: 'Orders & bills', icon: 'orders' },
    { key: 'calls', label: 'Calls', icon: 'call' },
    { key: 'retailers', label: 'Retailers', icon: 'users' },
    { key: 'products', label: 'Products', icon: 'receipt' },
    { key: 'settings', label: 'Settings', icon: 'settings' }
  ] : [
    { key: 'home', label: 'Overview', icon: 'home' },
    { key: 'counter', label: 'Retail counter', icon: 'receipt' },
    { key: 'orders', label: 'My bills', icon: 'receipt' },
    { key: 'calls', label: 'Supplier calls', icon: 'call' },
    { key: 'settings', label: 'Settings', icon: 'settings' }
  ];
}

function Brand({ small = false }: { small?: boolean }) {
  return <View style={styles.brand}>
    <View style={[styles.brandMark, small && styles.brandMarkSmall]}><Text style={[styles.brandGlyph, small && styles.brandGlyphSmall]}>बो</Text></View>
    <View><Text style={[styles.brandName, small && styles.brandNameSmall]}>BoloVyapar</Text>
      {!small ? <Text style={styles.brandSub}>BUSINESS, SPOKEN</Text> : null}</View>
  </View>;
}

export function WorkspaceSidebar({ kind, name, active, onNavigate }: Props) {
  const items = sections(kind);
  return <View style={styles.sidebar}>
    <Brand />
    <Text style={styles.sideKicker}>WORKSPACE</Text>
    <ScrollView contentContainerStyle={styles.sideList} showsVerticalScrollIndicator={false}>
      {items.map((item) => <Pressable key={item.key} accessibilityRole="button"
        accessibilityState={{ selected: active === item.key }} onPress={() => onNavigate(item.key)}
        style={({ pressed }) => [styles.sideButton, active === item.key && styles.sideSelected, pressed && styles.pressed]}>
        <AppIcon name={item.icon} size={19} color={active === item.key ? colors.primaryDark : '#C5DCD0'} />
        <Text style={[styles.sideLabel, active === item.key && styles.sideLabelSelected]}>{item.label}</Text>
      </Pressable>)}
    </ScrollView>
    <Pressable onPress={() => onNavigate('settings')} style={styles.profile} accessibilityRole="button">
      <View style={styles.profileAvatar}><Text style={styles.profileAvatarText}>{name.trim().slice(0, 2).toUpperCase()}</Text></View>
      <View style={styles.profileText}><Text numberOfLines={1} style={styles.profileName}>{name}</Text>
        <Text style={styles.profileRole}>{kind === 'supplier' ? 'Supplier account' : 'Retailer account'}</Text></View>
    </Pressable>
  </View>;
}

export function WorkspaceHeader({ kind, name, active, onNavigate, onOpenActivityItem }: Props) {
  const compact = useWindowDimensions().width < 900;
  const { session } = useAuth();
  const [activityOpen, setActivityOpen] = useState(false);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [activityItems, setActivityItems] = useState<ActivityItem[]>([]);
  const label = sections(kind).find((item) => item.key === active)?.label ?? 'Workspace';
  async function openActivity() {
    setActivityOpen(true);
    if (!session) return;
    setActivityLoading(true); setActivityError(null);
    const [callResult, billResult] = await Promise.allSettled([
      callsApi.list(session.access_token),
      kind === 'retailer' ? commerceApi.receivedBills(session.access_token) : Promise.resolve({ deliveries: [] as ReceivedBill[] })
    ]);
    const calls = callResult.status === 'fulfilled' ? callResult.value.calls : [];
    const bills = billResult.status === 'fulfilled' ? billResult.value.deliveries : [];
    const items: ActivityItem[] = [
      ...calls.map((call) => callActivity(call, kind)),
      ...bills.map((bill) => billActivity(bill))
    ];
    items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    setActivityItems(items.slice(0, 12));
    if (callResult.status === 'rejected' && billResult.status === 'rejected')
      setActivityError('Could not load recent activity. Check your connection and try again.');
    else if (callResult.status === 'rejected' || billResult.status === 'rejected')
      setActivityError('Some recent activity could not be loaded.');
    setActivityLoading(false);
  }
  function openItem(item: ActivityItem) {
    setActivityOpen(false);
    if (onOpenActivityItem) onOpenActivityItem(item.section, item.id);
    else onNavigate(item.section);
  }
  return <SafeAreaView edges={['top']} style={styles.headerSafe}>
    <View style={styles.header}>
      <View style={[styles.mobileBrand, compact && mobileHeaderStyles.brand]}><Brand small /></View>
      <View style={[styles.desktopCrumb, compact && mobileHeaderStyles.crumb]}><Text style={styles.crumb}>Workspace  /  <Text style={styles.crumbCurrent}>{label}</Text></Text></View>
      <View style={styles.headerActions}>
        <Pressable accessibilityRole="button" accessibilityLabel="Recent activity" onPress={() => void openActivity()}
          style={styles.headerIcon}><AppIcon name="bell" size={18} color={colors.primaryDark} /></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Business settings" onPress={() => onNavigate('settings')}
          style={[styles.businessPill, compact && mobileHeaderStyles.business]}>
          {!compact ? <Text numberOfLines={1} style={styles.businessName}>{name}</Text> : null}
          <AppIcon name={compact ? 'settings' : 'more'} size={17} color={colors.primaryDark} />
        </Pressable>
      </View>
    </View>
    <Modal visible={activityOpen} transparent animationType="fade" onRequestClose={() => setActivityOpen(false)}>
      <View style={styles.activityOverlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setActivityOpen(false)} accessibilityLabel="Close recent activity" />
        <View style={styles.activityPanel}>
          <View style={styles.activityHeading}><View><Text style={styles.activityTitle}>Recent activity</Text>
            <Text style={styles.activitySub}>Calls and bills for your business</Text></View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close recent activity" onPress={() => setActivityOpen(false)}
              style={styles.activityClose}><Text style={styles.activityCloseText}>✕</Text></Pressable></View>
          {activityLoading ? <ActivityIndicator color={colors.primary} style={styles.activityLoader} /> :
            <ScrollView contentContainerStyle={styles.activityList} showsVerticalScrollIndicator={false}>
              {activityError ? <Text accessibilityRole="alert" style={styles.activityError}>{activityError}</Text> : null}
              {!activityItems.length ? <Text style={styles.activityEmpty}>No recent calls or bills yet.</Text> :
                activityItems.map((item) => <Pressable key={item.key} accessibilityRole="button" onPress={() => openItem(item)}
                  style={({ pressed }) => [styles.activityItem, pressed && styles.pressed]}>
                  <View style={styles.activityItemIcon}><AppIcon name={item.icon} size={19} color={colors.primary} /></View>
                  <View style={styles.activityItemCopy}><Text style={styles.activityItemTitle}>{item.title}</Text>
                    <Text style={styles.activityItemDetail}>{item.detail}</Text>
                    <Text style={styles.activityItemTime}>{new Date(item.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</Text></View>
                  <AppIcon name="arrow" size={17} color={colors.muted} />
                </Pressable>)}
            </ScrollView>}
          <Pressable accessibilityRole="button" onPress={() => void openActivity()} style={styles.activityRefresh}>
            <Text style={styles.activityRefreshText}>Refresh activity</Text></Pressable>
        </View>
      </View>
    </Modal>
  </SafeAreaView>;
}

type ActivityItem = { key: string; id: string; title: string; detail: string; at: string;
  section: 'calls' | 'orders'; icon: AppIconName };

function callActivity(call: Call, kind: Props['kind']): ActivityItem {
  const other = kind === 'supplier' ? call.retailer_name : call.supplier_name;
  const ready = kind === 'supplier' && call.recording_status === 'ready';
  const status = ready ? 'Transcript ready' : call.status === 'ringing' ? kind === call.initiator_kind ? 'Outgoing call' : 'Incoming call' :
    call.status === 'missed' ? 'Missed call' : call.status === 'active' ? 'Call in progress' : 'Call ended';
  return { key: `call-${call.id}`, id: call.id, title: status, detail: other, at: call.ended_at ?? call.answered_at ?? call.created_at,
    section: 'calls', icon: 'call' };
}

function billActivity(bill: ReceivedBill): ActivityItem {
  return { key: `bill-${bill.id}`, id: bill.id, title: bill.document_kind === 'invoice' ? 'Tax invoice received' : 'Order confirmation received',
    detail: `From ${bill.supplier_name}`, at: bill.sent_at, section: 'orders', icon: 'receipt' };
}

export function WorkspaceBottomNav({ kind, active, onNavigate }: Props) {
  const items = sections(kind).filter((item) => item.key !== 'settings' && item.key !== 'products').slice(0, 5);
  return <SafeAreaView edges={['bottom']} style={styles.bottomSafe}><View style={styles.bottomNav}>
    {items.map((item) => <Pressable key={item.key} accessibilityRole="tab" accessibilityState={{ selected: active === item.key }}
      onPress={() => onNavigate(item.key)} style={styles.bottomItem}>
      <View style={[styles.bottomIcon, active === item.key && styles.bottomIconSelected]}>
        <AppIcon name={item.icon} size={19} color={active === item.key ? colors.primaryDark : '#8CA098'} />
      </View><Text numberOfLines={1} style={[styles.bottomLabel, active === item.key && styles.bottomLabelSelected]}>{item.label}</Text>
    </Pressable>)}
  </View></SafeAreaView>;
}

const styles = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  brandMark: { width: 40, height: 40, borderRadius: 13, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  brandMarkSmall: { width: 31, height: 31, borderRadius: 9 },
  brandGlyph: { color: '#153F32', fontSize: 21, fontWeight: '900', letterSpacing: -1 },
  brandGlyphSmall: { fontSize: 16 },
  brandName: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', letterSpacing: -0.7 },
  brandNameSmall: { color: colors.ink, fontSize: 16 },
  brandSub: { color: '#93B9A8', fontSize: 9, fontWeight: '800', letterSpacing: 1.2 },
  sidebar: { width: 252, backgroundColor: '#0D302B', paddingHorizontal: spacing.lg, paddingTop: spacing.xxxl,
    paddingBottom: spacing.xl, gap: spacing.xxxl },
  sideKicker: { color: '#81AB99', fontSize: 10, fontWeight: '800', letterSpacing: 1.5, marginHorizontal: spacing.md },
  sideList: { gap: spacing.xs },
  sideButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44,
    paddingHorizontal: spacing.md, borderRadius: radius.sm },
  sideSelected: { backgroundColor: '#DEF0C9' }, pressed: { opacity: 0.75 },
  sideLabel: { color: '#C5DCD0', fontSize: type.label, fontWeight: '700' },
  sideLabelSelected: { color: colors.primaryDark, fontWeight: '800' },
  profile: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderTopWidth: 1,
    borderTopColor: '#31544A', paddingTop: spacing.lg },
  profileAvatar: { width: 35, height: 35, borderRadius: 18, backgroundColor: '#477D6A', alignItems: 'center', justifyContent: 'center' },
  profileAvatarText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  profileText: { flex: 1 }, profileName: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  profileRole: { color: '#92B9A5', fontSize: 10, marginTop: 2 },
  headerSafe: { backgroundColor: colors.surface },
  header: { height: 64, borderBottomWidth: 1, borderBottomColor: colors.border, paddingHorizontal: spacing.xl,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  mobileBrand: { display: 'none' }, desktopCrumb: { flex: 1 },
  crumb: { color: colors.muted, fontSize: type.caption, fontWeight: '700' },
  crumbCurrent: { color: colors.ink, fontWeight: '800' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headerIcon: { width: 38, height: 38, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm,
    alignItems: 'center', justifyContent: 'center' },
  activityOverlay: { flex: 1, backgroundColor: 'rgba(7, 35, 31, 0.45)', justifyContent: 'center', padding: spacing.lg },
  activityPanel: { alignSelf: 'center', width: '100%', maxWidth: 480, maxHeight: '80%', backgroundColor: colors.surface,
    borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
  activityHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  activityTitle: { color: colors.ink, fontSize: type.heading, fontWeight: '800' },
  activitySub: { color: colors.muted, fontSize: type.label, marginTop: spacing.xs },
  activityClose: { width: 36, height: 36, borderRadius: radius.sm, backgroundColor: colors.background,
    alignItems: 'center', justifyContent: 'center' },
  activityCloseText: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  activityLoader: { marginVertical: spacing.xxl },
  activityList: { gap: spacing.sm, paddingBottom: spacing.sm },
  activityError: { color: colors.error, fontSize: type.label },
  activityEmpty: { color: colors.muted, fontSize: type.body, paddingVertical: spacing.xl, textAlign: 'center' },
  activityItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderWidth: 1,
    borderColor: colors.border, borderRadius: radius.sm, padding: spacing.md },
  activityItemIcon: { width: 38, height: 38, borderRadius: radius.sm, backgroundColor: colors.primarySoft,
    alignItems: 'center', justifyContent: 'center' },
  activityItemCopy: { flex: 1, gap: 2 },
  activityItemTitle: { color: colors.ink, fontSize: type.label, fontWeight: '800' },
  activityItemDetail: { color: colors.muted, fontSize: type.label },
  activityItemTime: { color: colors.muted, fontSize: type.caption },
  activityRefresh: { alignSelf: 'center', paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  activityRefreshText: { color: colors.primary, fontSize: type.label, fontWeight: '800' },
  businessPill: { minHeight: 38, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm,
    paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, maxWidth: 220 },
  businessName: { color: colors.ink, fontSize: type.caption, fontWeight: '800', flexShrink: 1 },
  bottomSafe: { backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  bottomNav: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', minHeight: 62,
    paddingHorizontal: spacing.xs },
  bottomItem: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 56, gap: 2 },
  bottomIcon: { width: 37, height: 30, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  bottomIconSelected: { backgroundColor: colors.primarySoft },
  bottomLabel: { color: '#8CA098', fontSize: 9, fontWeight: '800', textAlign: 'center' },
  bottomLabelSelected: { color: colors.primaryDark }
});

export const mobileHeaderStyles = StyleSheet.create({
  brand: { display: 'flex' }, crumb: { display: 'none' },
  business: { width: 38, paddingHorizontal: 0, justifyContent: 'center' }
});
