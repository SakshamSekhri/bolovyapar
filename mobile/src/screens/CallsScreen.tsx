import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { RootStackParams } from '../../App';
import { useAuth } from '../auth/AuthProvider';
import { AppButton } from '../components/AppButton';
import { AppCard } from '../components/AppCard';
import { AppField } from '../components/AppField';
import { Screen } from '../components/Screen';
import { callsApi, type Call } from '../services/callsApi';
import { joinAudioCall, type CallAudio } from '../services/callAudio';
import { colors, spacing, type } from '../theme/tokens';
import { Notice, SectionTitle } from './CommerceCommon';

type Props = NativeStackScreenProps<RootStackParams, 'Calls'>;
const message = (cause: unknown) => cause instanceof Error ? cause.message : 'Call failed';

export function CallsScreen({ route, navigation }: Props) {
  const { session, account } = useAuth();
  const supplier = account?.business?.kind === 'supplier';
  const [retailers, setRetailers] = useState<{ id: string; name: string }[]>([]);
  const [search, setSearch] = useState('');
  const [calls, setCalls] = useState<Call[]>([]);
  const [selectedId, setSelectedId] = useState(route.params?.callId ?? '');
  const [setupChecked, setSetupChecked] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [recordingConfigured, setRecordingConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [audioState, setAudioState] = useState('Not connected');
  const [muted, setMuted] = useState(false);
  const audio = useRef<CallAudio | null>(null);
  const refreshing = useRef(false);
  const loadingSetup = useRef(false);
  const autoJoinStarted = useRef<string | null>(null);
  const selected = calls.find((call) => call.id === selectedId);

  const refresh = useCallback(async () => {
    if (!session || refreshing.current) return;
    refreshing.current = true;
    try {
      const result = await callsApi.list(session.access_token);
      setCalls(result.calls);
      setError(null);
    } catch (cause) { setError(message(cause)); }
    finally { refreshing.current = false; }
  }, [session]);

  useFocusEffect(useCallback(() => {
    if (!session) return;
    void refresh();
    const loadSetup = async () => {
      if (loadingSetup.current) return;
      loadingSetup.current = true;
      try {
        const result = await callsApi.status(session.access_token);
        setConfigured(result.configured); setRecordingConfigured(result.recording_configured);
        setSetupChecked(true);
        if (supplier) {
          const connected = await callsApi.retailers(session.access_token);
          setRetailers(connected.retailers);
        }
      } catch (cause) { setError(message(cause)); }
      finally { loadingSetup.current = false; }
    };
    void loadSetup();
    const callsTimer = setInterval(() => void refresh(), 10000);
    const setupTimer = setInterval(() => void loadSetup(), 30000);
    return () => { clearInterval(callsTimer); clearInterval(setupTimer); };
  }, [session, supplier, refresh]));

  useEffect(() => { if (route.params?.callId) setSelectedId(route.params.callId); }, [route.params?.callId]);
  useEffect(() => {
    if (!route.params?.autoJoin || selected?.status !== 'active' || autoJoinStarted.current === selected.id || audio.current) return;
    autoJoinStarted.current = selected.id;
    void connect(selected.id).catch((cause) => setError(message(cause)));
  }, [route.params?.autoJoin, selected?.id, selected?.status]);
  useEffect(() => {
    if (selected && !['ringing','active'].includes(selected.status) && audio.current) {
      const current = audio.current; audio.current = null;
      void current.leave().finally(() => setAudioState('Disconnected'));
    }
  }, [selected]);
  useEffect(() => () => { if (audio.current) void audio.current.leave(); }, []);

  async function action(work: () => Promise<void>) {
    setBusy(true); setError(null); setNotice(null);
    try { await work(); await refresh(); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  async function connect(callId: string) {
    if (!session || !account?.business) return;
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) throw new Error('Microphone permission is required for a live call');
    const { token, url } = await callsApi.joinToken(session.access_token, callId);
    setAudioState('Connecting…');
    audio.current = await joinAudioCall(url, token, setAudioState);
  }

  const ownConsent = selected ? (supplier ? selected.supplier_consent_at : selected.retailer_consent_at) : null;
  const otherConsent = selected ? (supplier ? selected.retailer_consent_at : selected.supplier_consent_at) : null;
  const active = selected && ['ringing','active'].includes(selected.status);

  return <Screen>
    <SectionTitle>Live retailer calls</SectionTitle>
    <Text style={styles.body}>Call a connected retailer, then review the order together. Both speakers must consent before the call is recorded for a draft.</Text>
    {!setupChecked ? <Text style={styles.body}>Checking calling setup…</Text> : !configured ?
      <AppCard><Text style={styles.warning}>LiveKit calling is not configured yet. You can still use Voice to order or create a manual order.</Text></AppCard> : null}
    <Notice error={error} message={notice} />

    {supplier ? <AppCard style={styles.card}>
      <Text style={styles.heading}>Call a retailer</Text>
      <AppField label="Search connected retailers" value={search} onChangeText={setSearch} placeholder="Name" />
      {retailers.filter((retailer) => retailer.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
        .map((retailer) => <View key={retailer.id} style={styles.row}>
          <Text style={styles.name}>{retailer.name}</Text>
          <AppButton title="Call" disabled={busy || !configured || Boolean(calls.find((call) => ['ringing','active'].includes(call.status)))}
            onPress={() => void action(async () => {
              if (!session) return;
              const { call } = await callsApi.create(session.access_token, retailer.id);
              setSelectedId(call.id); setNotice('Ringing. Wait for the retailer to accept.');
            })} />
        </View>)}
      {retailers.length === 0 ? <Text style={styles.body}>Connect a retailer first in your dashboard.</Text> : null}
    </AppCard> : null}

    {selected ? <AppCard style={styles.card}>
      <Text style={styles.heading}>{supplier ? selected.retailer_name : selected.supplier_name}</Text>
      <Text style={styles.status}>Call: {selected.status} · Audio: {audioState}</Text>
      {selected.status === 'ringing' && !supplier ? <View style={styles.actions}>
        <AppButton title="Accept" disabled={busy} onPress={() => void action(async () => { if (session) await callsApi.respond(session.access_token, selected.id, true); })} />
        <AppButton title="Decline" variant="secondary" disabled={busy} onPress={() => void action(async () => { if (session) await callsApi.respond(session.access_token, selected.id, false); })} />
      </View> : null}
      {(selected.status === 'active' || (supplier && selected.status === 'ringing')) && !audio.current ?
        <AppButton title="Join audio" disabled={busy} onPress={() => void action(() => connect(selected.id))} /> : null}
      {audio.current ? <AppButton title={muted ? 'Unmute microphone' : 'Mute microphone'} variant="secondary" disabled={busy}
        onPress={() => void action(async () => { await audio.current?.mute(!muted); setMuted(!muted); })} /> : null}

      {selected.status === 'active' ? <View style={styles.consent}>
        <Text style={styles.name}>Recording and AI draft</Text>
        <Text style={styles.body}>If both people agree, LiveKit records the call to private storage for Groq Whisper transcription and order extraction; Sarvam may be used as backup. Withdrawing consent stops recording and deletes captured audio without AI processing. Processed audio is deleted; the supplier's transcript and editable draft are kept for up to 30 days.</Text>
        {!recordingConfigured ? <Text style={styles.warning}>Call recording storage is being set up. Live audio works; use a voice memo to create an order draft.</Text> : null}
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: Boolean(ownConsent), disabled: !recordingConfigured || selected.recording_status === 'stopping' }}
          disabled={!recordingConfigured || selected.recording_status === 'stopping'}
          onPress={() => void action(async () => { if (session) await callsApi.consent(session.access_token, selected.id, !ownConsent); })}>
          <Text style={styles.name}>{ownConsent ? '☑' : '☐'} I consent to recording and AI processing</Text>
        </Pressable>
        <Text style={styles.body}>Other participant: {otherConsent ? 'consented' : 'not yet consented'}</Text>
        {['starting','recording'].includes(selected.recording_status) ?
          <Text accessibilityRole="alert" style={styles.recording}>● Recording {selected.recording_status === 'starting' ? 'starting' : 'in progress'}</Text> : null}
        {selected.recording_status === 'failed' ? <Text style={styles.warning}>{selected.recording_error ?? 'Recording failed'}. You can use a voice memo after the call.</Text> : null}
      </View> : null}
      {active ? <AppButton title="End call" variant="secondary" disabled={busy} onPress={() => void action(async () => {
        if (!session) return;
        await callsApi.end(session.access_token, selected.id);
        if (audio.current) { const current = audio.current; audio.current = null; await current.leave(); setAudioState('Disconnected'); }
      })} /> : null}
      {selected.recording_status === 'processing' ? <Text style={styles.body}>Processing the call into an order draft…</Text> : null}
      {selected.status === 'ended' && selected.recording_status === 'failed' ?
        <Text style={styles.warning}>{selected.recording_error ?? 'Call draft processing failed'}. You can create a voice memo order instead.</Text> : null}
      {supplier && selected.status === 'ended' && selected.recording_status === 'stopping' ?
        <AppButton title="Process recorded call" disabled={busy} onPress={() => void action(async () => {
          if (!session) return;
          const result = await callsApi.process(session.access_token, selected.id);
          if (result.call.recording_status === 'stopping') setNotice('Recording is still finishing. Tap Process recorded call again shortly.');
        })} /> : null}
      {selected.recording_status === 'ready' && supplier ? <AppButton title="Review call order draft"
        onPress={() => navigation.navigate('VoiceOrder', { callId: selected.id })} /> : null}
      {selected.transcript && supplier ? <Text selectable style={styles.body}>Transcript: {selected.transcript}</Text> : null}
    </AppCard> : null}

    <AppCard style={styles.card}>
      <Text style={styles.heading}>Recent calls</Text>
      {calls.length === 0 ? <Text style={styles.body}>No calls yet.</Text> : calls.map((call) => <Pressable key={call.id} onPress={() => setSelectedId(call.id)} style={styles.callRow}>
        <Text style={styles.name}>{supplier ? call.retailer_name : call.supplier_name}</Text>
        <Text style={styles.body}>{call.status} · {new Date(call.created_at).toLocaleString('en-IN')}</Text>
        {call.status === 'ringing' && !supplier ? <Text style={styles.warning}>Incoming call — tap to answer</Text> : null}
      </Pressable>)}
    </AppCard>

    <View style={styles.actions}>
      {supplier ? <><AppButton title="Voice memo order" variant="secondary" onPress={() => navigation.navigate('VoiceOrder')} />
        <AppButton title="Manual order" variant="secondary" onPress={() => navigation.navigate('Orders')} /></> : null}
    </View>
  </Screen>;
}

const styles = StyleSheet.create({
  card: { gap: spacing.md }, heading: { color: colors.ink, fontSize: type.heading, fontWeight: '800' },
  body: { color: colors.muted, fontSize: type.body, lineHeight: 23 },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  status: { color: colors.primaryDark, fontSize: type.body },
  warning: { color: colors.error, fontSize: type.body },
  recording: { color: colors.error, fontSize: type.body, fontWeight: '800' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  consent: { gap: spacing.md, padding: spacing.md, backgroundColor: colors.primarySoft, borderRadius: 10 },
  callRow: { borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.md, gap: spacing.xs }
});
