import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { StatusBar } from 'expo-status-bar';
import { Animated, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Line, Path, Rect, Stop } from 'react-native-svg';
import type { RootStackParams } from '../../App';
import { useAuth } from '../auth/AuthProvider';
import { AppButton } from '../components/AppButton';
import { AppCard } from '../components/AppCard';
import { AppField } from '../components/AppField';
import { Screen } from '../components/Screen';
import { callsApi, type Call } from '../services/callsApi';
import { joinAudioCall, type CallAudio, type CallCaption } from '../services/callAudio';
import { colors, spacing, type } from '../theme/tokens';
import { Notice, SectionTitle } from './CommerceCommon';

type Props = NativeStackScreenProps<RootStackParams, 'Calls'>;
const message = (cause: unknown) => cause instanceof Error ? cause.message : 'Call failed';

export function CallsScreen({ route, navigation }: Props) {
  const { session, account } = useAuth();
  const supplier = account?.business?.kind === 'supplier';
  const [retailers, setRetailers] = useState<{ id: string; name: string }[]>([]);
  const [search, setSearch] = useState('');
  const [calls, setCalls] = useState<Call[]>(route.params?.initialCall ? [route.params.initialCall] : []);
  const [selectedId, setSelectedId] = useState(route.params?.callId ?? '');
  const [setupChecked, setSetupChecked] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [recordingConfigured, setRecordingConfigured] = useState(false);
  const [captionsConfigured, setCaptionsConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [audioState, setAudioState] = useState('Not connected');
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(false);
  const [bluetoothOn, setBluetoothOn] = useState(false);
  const [routeBusy, setRouteBusy] = useState(false);
  const [inCall, setInCall] = useState(false);
  const [talking, setTalking] = useState<string | null>(null);
  const [captions, setCaptions] = useState<CallCaption[]>([]);
  const [callTarget, setCallTarget] = useState<{ id: string; name: string } | null>(null);
  const [callConsent, setCallConsent] = useState(false);
  const [recordingChoice, setRecordingChoice] = useState(false);
  const [captionsChoice, setCaptionsChoice] = useState(false);
  const [callDetailsOpen, setCallDetailsOpen] = useState(false);
  const entrance = useRef(new Animated.Value(0)).current;
  const muteScale = useRef(new Animated.Value(1)).current;
  const speakerScale = useRef(new Animated.Value(1)).current;
  const bluetoothScale = useRef(new Animated.Value(1)).current;
  const endScale = useRef(new Animated.Value(1)).current;
  const audio = useRef<CallAudio | null>(null);
  const liveRef = useRef(false);
  const ringingRef = useRef(false);
  liveRef.current = inCall;
  const refreshing = useRef(false);
  const loadingSetup = useRef(false);
  const autoJoinStarted = useRef<string | null>(null);
  const selected = calls.find((call) => call.id === selectedId);
  ringingRef.current = selected?.status === 'ringing';

  const refresh = useCallback(async () => {
    if (!session || refreshing.current) return;
    refreshing.current = true;
    try {
      const result = await callsApi.list(session.access_token);
      setCalls((current) => JSON.stringify(current) === JSON.stringify(result.calls) ? current : result.calls);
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
        setCaptionsConfigured(result.captions_configured);
        setSetupChecked(true);
        if (supplier) {
          const connected = await callsApi.retailers(session.access_token);
          setRetailers(connected.retailers);
        }
      } catch (cause) { setError(message(cause)); }
      finally { loadingSetup.current = false; }
    };
    void loadSetup();
    let lastPoll = Date.now();
    const callsTimer = setInterval(() => {
      if (ringingRef.current || Date.now() - lastPoll >= 10000) {
        lastPoll = Date.now();
        void refresh();
      }
    }, 2000);
    const setupTimer = setInterval(() => { if (!liveRef.current) void loadSetup(); }, 30000);
    return () => { clearInterval(callsTimer); clearInterval(setupTimer); };
  }, [session, supplier, refresh]));

  useEffect(() => {
    if (!route.params?.callId) return;
    setSelectedId(route.params.callId);
    void refresh();
  }, [route.params?.callId, route.params?.autoJoin, refresh]);
  useEffect(() => {
    if (selected?.status !== 'active' || autoJoinStarted.current === selected.id || audio.current) return;
    autoJoinStarted.current = selected.id;
    void connect(selected.id).catch((cause) => setError(message(cause)));
  }, [selected?.id, selected?.status]);
  useEffect(() => {
    if (selected && !['ringing','active'].includes(selected.status) && audio.current) {
      const current = audio.current; audio.current = null;
      setInCall(false); setSpeakerOn(false); setBluetoothOn(false); setTalking(null);
      void current.leave().finally(() => setAudioState('Disconnected'));
    }
  }, [selected]);
  useEffect(() => () => { if (audio.current) void audio.current.leave(); }, []);
  useEffect(() => {
    if (!inCall) { entrance.setValue(0); return; }
    Animated.timing(entrance, { toValue: 1, duration: 320, useNativeDriver: true }).start();
  }, [inCall, entrance]);
  useEffect(() => { navigation.setOptions({ headerShown: !inCall }); }, [inCall, navigation]);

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
    const { token, url } = route.params?.callId === callId && route.params.join
      ? route.params.join : await callsApi.joinToken(session.access_token, callId);
    setAudioState('Connecting…');
    audio.current = await joinAudioCall(url, token, setAudioState, setTalking, (caption) => {
      setCaptions((current) => [...current.filter((item) => item.id !== caption.id), caption].slice(-12));
    });
    setCaptions([]); setInCall(true); setSpeakerOn(false); setBluetoothOn(false);
  }
  function pressScale(value: Animated.Value, pressed: boolean) {
    Animated.spring(value, { toValue: pressed ? 0.92 : 1, speed: 32, bounciness: 7, useNativeDriver: true }).start();
  }

  const ownConsent = selected ? (supplier ? selected.supplier_consent_at : selected.retailer_consent_at) : null;
  const otherConsent = selected ? (supplier ? selected.retailer_consent_at : selected.supplier_consent_at) : null;
  const ownCaptionsConsent = selected ? (supplier ? selected.supplier_captions_consent_at : selected.retailer_captions_consent_at) : null;
  const otherCaptionsConsent = selected ? (supplier ? selected.retailer_captions_consent_at : selected.supplier_captions_consent_at) : null;
  const active = selected && ['ringing','active'].includes(selected.status);
  if (selected?.status === 'active' && inCall && audio.current) return <SafeAreaView style={styles.fullCall} edges={['top', 'bottom']}>
    <StatusBar style="light" />
    <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
      <Defs><LinearGradient id="callBackground" x1="0" y1="0" x2="0" y2="1">
        <Stop offset="0" stopColor="#150E20" /><Stop offset="0.52" stopColor="#39304D" />
        <Stop offset="1" stopColor="#777B92" />
      </LinearGradient></Defs>
      <Rect width="100%" height="100%" fill="url(#callBackground)" />
    </Svg>
    <Animated.View style={[styles.phoneLayout, { opacity: entrance, transform: [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [20, 0] }) }] }]}>
      <Text style={styles.phoneEyebrow}>BOLOVYAPAR AUDIO · <CallTimer answeredAt={selected.answered_at} /></Text>
      <Text style={styles.phoneName}>{supplier ? selected.retailer_name : selected.supplier_name}</Text>
      <Text style={styles.phoneState}>{talking ? `${talking} is speaking` : audioState}</Text>
      <ScrollView style={styles.phoneMiddle} contentContainerStyle={styles.phoneMiddleContent}>
        {error ? <Text accessibilityRole="alert" style={styles.liveError}>{error}</Text> : null}
        <View style={styles.phonePanel}>
          <Text style={styles.phonePanelTitle}>Live conversation</Text>
          {captions.length ? captions.map((caption) => <View key={caption.id} style={styles.phoneCaptionLine}>
            <Text style={styles.phoneSpeaker}>{caption.speaker}</Text><Text style={styles.phoneCaptionText}>{caption.text}</Text>
          </View>) : <Text style={styles.phoneDetail}>{selected.captions_status === 'active' ? 'Listening for speech…' : 'Captions will appear here after both speakers agree.'}</Text>}
          {captionsConfigured && selected.captions_status !== 'stopped' ? <Pressable accessibilityRole="checkbox"
            accessibilityState={{ checked: Boolean(ownCaptionsConsent) }} disabled={busy}
            onPress={() => void action(async () => { if (session) await callsApi.captionsConsent(session.access_token, selected.id, !ownCaptionsConsent); })}>
            <Text style={styles.phoneConsent}>{ownCaptionsConsent ? '☑' : '☐'} I agree to live captions</Text>
          </Pressable> : null}
          <Text style={styles.phoneDetail}>{captionsConfigured ? `Other speaker: ${otherCaptionsConsent ? 'agreed' : 'waiting'} · ${selected.captions_status}` : 'Live captions are unavailable.'}</Text>
          <Text style={styles.phoneFinePrint}>With both speakers' agreement, audio is sent to Groq Whisper. Captions are shown during the call and not saved. Check any prices or quantities.</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={() => setCallDetailsOpen((open) => !open)} style={styles.phoneDetailToggle}>
          <Text style={styles.phoneDetailToggleText}>{callDetailsOpen ? 'Hide' : 'Show'} recording and order-draft options</Text>
        </Pressable>
        {callDetailsOpen ? <View style={styles.phonePanel}>
          <Text style={styles.phonePanelTitle}>Recording and order draft</Text>
          <Text style={styles.phoneDetail}>Both speakers must consent before recording. Audio is sent for AI transcription and removed after processing.</Text>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: Boolean(ownConsent), disabled: !recordingConfigured }}
            disabled={!recordingConfigured || busy} onPress={() => void action(async () => {
              if (session) await callsApi.consent(session.access_token, selected.id, !ownConsent);
            })}>
            <Text style={styles.phoneConsent}>{ownConsent ? '☑' : '☐'} I consent to recording and AI order processing</Text>
          </Pressable>
          <Text style={styles.phoneDetail}>Other speaker: {otherConsent ? 'consented' : 'waiting'} · {selected.recording_status}</Text>
        </View> : null}
        {selected.recording_status === 'recording' ? <Text style={styles.phoneRecording}>● Recording with both speakers' consent</Text> : null}
      </ScrollView>
      <View style={styles.phoneControls}>
        <Animated.View style={[styles.phoneControl, { transform: [{ scale: muteScale }] }]}><Pressable accessibilityRole="button" accessibilityLabel={muted ? 'Unmute microphone' : 'Mute microphone'}
          accessibilityState={{ selected: muted }} disabled={busy} style={styles.phoneControl}
          onPressIn={() => pressScale(muteScale, true)} onPressOut={() => pressScale(muteScale, false)}
          onPress={() => { const next = !muted; setMuted(next); void audio.current?.mute(next).catch((cause) => { setMuted(!next); setError(message(cause)); }); }}>
          <View style={[styles.phoneControlCircle, muted && styles.phoneControlSelected]}><CallIcon kind="mic" active={muted} /></View>
          <Text style={styles.phoneControlLabel}>{muted ? 'Unmute' : 'Mute'}</Text>
        </Pressable></Animated.View>
        <Animated.View style={[styles.phoneControl, { transform: [{ scale: speakerScale }] }]}><Pressable accessibilityRole="button" accessibilityLabel={speakerOn ? 'Turn speaker off' : 'Turn speaker on'}
          accessibilityState={{ selected: speakerOn }} disabled={busy || routeBusy || !audio.current.supportsSpeaker} style={styles.phoneControl}
          onPressIn={() => pressScale(speakerScale, true)} onPressOut={() => pressScale(speakerScale, false)}
          onPress={() => { const callAudio = audio.current; if (!callAudio) return;
            const next = !speakerOn; setRouteBusy(true);
            void callAudio.setSpeaker(next).then(() => { setSpeakerOn(next); setBluetoothOn(false); })
              .catch((cause) => setError(message(cause))).finally(() => setRouteBusy(false)); }}>
          <View style={[styles.phoneControlCircle, speakerOn && styles.phoneControlSelected]}><CallIcon kind="speaker" active={speakerOn} /></View>
          <Text style={styles.phoneControlLabel}>Speaker {speakerOn ? 'on' : 'off'}</Text>
        </Pressable></Animated.View>
        <Animated.View style={[styles.phoneControl, { transform: [{ scale: bluetoothScale }] }]}><Pressable accessibilityRole="button" accessibilityLabel={bluetoothOn ? 'Turn Bluetooth audio off' : 'Use Bluetooth audio'}
          accessibilityState={{ selected: bluetoothOn, disabled: !audio.current.supportsBluetooth }}
          disabled={busy || routeBusy || !audio.current.supportsBluetooth} style={styles.phoneControl}
          onPressIn={() => pressScale(bluetoothScale, true)} onPressOut={() => pressScale(bluetoothScale, false)}
          onPress={() => { const callAudio = audio.current; if (!callAudio) return;
            const next = !bluetoothOn; setRouteBusy(true);
            void callAudio.setBluetooth(next).then(() => { setBluetoothOn(next); setSpeakerOn(false); })
              .catch((cause) => setError(message(cause))).finally(() => setRouteBusy(false)); }}>
          <View style={[styles.phoneControlCircle, bluetoothOn && styles.phoneControlSelected, !audio.current.supportsBluetooth && styles.phoneControlDisabled]}><CallIcon kind="bluetooth" active={bluetoothOn} /></View>
          <Text style={styles.phoneControlLabel}>Bluetooth</Text>
        </Pressable></Animated.View>
      </View>
      <Animated.View style={{ transform: [{ scale: endScale }] }}><Pressable accessibilityRole="button" accessibilityLabel="End call" style={styles.phoneEnd}
        onPressIn={() => pressScale(endScale, true)} onPressOut={() => pressScale(endScale, false)}
        disabled={busy} onPress={() => void action(async () => {
          if (!session) return;
          await callsApi.end(session.access_token, selected.id);
          if (audio.current) { const current = audio.current; audio.current = null; await current.leave(); }
          setAudioState('Disconnected'); setInCall(false); setSpeakerOn(false); setBluetoothOn(false); setTalking(null);
        })}><CallIcon kind="end" /></Pressable></Animated.View>
    </Animated.View>
  </SafeAreaView>;

  return <Screen>
    <SectionTitle>Live retailer calls</SectionTitle>
    <Text style={styles.body}>Call a connected retailer, then review the order together. Recording and captions need separate agreement from both speakers.</Text>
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
            onPress={() => { setCallTarget(retailer); setCallConsent(false); setRecordingChoice(false); setCaptionsChoice(false); }} />
        </View>)}
      {retailers.length === 0 ? <Text style={styles.body}>Connect a retailer first in your dashboard.</Text> : null}
    </AppCard> : null}

    <Modal visible={Boolean(supplier && callTarget)} transparent animationType="fade"
      onRequestClose={() => setCallTarget(null)}>
    <View style={styles.consentOverlay}>{supplier && callTarget ? <View style={styles.consentModal}>
      <Text style={styles.heading}>Before calling {callTarget.name}</Text>
      <ConsentOption label="I agree to a live audio call" checked={callConsent} onPress={() => setCallConsent(!callConsent)} />
      <ConsentOption label="Record for an AI order draft (optional)" checked={recordingChoice}
        disabled={!recordingConfigured} onPress={() => setRecordingChoice(!recordingChoice)} />
      <ConsentOption label="Live captions (optional)" checked={captionsChoice}
        disabled={!captionsConfigured} onPress={() => setCaptionsChoice(!captionsChoice)} />
      <Text style={styles.body}>Recording or captions start only when the retailer also agrees. The audio call works without either option.</Text>
      <View style={styles.actions}>
        <AppButton title="Place call" disabled={!callConsent || busy} onPress={() => void action(async () => {
          if (!session) return;
          const { call } = await callsApi.create(session.access_token, callTarget.id, {
            call_consent: true, recording_consent: recordingChoice, captions_consent: captionsChoice });
          setCalls((current) => [call, ...current]); setSelectedId(call.id); setCallTarget(null);
          setNotice('Ringing. Wait for the retailer to accept.');
        })} />
        <AppButton title="Cancel" variant="secondary" onPress={() => setCallTarget(null)} />
      </View>
    </View> : null}</View></Modal>

    {selected ? <AppCard style={styles.card}>
      <Text style={styles.heading}>{supplier ? selected.retailer_name : selected.supplier_name}</Text>
      <Text style={styles.status}>Call: {selected.status} · Audio: {audioState}</Text>
      {selected.status === 'ringing' && !supplier ? <View style={styles.actions}>
        <AppButton title="Accept" disabled={busy} onPress={() => { setCallTarget({ id: selected.id, name: selected.supplier_name }); setCallConsent(false); setRecordingChoice(false); setCaptionsChoice(false); }} />
        <AppButton title="Decline" variant="secondary" disabled={busy} onPress={() => void action(async () => { if (session) await callsApi.respond(session.access_token, selected.id, false); })} />
      </View> : null}
      {selected.status === 'ringing' && !supplier && callTarget?.id === selected.id ? <View style={styles.consent}>
        <Text style={styles.name}>Before answering</Text>
        <ConsentOption label="I agree to a live audio call" checked={callConsent} onPress={() => setCallConsent(!callConsent)} />
        <ConsentOption label="Record for an AI order draft (optional)" checked={recordingChoice}
          disabled={!recordingConfigured} onPress={() => setRecordingChoice(!recordingChoice)} />
        <ConsentOption label="Live captions (optional)" checked={captionsChoice}
          disabled={!captionsConfigured} onPress={() => setCaptionsChoice(!captionsChoice)} />
        <AppButton title="Answer call" disabled={!callConsent || busy} onPress={() => void action(async () => {
          if (!session) return;
          const { call } = await callsApi.respond(session.access_token, selected.id, true,
            { call_consent: true, recording_consent: recordingChoice, captions_consent: captionsChoice });
          setCalls((current) => current.map((item) => item.id === call.id ? call : item)); setCallTarget(null);
          void Promise.allSettled([
            ...(recordingChoice ? [callsApi.consent(session.access_token, selected.id, true)] : []),
            ...(captionsChoice ? [callsApi.captionsConsent(session.access_token, selected.id, true)] : [])
          ]);
        })} />
      </View> : null}
      {(selected.status === 'active' || (supplier && selected.status === 'ringing')) && !audio.current ?
        <AppButton title={audioState === 'Connecting…' ? 'Connecting…' : 'Join audio'} disabled={busy || audioState === 'Connecting…'}
          onPress={() => void action(() => connect(selected.id))} /> : null}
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

function CallTimer({ answeredAt }: { answeredAt: string | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!answeredAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [answeredAt]);
  const seconds = answeredAt ? Math.max(0, Math.floor((now - Date.parse(answeredAt)) / 1000)) : 0;
  return <Text>{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</Text>;
}

function ConsentOption({ label, checked, disabled, onPress }: {
  label: string; checked: boolean; disabled?: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label}
    accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onPress}
    style={[styles.consentOption, disabled && styles.consentDisabled]}>
    <Text style={[styles.consentCheck, checked && styles.consentCheckSelected]}>{checked ? '✓' : ''}</Text>
    <Text style={styles.consentLabel}>{label}</Text>
  </Pressable>;
}

function CallIcon({ kind, active = false }: { kind: 'mic' | 'speaker' | 'bluetooth' | 'end'; active?: boolean }) {
  const stroke = active ? '#241C34' : '#FFFFFF';
  if (kind === 'end') return <Svg width={34} height={34} viewBox="0 0 32 32">
    <Path d="M4 20c7-6 17-6 24 0l-3 6-5-2v-4a17 17 0 0 0-8 0v4l-5 2z"
      fill="#FFFFFF" stroke="#FFFFFF" strokeLinejoin="round" />
  </Svg>;
  return <Svg width={30} height={30} viewBox="0 0 30 30">
    {kind === 'mic' ? <>
      <Rect x={11} y={4} width={8} height={14} rx={4} fill="none" stroke={stroke} strokeWidth={2.2} />
      <Path d="M7 14a8 8 0 0 0 16 0M15 22v4M11 26h8" fill="none" stroke={stroke} strokeWidth={2.2} strokeLinecap="round" />
      {active ? <Line x1={5} y1={5} x2={25} y2={25} stroke={stroke} strokeWidth={2.2} /> : null}
    </> : kind === 'speaker' ? <>
      <Path d="M5 12h5l7-6v18l-7-6H5z" fill="none" stroke={stroke} strokeWidth={2.2} strokeLinejoin="round" />
      <Path d="M21 10a7 7 0 0 1 0 10M24 7a11 11 0 0 1 0 16" fill="none" stroke={stroke} strokeWidth={2.2} strokeLinecap="round" />
    </> : <Path d="M15 3v24l8-7-16-12m0 14L23 9l-8-6" fill="none" stroke={stroke} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />}
  </Svg>;
}

const styles = StyleSheet.create({
  fullCall: { flex: 1, backgroundColor: '#171021' },
  phoneLayout: { flex: 1, alignSelf: 'center', width: '100%', maxWidth: 540,
    paddingHorizontal: spacing.xl, paddingTop: spacing.lg, paddingBottom: spacing.md },
  phoneEyebrow: { color: '#E3DCEB', fontSize: type.label, fontWeight: '700', letterSpacing: 1.5, textAlign: 'center' },
  phoneName: { color: '#FFFFFF', fontSize: 33, fontWeight: '700', textAlign: 'center', marginTop: spacing.xl },
  phoneState: { color: '#E5E0EB', fontSize: type.body, textAlign: 'center', marginTop: spacing.sm },
  phoneMiddle: { flex: 1, marginTop: spacing.xl, marginBottom: spacing.lg },
  phoneMiddleContent: { flexGrow: 1, justifyContent: 'flex-end', gap: spacing.md, paddingBottom: spacing.sm },
  phonePanel: { padding: spacing.lg, borderRadius: 22, backgroundColor: 'rgba(24, 18, 38, 0.7)', gap: spacing.sm },
  phonePanelTitle: { color: '#FFFFFF', fontSize: type.heading, fontWeight: '700' },
  phoneCaptionLine: { borderTopWidth: 1, borderColor: '#857E95', paddingTop: spacing.sm, gap: spacing.xs },
  phoneSpeaker: { color: '#EBCFE9', fontSize: type.label, fontWeight: '800' },
  phoneCaptionText: { color: '#FFFFFF', fontSize: type.body, lineHeight: 24 },
  phoneDetail: { color: '#E1DAE7', fontSize: type.label, lineHeight: 20 },
  phoneFinePrint: { color: '#CFC5D7', fontSize: 12, lineHeight: 17 },
  phoneConsent: { color: '#FFFFFF', fontSize: type.body, fontWeight: '700', paddingVertical: spacing.xs },
  phoneDetailToggle: { alignSelf: 'center', paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  phoneDetailToggleText: { color: '#FFFFFF', fontSize: type.label, textDecorationLine: 'underline' },
  phoneRecording: { color: '#FFCAC7', fontSize: type.label, textAlign: 'center', fontWeight: '700' },
  phoneControls: { flexDirection: 'row', justifyContent: 'space-evenly', gap: spacing.sm, marginBottom: spacing.lg },
  phoneControl: { flex: 1, alignItems: 'center', gap: spacing.xs },
  phoneControlCircle: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(29, 26, 45, 0.48)' },
  phoneControlSelected: { backgroundColor: '#D9D4E0' },
  phoneControlDisabled: { opacity: 0.42 },
  phoneControlIcon: { color: '#FFFFFF', fontSize: 31, fontWeight: '700' },
  phoneControlLabel: { color: '#FFFFFF', fontSize: type.label, textAlign: 'center' },
  phoneEnd: { width: 78, height: 78, borderRadius: 39, alignSelf: 'center', alignItems: 'center',
    justifyContent: 'center', backgroundColor: '#DB3838' },
  phoneEndIcon: { color: '#FFFFFF', fontSize: 40, transform: [{ rotate: '135deg' }] },
  consentOverlay: { flex: 1, backgroundColor: 'rgba(12, 18, 24, 0.64)', justifyContent: 'center', padding: spacing.lg },
  consentModal: { alignSelf: 'center', width: '100%', maxWidth: 460, padding: spacing.xl,
    borderRadius: 24, backgroundColor: colors.background, gap: spacing.md },
  card: { gap: spacing.md }, heading: { color: colors.ink, fontSize: type.heading, fontWeight: '800' },
  consentOption: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
  consentDisabled: { opacity: 0.45 },
  consentCheck: { width: 24, height: 24, borderRadius: 7, borderWidth: 2, borderColor: colors.primary,
    color: '#FFFFFF', textAlign: 'center', fontWeight: '800', fontSize: 16, lineHeight: 20 },
  consentCheckSelected: { backgroundColor: colors.primary },
  consentLabel: { flex: 1, color: colors.ink, fontSize: type.body, fontWeight: '600' },
  body: { color: colors.muted, fontSize: type.body, lineHeight: 23 },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  status: { color: colors.primaryDark, fontSize: type.body },
  warning: { color: colors.error, fontSize: type.body },
  recording: { color: colors.error, fontSize: type.body, fontWeight: '800' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  consent: { gap: spacing.md, padding: spacing.md, backgroundColor: colors.primarySoft, borderRadius: 10 },
  callRow: { borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.md, gap: spacing.xs },
  liveCall: { minHeight: 620, borderRadius: 24, backgroundColor: colors.primaryDark, alignItems: 'center',
    padding: spacing.xl, gap: spacing.lg },
  liveEyebrow: { color: '#CBE7DF', fontSize: type.label, fontWeight: '800', letterSpacing: 1 },
  avatar: { width: 110, height: 110, borderRadius: 55, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.primarySoft, marginTop: spacing.lg },
  avatarText: { color: colors.primaryDark, fontSize: 54, fontWeight: '800' },
  callerName: { color: '#FFFFFF', fontSize: 30, fontWeight: '800', textAlign: 'center' },
  liveState: { color: '#CBE7DF', fontSize: type.body, textAlign: 'center' },
  callControls: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.lg },
  callControl: { minWidth: 130, paddingVertical: spacing.lg, paddingHorizontal: spacing.md, borderRadius: 18,
    backgroundColor: '#286F68', alignItems: 'center', gap: spacing.xs },
  callControlSelected: { backgroundColor: '#DFF2EB' },
  controlIcon: { color: '#FFFFFF', fontSize: 26, fontWeight: '800' },
  controlLabel: { color: '#FFFFFF', fontSize: type.label, fontWeight: '800' },
  controlSelectedText: { color: colors.primaryDark },
  captionBox: { alignSelf: 'stretch', minHeight: 150, padding: spacing.lg, borderRadius: 18,
    backgroundColor: '#F4FAF7', gap: spacing.sm },
  captionTitle: { color: colors.primaryDark, fontSize: type.heading, fontWeight: '800' },
  captionLine: { borderTopWidth: 1, borderColor: colors.border, paddingTop: spacing.sm, gap: spacing.xs },
  captionSpeaker: { color: colors.primary, fontWeight: '800', fontSize: type.label },
  captionText: { color: colors.ink, fontSize: type.body },
  captionEmpty: { color: colors.muted, fontSize: type.body },
  liveHint: { color: '#CBE7DF', fontSize: type.label, textAlign: 'center' },
  liveError: { color: '#FFCAC7', fontSize: type.body, textAlign: 'center' },
  hangUp: { backgroundColor: '#D94C47', borderRadius: 18, alignSelf: 'stretch', padding: spacing.lg,
    alignItems: 'center' },
  hangUpText: { color: '#FFFFFF', fontSize: type.heading, fontWeight: '800' }
});
