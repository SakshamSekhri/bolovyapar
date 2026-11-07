import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import * as Linking from 'expo-linking';
import { ActivityIndicator, Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from './src/auth/AuthProvider';
import { AppButton } from './src/components/AppButton';
import { WorkspaceBottomNav, WorkspaceHeader, WorkspaceSidebar, type WorkspaceSection } from './src/components/WorkspaceChrome';
import { AuthScreen } from './src/screens/AuthScreen';
import { ConnectionScreen } from './src/screens/ConnectionScreen';
import { RetailerDashboardScreen, SupplierDashboardScreen } from './src/screens/DashboardScreen';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { PasswordResetScreen } from './src/screens/PasswordResetScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { ProductsScreen } from './src/screens/ProductsScreen';
import { ContactsScreen } from './src/screens/ContactsScreen';
import { OrdersScreen } from './src/screens/OrdersScreen';
import { VoiceOrderScreen } from './src/screens/VoiceOrderScreen';
import { CallsScreen } from './src/screens/CallsScreen';
import { CounterScreen } from './src/screens/CounterScreen';
import { callsApi, type Call } from './src/services/callsApi';
import { registerCallNotifications } from './src/services/callNotifications';
import { signOut } from './src/services/auth';
import { orderIdFromLink } from './src/services/orderLinks';
import { colors, spacing } from './src/theme/tokens';

export type RootStackParams = {
  Auth: undefined;
  Onboarding: undefined;
  SupplierDashboard: undefined;
  RetailerDashboard: undefined;
  Settings: undefined;
  PasswordReset: undefined;
  Connection: undefined;
  Products: undefined;
  Contacts: undefined;
  Orders: { orderId?: string; deliveryId?: string; openSend?: boolean; notice?: string } | undefined;
  VoiceOrder: { callId?: string } | undefined;
  Counter: undefined;
  Calls: { callId?: string; autoJoin?: boolean; initialCall?: Call;
    startSupplierId?: string; join?: { token: string; url: string } } | undefined;
};

const Stack = createNativeStackNavigator<RootStackParams>();
const navigationRef = createNavigationContainerRef<RootStackParams>();
const pendingOrderKey = 'bolovyapar-pending-order';

export default function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider><AppNavigator /></AuthProvider>
    </SafeAreaProvider>
  );
}

function AppNavigator() {
  const { session, account, loading, error, recoveryMode, refreshAccount } = useAuth();
  const { width } = useWindowDimensions();
  const [currentRoute, setCurrentRoute] = useState<keyof RootStackParams>('SupplierDashboard');
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const [pendingDeliveryId, setPendingDeliveryId] = useState<string | null>(null);
  const [pendingCallAction, setPendingCallAction] = useState<{ id: string; action: 'accept' | 'decline'; caller: string; recording: boolean; captions: boolean } | null>(null);
  const [pendingOpenCallId, setPendingOpenCallId] = useState<string | null>(null);
  const [readyCall, setReadyCall] = useState<{ id: string; autoJoin: boolean; call?: Call; join?: { token: string; url: string } } | null>(null);
  const [callTransitionError, setCallTransitionError] = useState<string | null>(null);
  const [initialUrlChecked, setInitialUrlChecked] = useState(Platform.OS === 'web');
  const [navigationEpoch, setNavigationEpoch] = useState(0);
  const lastIncomingCall = useRef<string | null>(null);
  const incomingCheckInFlight = useRef(false);
  useEffect(() => {
    if (!session || !account?.business) return;
    let active = true;
    let removeNotifications: (() => void) | undefined;
    const openCall = (callId: string, kind = 'incoming') => {
      if (!active) return;
      if (kind === 'bill_received') { setPendingDeliveryId(callId); return; }
      if (!navigationRef.isReady()) return;
      lastIncomingCall.current = callId;
      if (kind === 'draft_ready' && account.business?.kind === 'supplier')
        navigationRef.navigate('VoiceOrder', { callId });
      else navigationRef.navigate('Calls', { callId });
    };
    void registerCallNotifications(session.access_token, openCall).then((cleanup) => {
      if (active) removeNotifications = cleanup; else cleanup();
    });
    const checkIncoming = () => {
      if (!navigationRef.isReady() || incomingCheckInFlight.current) return;
      incomingCheckInFlight.current = true;
      void callsApi.list(session.access_token).then(({ calls }) => {
        const incoming = calls.find((call) => call.status === 'ringing' &&
          call.initiator_kind !== account.business?.kind);
        if (incoming && incoming.id !== lastIncomingCall.current) openCall(incoming.id);
        if (!incoming) lastIncomingCall.current = null;
      }).catch(() => {}).finally(() => { incomingCheckInFlight.current = false; });
    };
    checkIncoming();
    const timer = setInterval(checkIncoming, 10000);
    return () => { active = false; clearInterval(timer); removeNotifications?.(); };
  }, [session, account?.business, navigationEpoch]);
  useEffect(() => {
    const capture = (url: string) => {
      try {
        const parsed = new URL(url);
        const callId = parsed.protocol === 'bolovyapar:' && parsed.hostname === 'call'
          ? parsed.pathname.replace(/^\//, '') : '';
        const action = parsed.searchParams.get('action');
        if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(callId) && (action === 'accept' || action === 'decline')) {
          setReadyCall(null);
          setCallTransitionError(null);
          setPendingCallAction({ id: callId, action, caller: (parsed.searchParams.get('caller') ?? 'Your caller').slice(0, 80),
            recording: parsed.searchParams.get('recording') === 'true', captions: parsed.searchParams.get('captions') === 'true' });
          return;
        }
        if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(callId) && action === 'open') {
          setPendingOpenCallId(callId);
          return;
        }
      } catch { /* Ignore links that are not app URLs. */ }
      const orderId = orderIdFromLink(url);
      if (!orderId) return;
      setPendingOrderId(orderId);
      if (Platform.OS === 'web') window.sessionStorage.setItem(pendingOrderKey, orderId);
    };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      capture(window.location.href);
      const saved = window.sessionStorage.getItem(pendingOrderKey);
      if (saved && orderIdFromLink(`bolovyapar://order/${saved}`)) setPendingOrderId(saved);
    }
    void Linking.getInitialURL().then((url) => { if (url) capture(url); }).catch(() => {})
      .finally(() => setInitialUrlChecked(true));
    const subscription = Linking.addEventListener('url', ({ url }) => capture(url));
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!session || !account?.business || !pendingCallAction) return;
    const { id, action, recording, captions } = pendingCallAction;
    let active = true;
    void (async () => {
      try {
        let call: Call;
        let join: { token: string; url: string } | undefined;
        try { ({ call, join } = await callsApi.respond(session.access_token, id, action === 'accept', action === 'accept'
          ? { call_consent: true, recording_consent: recording, captions_consent: captions } : undefined)); }
        catch (cause) {
          const latest = await callsApi.get(session.access_token, id);
          if (latest.call.status !== (action === 'accept' ? 'active' : 'declined')) throw cause;
          call = latest.call;
        }
        if (action === 'accept') {
          void Promise.allSettled([
            ...(recording ? [callsApi.consent(session.access_token, id, true)] : []),
            ...(captions ? [callsApi.captionsConsent(session.access_token, id, true)] : [])
          ]);
        }
        if (active) setReadyCall({ id, autoJoin: action === 'accept', call, join });
      } catch (cause) {
        if (active) setCallTransitionError(cause instanceof Error ? cause.message : 'Could not answer this call');
      } finally { if (active) setPendingCallAction(null); }
    })();
    return () => { active = false; };
  }, [session, account?.business, pendingCallAction]);
  useEffect(() => {
    if (!pendingOpenCallId || !session || !account?.business || !navigationRef.isReady()) return;
    navigationRef.navigate('Calls', { callId: pendingOpenCallId });
    setPendingOpenCallId(null);
  }, [pendingOpenCallId, session, account?.business, navigationEpoch]);
  useEffect(() => {
    if (!pendingDeliveryId || !session || account?.business?.kind !== 'retailer' || !navigationRef.isReady()) return;
    navigationRef.navigate('Orders', { deliveryId: pendingDeliveryId });
    setPendingDeliveryId(null);
  }, [pendingDeliveryId, session, account?.business, navigationEpoch]);
  useEffect(() => {
    if (loading || recoveryMode || error || !session || !account?.business || !pendingOrderId || !navigationRef.isReady()) return;
    navigationRef.navigate('Orders', { orderId: pendingOrderId, notice: 'Opened from order QR code.' });
    setPendingOrderId(null);
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.sessionStorage.removeItem(pendingOrderKey);
      const clean = new URL(window.location.href);
      clean.searchParams.delete('order');
      window.history.replaceState(window.history.state, '', clean.pathname + clean.search + clean.hash);
    }
  }, [session, account?.business, loading, recoveryMode, error, pendingOrderId, navigationEpoch]);
  if (session && recoveryMode) return <NavigationContainer><StatusBar style="dark" /><Stack.Navigator><Stack.Screen name="PasswordReset" component={PasswordResetScreen} options={{ headerShown: false }} /></Stack.Navigator></NavigationContainer>;
  const showCallTransition = Boolean(pendingCallAction && (loading || (session && account?.business)));
  if (!initialUrlChecked || loading || showCallTransition) return showCallTransition && pendingCallAction ?
    <View style={styles.callTransition}>
      <Text style={styles.callEyebrow}>BOLOVYAPAR CALL</Text>
      <Text style={styles.callName}>{pendingCallAction.caller}</Text>
      <ActivityIndicator color="#FFFFFF" size="large" />
      <Text style={styles.callStatus}>{pendingCallAction.action === 'accept' ? 'Connecting your call…' : 'Declining call…'}</Text>
    </View> : <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /><Text style={styles.status}>Loading your workspace…</Text></View>;
  if (callTransitionError) return <View style={styles.center}>
    <Text accessibilityRole="alert" style={styles.error}>{callTransitionError}</Text>
    <AppButton title="Open calls" onPress={() => { setCallTransitionError(null); setReadyCall(null); }} />
  </View>;
  if (session && error) return <View style={styles.center}><Text accessibilityRole="alert" style={styles.error}>{error}</Text><View style={styles.actions}><AppButton title="Retry" onPress={refreshAccount} /><AppButton title="Sign out" variant="secondary" onPress={() => void signOut()} /></View></View>;

  const kind = account?.business?.kind;
  const wide = width >= 900;
  const showChrome = Boolean(session && kind && currentRoute !== 'Calls' && !recoveryMode);
  const activeSection: WorkspaceSection = currentRoute === 'VoiceOrder' ? 'voice' :
    currentRoute === 'Counter' ? 'counter' :
    currentRoute === 'Orders' ? 'orders' : currentRoute === 'Contacts' ? 'retailers' :
    currentRoute === 'Products' ? 'products' : currentRoute === 'Settings' ? 'settings' :
    currentRoute === 'Calls' ? 'calls' : 'home';
  const navigateWorkspace = (section: WorkspaceSection) => {
    if (!navigationRef.isReady()) return;
    if (section === 'home') navigationRef.navigate(kind === 'retailer' ? 'RetailerDashboard' : 'SupplierDashboard');
    else if (section === 'voice' && kind === 'supplier') navigationRef.navigate('VoiceOrder');
    else if (section === 'counter') navigationRef.navigate('Counter');
    else if (section === 'orders') navigationRef.navigate('Orders');
    else if (section === 'calls') navigationRef.navigate('Calls');
    else if (section === 'retailers' && kind === 'supplier') navigationRef.navigate('Contacts');
    else if (section === 'products' && kind === 'supplier') navigationRef.navigate('Products');
    else if (section === 'settings') navigationRef.navigate('Settings');
  };

  return <NavigationContainer ref={navigationRef} onReady={() => {
    setNavigationEpoch((epoch) => epoch + 1);
    const route = navigationRef.getCurrentRoute()?.name;
    if (route) setCurrentRoute(route);
  }} onStateChange={() => {
    const route = navigationRef.getCurrentRoute()?.name;
    if (route) setCurrentRoute(route);
  }}>
    <StatusBar style="dark" />
    <View style={styles.workspaceShell}>
      <View style={showChrome && wide && kind ? styles.sidebarSlot : styles.sidebarHidden}>
        {showChrome && wide && kind ? <WorkspaceSidebar kind={kind} name={account?.business?.name ?? 'BoloVyapar'}
          active={activeSection} onNavigate={navigateWorkspace} /> : null}
      </View>
      <View style={styles.workspaceMain}>
        {showChrome && kind ? <WorkspaceHeader kind={kind} name={account?.business?.name ?? 'BoloVyapar'}
          active={activeSection} onNavigate={navigateWorkspace}
          onOpenActivityItem={(section, id) => {
            if (!navigationRef.isReady()) return;
            if (section === 'calls') navigationRef.navigate('Calls', { callId: id });
            else navigationRef.navigate('Orders', { deliveryId: id });
          }} /> : null}
    <Stack.Navigator key="workspace-stack" initialRouteName={readyCall ? 'Calls' : undefined} screenOptions={{
      headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.ink,
      headerTitleStyle: { fontWeight: '700' }, contentStyle: { backgroundColor: colors.background },
      headerShown: !showChrome
    }}>
      {!session ? <Stack.Screen name="Auth" component={AuthScreen} options={{ headerShown: false }} />
        : !account?.business ? <Stack.Screen name="Onboarding" component={OnboardingScreen} options={{ headerShown: false }} />
            : account.business.kind === 'supplier' ? <>
              <Stack.Screen name="SupplierDashboard" component={SupplierDashboardScreen} options={{ headerShown: false }} />
              <Stack.Screen name="Settings" component={SettingsScreen} options={{ title: 'Profile settings' }} />
              <Stack.Screen name="Connection" component={ConnectionScreen} options={{ title: 'Connection check' }} />
              <Stack.Screen name="Products" component={ProductsScreen} options={{ title: 'Products' }} />
              <Stack.Screen name="Contacts" component={ContactsScreen} options={{ title: 'Retailers' }} />
              <Stack.Screen name="Orders" component={OrdersScreen} options={{ title: 'Orders and billing' }} />
              <Stack.Screen name="VoiceOrder" component={VoiceOrderScreen} options={{ title: 'Voice to order' }} />
              <Stack.Screen name="Counter" component={CounterScreen} options={{ title: 'Retail counter' }} />
              <Stack.Screen name="Calls" component={CallsScreen} initialParams={readyCall ? { callId: readyCall.id, autoJoin: readyCall.autoJoin, initialCall: readyCall.call, join: readyCall.join } : undefined} options={{ title: 'Retailer calls' }} />
            </> : <>
              <Stack.Screen name="RetailerDashboard" component={RetailerDashboardScreen} options={{ headerShown: false }} />
              <Stack.Screen name="Settings" component={SettingsScreen} options={{ title: 'Profile settings' }} />
              <Stack.Screen name="Connection" component={ConnectionScreen} options={{ title: 'Connection check' }} />
              <Stack.Screen name="Orders" component={OrdersScreen} options={{ title: 'Bills and orders' }} />
              <Stack.Screen name="Counter" component={CounterScreen} options={{ title: 'Retail counter' }} />
              <Stack.Screen name="Calls" component={CallsScreen} initialParams={readyCall ? { callId: readyCall.id, autoJoin: readyCall.autoJoin, initialCall: readyCall.call, join: readyCall.join } : undefined} options={{ title: 'Supplier calls' }} />
            </>}
    </Stack.Navigator>
        {showChrome && !wide && kind ? <WorkspaceBottomNav kind={kind} name={account?.business?.name ?? 'BoloVyapar'}
          active={activeSection} onNavigate={navigateWorkspace} /> : null}
      </View>
    </View>
  </NavigationContainer>;
}

const styles = StyleSheet.create({
  workspaceShell: { flex: 1, flexDirection: 'row', backgroundColor: colors.background },
  workspaceMain: { flex: 1, minWidth: 0 },
  sidebarSlot: { width: 252 },
  sidebarHidden: { width: 0, overflow: 'hidden' },
  center: { flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', gap: spacing.lg, padding: spacing.xl },
  status: { color: colors.muted },
  error: { color: colors.error, textAlign: 'center' },
  actions: { width: '100%', maxWidth: 280, gap: spacing.md },
  callTransition: { flex: 1, backgroundColor: '#092D2A', alignItems: 'center', justifyContent: 'center', gap: spacing.xl,
    padding: spacing.xl },
  callEyebrow: { color: '#D6EFE8', fontSize: 15, fontWeight: '700', letterSpacing: 2 },
  callName: { color: '#FFFFFF', fontSize: 32, fontWeight: '800', textAlign: 'center' },
  callStatus: { color: '#FFFFFF', fontSize: 18 }
});
