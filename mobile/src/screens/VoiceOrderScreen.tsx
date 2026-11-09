import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RecordingPresets, createAudioPlayer, requestRecordingPermissionsAsync, setAudioModeAsync,
  useAudioRecorder, useAudioRecorderState, useAudioStream } from 'expo-audio';
import { playReviewAudio, prepareMediaPlayback, stopReviewAudio } from '../services/mediaPlayback';
import { meterSpeechRanges, type MeterSample, type SpeechRange } from '../services/meterSpeechRanges';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { randomUUID } from 'expo-crypto';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { RootStackParams } from '../../App';
import { useAuth } from '../auth/AuthProvider';
import { AppButton } from '../components/AppButton';
import { AppCard } from '../components/AppCard';
import { AppField } from '../components/AppField';
import { AppIcon } from '../components/AppIcon';
import { Screen } from '../components/Screen';
import { commerceApi, type Contact, type OrderInput, type Product, type VoiceResult } from '../services/commerceApi';
import { callsApi } from '../services/callsApi';
import { prepareVoiceAudio } from '../services/prepareVoiceAudio';
import { mergeTimedTranscripts, shouldFlushVoiceChunk, wavBytes, type PcmPart,
  type TimedTranscript } from '../services/streamVoiceAudio';
import { colors, radius, spacing, type } from '../theme/tokens';
import { Choice, Notice, Row, SectionTitle, decimal, displayQuantity, displayUnit, parseDecimal, rupees } from './CommerceCommon';

type Props = NativeStackScreenProps<RootStackParams, 'VoiceOrder'>;
type NativeReviewPlayer = { kind: 'native-review'; key: string };
type Sample = { uri: string; name: string; mimeType: string; file?: globalThis.File; durationSeconds?: number;
  playbackRanges?: SpeechRange[] };
type Line = { key: number; search: string; productId: string; unitId: string; quantity: string; rate: string; discount: string;
  rateSource: 'spoken' | 'retailer' | 'catalog' | 'edited' | null;
  instructions: string; evidence: string; confidence: number | null; issues: string[]; reviewed: boolean; showAllProducts: boolean;
  oneOffApproved: boolean; unitName: string; spokenRateUnit: string; gstRate: string; hsnCode: string;
  spokenQuantity: number | null; spokenUnit: string; spokenRate: number | null; bottleSizeLitres: string;
  spokenTotal: number | null;
  suggestions: { product_id: string; name: string; score: number }[]; spokenName: string; aliasDismissed: boolean;
  audioClip: { start_sec: number; end_sec: number; approximate?: boolean } | null };
const blankLine = (key: number): Line => ({ key, search: '', productId: '', unitId: '', quantity: '', rate: '', discount: '0',
  rateSource: null, instructions: '', evidence: '', confidence: null, issues: [], reviewed: false, showAllProducts: false,
  oneOffApproved: false, unitName: '', spokenRateUnit: '', gstRate: '', hsnCode: '', suggestions: [],
  spokenQuantity: null, spokenUnit: '', spokenRate: null, spokenTotal: null, bottleSizeLitres: '',
  spokenName: '', aliasDismissed: false, audioClip: null });
const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong';
function audioMime(name: string, reported?: string) {
  if (reported?.startsWith('audio/') || reported === 'application/ogg') return reported;
  const extension = name.toLocaleLowerCase().split('.').pop();
  return ({ wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac',
    webm: 'audio/webm', ogg: 'audio/ogg' } as Record<string, string>)[extension ?? ''] ?? 'application/octet-stream';
}

function metricUnit(value: string) {
  const unit = value.normalize('NFKC').toLocaleLowerCase().replace(/^(per|प्रति)\s+/u, '').trim();
  if (/^(kg|kgs|kilo|kilos|kilogram|kilograms|किलो|किल्लो|किलोग्राम|केजी)$/.test(unit)) return 'kg';
  if (/^(g|gm|gram|grams|ग्राम)$/.test(unit)) return 'g';
  if (/^(l|lt|ltr|ltrs|liter|liters|litre|litres|लीटर|लिटर|लितर|लेटर)$/.test(unit)) return 'l';
  if (/^(ml|milliliter|milliliters|millilitre|millilitres|मिलीलीटर|मिली लीटर)$/.test(unit)) return 'ml';
  return null;
}
function bottleUnit(value: string) { return /^(?:bottles?|बोतल|बोतलें)$/iu.test(value.trim()); }
function metricRatio(from: string, to: string) {
  const a = metricUnit(from), b = metricUnit(to);
  if (!a || !b) return null;
  if (a === b) return 1;
  if ((a === 'kg' || a === 'g') && (b === 'kg' || b === 'g') ||
    (a === 'l' || a === 'ml') && (b === 'l' || b === 'ml')) return (a === 'kg' || a === 'l' ? 1000 : 1) /
      (b === 'kg' || b === 'l' ? 1000 : 1);
  return null;
}
function aliasKey(value: string) {
  return value.normalize('NFKC').trim().toLocaleLowerCase('en-IN').replace(/\s+/g, ' ');
}
function meterLevel(db: number) {
  return Math.max(0, Math.min(1, (db + 60) / 55));
}

function lineEstimate(line: Line) {
  try {
    const quantity = parseDecimal(line.quantity, 3, 'quantity');
    const rate = parseDecimal(line.rate, 2, 'rate');
    const discountBps = parseDecimal(line.discount, 2, 'discount');
    if (quantity <= 0 || discountBps > 10000) return null;
    const gross = line.spokenTotal !== null && line.rateSource === 'spoken'
      ? BigInt(parseDecimal(String(line.spokenTotal), 2, 'line total'))
      : (BigInt(quantity) * BigInt(rate) + 500n) / 1000n;
    const discount = (gross * BigInt(discountBps) + 5000n) / 10000n;
    if (gross > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return { gross_paise: Number(gross), discount_paise: Number(discount), taxable_paise: Number(gross - discount) };
  } catch { return null; }
}

function matchingRetailers(contacts: Contact[], search: string): Contact[] {
  const terms = search.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return contacts;
  return contacts.filter((contact) => {
    const fields = [contact.name, contact.phone, contact.email].filter(Boolean)
      .join(' ').normalize('NFKC').toLocaleLowerCase();
    return terms.every((term) => fields.includes(term));
  });
}

function matchingProducts(products: Product[], search: string): Product[] {
  const terms = search.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return products;
  return products.filter((product) => {
    const fields = [product.name, product.sku, ...product.aliases].filter(Boolean)
      .join(' ').normalize('NFKC').toLocaleLowerCase();
    return terms.every((term) => fields.includes(term));
  });
}

function speechSpelling(value: string) {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '');
}

function phoneticSpelling(value: string) {
  const letters: Record<string, string> = { क: 'k', ख: 'kh', ग: 'g', घ: 'gh', च: 'ch', छ: 'chh',
    ज: 'j', झ: 'jh', ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', त: 't', थ: 'th', द: 'd', ध: 'dh',
    न: 'n', प: 'p', फ: 'f', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v',
    श: 'sh', ष: 'sh', स: 's', ह: 'h', ड़: 'r', ढ़: 'rh', क़: 'k', ख़: 'kh', ग़: 'g', ज़: 'z', फ़: 'f' };
  return [...value.normalize('NFKC').toLocaleLowerCase()]
    .map((letter) => letter === 'ं' || letter === 'ँ' ? 'n' : letters[letter] ?? letter)
    .join('').replace(/\p{M}/gu, '').replace(/ph/g, 'f').replace(/[aeiou]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function spellingDistance(left: string, right: string) {
  const a = [...left], b = [...right];
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1,
      row[j - 1]! + Number(a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length]!;
}

function suggestedProducts(products: Product[], search: string): Product[] {
  const wanted = speechSpelling(search);
  const phonetic = phoneticSpelling(search);
  if ([...wanted].length < 2 && phonetic.length < 2) return [];
  const limit = [...wanted].length >= 5 ? 2 : 1;
  return products.map((product) => ({ product, distance: Math.min(...[product.name, ...product.aliases]
    .flatMap((name) => {
      const plain = speechSpelling(name), sound = phoneticSpelling(name);
      return [plain && plain[0] === wanted[0] ? spellingDistance(wanted, plain) : 999,
        phonetic && sound && sound[0] === phonetic[0] ? spellingDistance(phonetic, sound) : 999];
    })) }))
    .filter(({ distance }) => distance <= limit)
    .sort((a, b) => a.distance - b.distance || a.product.name.localeCompare(b.product.name))
    .slice(0, 8).map(({ product }) => product);
}

export function VoiceOrderScreen({ navigation, route }: Props) {
  const { session, account } = useAuth();
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1,
    isMeteringEnabled: true, android: { ...RecordingPresets.HIGH_QUALITY.android, audioSource: 'voice_communication' } });
  const nativeRecorderState = useAudioRecorderState(recorder, 120);
  const recordingMode = useRef<'stream' | 'recorder' | 'web'>('recorder');
  const pcmParts = useRef<PcmPart[]>([]);
  const pcmBytes = useRef(0);
  const pcmRate = useRef(16000);
  const nextChunkAt = useRef(0);
  const chunkCursor = useRef(0);
  const chunkPeakDb = useRef(-80);
  const lastSpeechAt = useRef(0);
  const chunkTasks = useRef<Promise<TimedTranscript | null>[]>([]);
  const completedChunks = useRef<TimedTranscript[]>([]);
  const chunkFailed = useRef(false);
  const prefetchedSpeech = useRef<{ transcript: string; words: { word: string; start: number; end: number }[] } | null>(null);
  const processingGeneration = useRef(0);
  const [earlyTranscript, setEarlyTranscript] = useState('');
  const [previewWarning, setPreviewWarning] = useState(false);
  const { stream: audioStream } = useAudioStream({ sampleRate: 16000, channels: 1, encoding: 'int16',
    onBuffer: (buffer) => {
      if (!recordingRef.current || pausedRef.current || recordingMode.current !== 'stream') return;
      const bytes = new Uint8Array(buffer.data).slice();
      const at = pcmBytes.current;
      pcmParts.current.push({ bytes, start: at, end: at + bytes.length });
      pcmBytes.current += bytes.length;
      pcmRate.current = buffer.sampleRate;
      let power = 0;
      const samples = new Int16Array(bytes.buffer);
      for (const value of samples) power += value * value;
      const db = samples.length ? 20 * Math.log10(Math.max(1, Math.sqrt(power / samples.length)) / 32768) : -80;
      const elapsed = pcmBytes.current / (buffer.sampleRate * 2);
      meterSamples.current.push({ at: elapsed, db });
      setMeterHistory((current) => [...current.slice(1), meterLevel(db)]);
      chunkPeakDb.current = Math.max(chunkPeakDb.current, db);
      if (db >= Math.min(-34, chunkPeakDb.current - 12)) lastSpeechAt.current = elapsed;
      const firstChunk = chunkTasks.current.length === 0;
      if (pcmBytes.current >= nextChunkAt.current && shouldFlushVoiceChunk(
        (pcmBytes.current - chunkCursor.current) / (buffer.sampleRate * 2),
        elapsed - lastSpeechAt.current, firstChunk)) {
        queueVoiceChunk(pcmBytes.current);
        nextChunkAt.current = pcmBytes.current + buffer.sampleRate * 2 * 15;
        chunkPeakDb.current = -80;
        lastSpeechAt.current = elapsed;
      }
    } });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordedMs = useRef(0);
  const meterSamples = useRef<MeterSample[]>([]);
  const latestMeterDb = useRef<number | undefined>(undefined);
  const segmentStartedAt = useRef(0);
  const recordingRef = useRef(false);
  const pausedRef = useRef(false);
  const webRecorder = useRef<MediaRecorder | null>(null);
  const webMeter = useRef<{ context: AudioContext; interval: ReturnType<typeof setInterval> } | null>(null);
  const webChunks = useRef<Blob[]>([]);
  const webSampleUrl = useRef<string | null>(null);
  const preparedWebAudioUrl = useRef<string | null>(null);
  const temporaryNativeAudio = useRef<string | null>(null);
  const nextKey = useRef(1);
  const loadedCallId = useRef<string | null>(null);
  const pendingCreateId = useRef<string | null>(null);
  const pendingCreateInputKey = useRef<string | null>(null);
  const savedInputKey = useRef<string | null>(null);
  const savingRef = useRef(false);
  const processingRef = useRef(false);
  const audioPlayer = useRef<ReturnType<typeof createAudioPlayer> | HTMLAudioElement | NativeReviewPlayer | null>(null);
  const [playingAudio, setPlayingAudio] = useState<string | null>(null);
  const [callAudioUntil, setCallAudioUntil] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [finishingRecording, setFinishingRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [recordedSeconds, setRecordedSeconds] = useState(0);
  const [meterHistory, setMeterHistory] = useState<number[]>(Array(18).fill(0));
  const [meterAvailable, setMeterAvailable] = useState(true);
  const [sample, setSample] = useState<Sample | null>(null);
  const [recoverableRecordings, setRecoverableRecordings] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<VoiceResult | null>(null);
  const [fullCheckPending, setFullCheckPending] = useState(false);
  const [fullCheckResult, setFullCheckResult] = useState<VoiceResult | null>(null);
  const [fullCheckConflict, setFullCheckConflict] = useState(false);
  const [fullCheckFailed, setFullCheckFailed] = useState(false);
  const [contactId, setContactId] = useState('');
  const [retailerSearch, setRetailerSearch] = useState('');
  const [retailerReviewed, setRetailerReviewed] = useState(false);
  const [place, setPlace] = useState('');
  const [instructions, setInstructions] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [quote, setQuote] = useState<Awaited<ReturnType<typeof commerceApi.quoteOrder>>['quote'] | null>(null);
  const [quoteKey, setQuoteKey] = useState('');
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteRetry, setQuoteRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [savedOrderId, setSavedOrderId] = useState<string | null>(null);
  const [aliasSavingKey, setAliasSavingKey] = useState<number | null>(null);

  useEffect(() => { latestMeterDb.current = nativeRecorderState.metering; }, [nativeRecorderState.metering]);
  useEffect(() => {
    if (Platform.OS === 'web' || !recording || paused || recordingMode.current === 'stream') return;
    const interval = setInterval(() => {
      const db = latestMeterDb.current;
      if (db === undefined) return;
      const at = (recordedMs.current + Date.now() - segmentStartedAt.current) / 1000;
      if (meterSamples.current.length < 1200) meterSamples.current.push({ at, db });
      setMeterHistory((current) => [...current.slice(1), meterLevel(db)]);
    }, 120);
    return () => clearInterval(interval);
  }, [recording, paused]);

  useEffect(() => {
    if (!recording || paused) return;
    const update = () => setRecordedSeconds(Math.floor((recordedMs.current + Date.now() - segmentStartedAt.current) / 1000));
    const interval = setInterval(update, 250);
    return () => clearInterval(interval);
  }, [recording, paused]);

  useFocusEffect(useCallback(() => {
    if (!session) return;
    let active = true;
    setLoading(true);
    Promise.all([commerceApi.products(session.access_token), commerceApi.contacts(session.access_token)]).then(([p, c]) => {
      if (!active) return;
      const availableProducts = p.products.filter((item) => !item.archived_at);
      setProducts(availableProducts);
      setLines((current) => current.map((line) => {
        const product = availableProducts.find((item) => item.id === line.productId);
        if (!line.productId || !product) return line.productId ? { ...line, productId: '', unitId: '', reviewed: false } : line;
        if (line.unitId && !product.units.some((unit) => unit.id === line.unitId && unit.active)) {
          return { ...line, unitId: '', reviewed: false };
        }
        return line;
      }));
      const available = c.contacts.filter((item) => !item.archived_at);
      setContacts(available);
      setContactId((current) => available.some((contact) => contact.id === current) ? current : '');
      setRetailerReviewed(false);
      setError(null);
    }).catch((cause: unknown) => { if (active) setError(message(cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; stopCallPlayback(); };
  }, [session]));
  useEffect(() => () => {
    stopCallPlayback();
    if (timer.current) clearTimeout(timer.current);
    if (webMeter.current) {
      clearInterval(webMeter.current.interval);
      void webMeter.current.context.close().catch(() => undefined);
      webMeter.current = null;
    }
    webRecorder.current?.stream.getTracks().forEach((track) => track.stop());
    releaseTemporaryRecording(false);
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web' || !session?.user.id) return;
    try {
      const prefix = `voice-order-${session.user.id}-`;
      const recordings = new Directory(Paths.document).list()
        .filter((entry): entry is File => entry instanceof File && entry.name.startsWith(prefix))
        .sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0));
      setRecoverableRecordings(recordings);
    } catch { setRecoverableRecordings([]); }
  }, [session?.user.id]);

  function releaseTemporaryRecording(deleteNative = true) {
    if (webSampleUrl.current) { URL.revokeObjectURL(webSampleUrl.current); webSampleUrl.current = null; }
    if (preparedWebAudioUrl.current) { URL.revokeObjectURL(preparedWebAudioUrl.current); preparedWebAudioUrl.current = null; }
    if (temporaryNativeAudio.current) {
      const uri = temporaryNativeAudio.current;
      if (deleteNative) {
        try { const file = new File(uri); if (file.exists) file.delete(); }
        catch { /* The recording can be removed from the app later. */ }
        setRecoverableRecordings((current) => current.filter((file) => file.uri !== uri));
      }
      temporaryNativeAudio.current = null;
    }
  }

  function stopCallPlayback() {
    const player = audioPlayer.current;
    audioPlayer.current = null;
    if (Platform.OS === 'web' && player) { const webPlayer = player as HTMLAudioElement; webPlayer.pause(); webPlayer.src = ''; }
    else if (player && 'kind' in player && player.kind === 'native-review') void stopReviewAudio().catch(() => undefined);
    else if (player) { const nativePlayer = player as ReturnType<typeof createAudioPlayer>; nativePlayer.pause(); nativePlayer.release(); }
    setPlayingAudio(null);
  }

  function startNativePlayback(key: string, uri: string, ranges: { start_sec: number; end_sec: number }[]) {
    const marker: NativeReviewPlayer = { kind: 'native-review', key };
    audioPlayer.current = marker;
    void playReviewAudio(uri, ranges).then(() => {
      if (audioPlayer.current === marker) { audioPlayer.current = null; setPlayingAudio(null); }
    }).catch((cause: unknown) => {
      if (audioPlayer.current === marker) { audioPlayer.current = null; setPlayingAudio(null); setError(message(cause)); }
    });
  }

  async function playCallAudio(key: string, clip?: { start_sec: number; end_sec: number } | null) {
    if (!session || !route.params?.callId) return;
    if (playingAudio === key) { stopCallPlayback(); return; }
    stopCallPlayback(); setError(null);
    try {
      const { url } = await callsApi.audioUrl(session.access_token, route.params.callId);
      setPlayingAudio(key);
      if (Platform.OS === 'android') {
        startNativePlayback(key, url, clip ? [clip] : []);
      } else if (Platform.OS === 'web') {
        const player = new Audio(url);
        audioPlayer.current = player;
        player.onloadedmetadata = () => { if (clip) player.currentTime = clip.start_sec; };
        player.ontimeupdate = () => { if (clip && player.currentTime >= clip.end_sec) stopCallPlayback(); };
        player.onended = stopCallPlayback;
        player.onerror = () => { setError('Could not play this call audio'); stopCallPlayback(); };
        await player.play();
      } else {
        await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false, shouldRouteThroughEarpiece: false });
        await prepareMediaPlayback();
        const player = createAudioPlayer({ uri: url }, { updateInterval: 150 });
        audioPlayer.current = player;
        let started = false;
        player.addListener('playbackStatusUpdate', (status) => {
          if (audioPlayer.current !== player) return;
          if (status.error) { setError(status.error); stopCallPlayback(); return; }
          if (!started && status.isLoaded) {
            started = true;
            void (clip ? player.seekTo(clip.start_sec) : Promise.resolve()).then(async () => {
              await prepareMediaPlayback(); player.play();
            })
              .catch((cause: unknown) => { setError(message(cause)); stopCallPlayback(); });
          }
          if (started && (status.didJustFinish || clip && status.currentTime >= clip.end_sec)) stopCallPlayback();
        });
      }
    } catch (cause) { setError(message(cause)); stopCallPlayback(); }
  }

  async function playMemoAudio(key: string, clip?: { start_sec: number; end_sec: number } | null, original = false) {
    if (!sample) return;
    if (key.startsWith('memo-') && key !== 'memo-full' && !clip && !original) {
      setError('A reliable short clip is unavailable for this item. Use the order recording above to check it.');
      return;
    }
    if (playingAudio === key) { stopCallPlayback(); return; }
    stopCallPlayback(); setError(null);
    // The selected speech windows can miss quiet prices. Full-review playback must retain every word.
    const timed = key === 'memo-full' && sample.durationSeconds
      ? [{ start_sec: 0, end_sec: sample.durationSeconds }] : result?.speech_ranges ?? [];
    if (!clip && !original && !timed.length) {
      setError('Spoken-part timing is unavailable for this recording. You can play the original recording instead.');
      return;
    }
    const ranges = clip ? timed.filter((range) => range.end_sec > clip.start_sec && range.start_sec < clip.end_sec)
      .map((range) => ({ start_sec: Math.max(range.start_sec, clip.start_sec), end_sec: Math.min(range.end_sec, clip.end_sec) })) : original ? [] : timed;
    const playable = ranges.length ? ranges : clip ? [clip] : [];
    let position = 0;
    try {
      setPlayingAudio(key);
      if (Platform.OS === 'android') {
        startNativePlayback(key, sample.uri, playable);
      } else if (Platform.OS === 'web') {
        const player = new Audio(preparedWebAudioUrl.current ?? sample.uri);
        audioPlayer.current = player;
        player.onloadedmetadata = () => { if (playable.length) player.currentTime = playable[0]!.start_sec; };
        player.ontimeupdate = () => {
          if (audioPlayer.current !== player || !playable.length || position >= playable.length ||
            player.currentTime < playable[position]!.end_sec) return;
          position++;
          if (position < playable.length) player.currentTime = playable[position]!.start_sec;
          else stopCallPlayback();
        };
        player.onended = stopCallPlayback;
        player.onerror = () => { setError('Could not play the voice order'); stopCallPlayback(); };
        await player.play();
      } else {
        await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false, shouldRouteThroughEarpiece: false });
        await prepareMediaPlayback();
        const player = createAudioPlayer({ uri: sample.uri }, { updateInterval: 150 });
        audioPlayer.current = player;
        let started = false;
        let jumping = false;
        player.addListener('playbackStatusUpdate', (status) => {
          if (audioPlayer.current !== player) return;
          if (status.error) { setError(status.error); stopCallPlayback(); return; }
          if (!started && status.isLoaded) {
            started = true;
            void (playable.length ? player.seekTo(playable[0]!.start_sec) : Promise.resolve()).then(async () => {
              await prepareMediaPlayback(); player.play();
            })
              .catch((cause: unknown) => { setError(message(cause)); stopCallPlayback(); });
          }
          if (!started || jumping) return;
          if (status.didJustFinish) { stopCallPlayback(); return; }
          if (!playable.length || status.currentTime < playable[position]!.end_sec) return;
          position++;
          if (position >= playable.length) { stopCallPlayback(); return; }
          jumping = true;
          void player.seekTo(playable[position]!.start_sec)
            .catch((cause: unknown) => { setError(message(cause)); stopCallPlayback(); })
            .finally(() => { jumping = false; });
        });
      }
    } catch (cause) { setError(message(cause)); stopCallPlayback(); }
  }

  async function dismissCallDraft() {
    if (!session || !route.params?.callId) return;
    setBusy(true); setError(null); stopCallPlayback();
    try {
      await callsApi.releaseAudio(session.access_token, route.params.callId);
      setCallAudioUntil(null); navigation.navigate('Calls');
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  const selectedContact = contacts.find((contact) => contact.id === contactId);
  const retailerMatches = useMemo(() => matchingRetailers(contacts, retailerSearch), [contacts, retailerSearch]);
  const updateLine = (key: number, patch: Partial<Line>) => setLines((current) => current.map((line) => line.key === key ? { ...line, ...patch, reviewed: false } : line));
  const selectProduct = (line: Line, product: Product) => {
    setLines((current) => current.map((item) => item.key === line.key ? { ...item, productId: product.id, unitId: '', search: product.name,
      rate: item.rateSource === 'spoken' || item.rateSource === 'edited' ? item.rate : '',
      rateSource: item.rateSource === 'spoken' || item.rateSource === 'edited' ? item.rateSource : null,
      reviewed: false, showAllProducts: false, oneOffApproved: false, aliasDismissed: false } : item));
  };
  async function saveSpokenAlias(line: Line, product: Product) {
    if (!session || !line.spokenName.trim()) return;
    setAliasSavingKey(line.key); setError(null);
    try {
      const result = await commerceApi.addProductAlias(session.access_token, product.id, line.spokenName.trim());
      setProducts((current) => current.map((entry) => entry.id === product.id ? { ...entry, aliases: result.aliases } : entry));
      setNotice(`“${line.spokenName.trim()}” saved as an alias for ${product.name}.`);
    } catch (cause) { setError(message(cause)); }
    finally { setAliasSavingKey(null); }
  }
  function startWebMeter(stream: MediaStream) {
    if (typeof AudioContext === 'undefined') { setMeterAvailable(false); return; }
    try {
      const context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      void context.resume().catch(() => setMeterAvailable(false));
      const interval = setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        let power = 0;
        for (const value of samples) power += value * value;
        const db = 20 * Math.log10(Math.max(0.00001, Math.sqrt(power / samples.length)));
        setMeterHistory((current) => [...current.slice(1), meterLevel(db)]);
      }, 120);
      webMeter.current = { context, interval };
    } catch { setMeterAvailable(false); }
  }
  async function stopWebMeter() {
    const meter = webMeter.current;
    if (!meter) return;
    webMeter.current = null;
    clearInterval(meter.interval);
    await meter.context.close().catch(() => undefined);
  }
  const selectUnit = (line: Line, product: Product, unitId: string) => {
    const unit = product.units.find((entry) => entry.id === unitId);
    if (!unit) return;
    const retailerPrice = selectedContact?.prices.find((entry) => entry.product_unit_id === unitId)?.price_paise;
    const preserveRate = line.rateSource === 'spoken' || line.rateSource === 'edited' || line.unitId === unitId;
    const quantityRatio = !line.unitId ? metricRatio(line.unitName, unit.unit_name) : null;
    const rateRatio = !line.unitId ? metricRatio(unit.unit_name, line.spokenRateUnit) : null;
    const quantity = quantityRatio === null ? Number(line.quantity) : Number(line.quantity) * quantityRatio;
    const editedRateCompatible = line.rateSource === 'edited' && metricRatio(line.unitName, unit.unit_name) === 1;
    const rate = preserveRate && line.rateSource === 'spoken' && rateRatio !== null && line.rate.trim()
      ? Number(line.rate) * rateRatio : Number.NaN;
    const totalPaise = line.spokenTotal === null ? null : Math.round(line.spokenTotal * 100);
    const convertedQuantityMilli = Math.round(quantity * 1000);
    const impliedRatePaise = totalPaise !== null && convertedQuantityMilli > 0
      ? Math.round(totalPaise * 1000 / convertedQuantityMilli) : null;
    const totalRate = impliedRatePaise === null ? Number.NaN : impliedRatePaise / 100;
    const unresolvedBottleCount = bottleUnit(line.unitName) && metricUnit(unit.unit_name) === 'l' &&
      line.spokenRate !== null;
    const validQuantity = !unresolvedBottleCount && Boolean(line.quantity.trim()) &&
      Number.isFinite(quantity) && quantity > 0 && Number(quantity.toFixed(3)) === quantity;
    const selectedRate = line.spokenTotal !== null && line.rateSource === 'spoken' ? totalRate : rate;
    const validRate = Number.isFinite(selectedRate) && selectedRate >= 0 &&
      Number(selectedRate.toFixed(2)) === selectedRate;
    updateLine(line.key, { unitId, quantity: validQuantity ? String(quantity) :
      unresolvedBottleCount ? '' : quantityRatio === null ? line.quantity : '',
      rate: validRate ? String(selectedRate) : line.spokenTotal !== null && line.rateSource === 'spoken' ? '' :
        editedRateCompatible || preserveRate && (rateRatio !== null || !line.spokenRateUnit) ? line.rate
        : line.spokenRate !== null && !line.rate.trim() ? ''
        : line.rateSource === 'spoken' ? '' : decimal(retailerPrice ?? unit.standard_price_paise, 2),
      rateSource: validRate ? 'spoken' : line.spokenTotal !== null && line.rateSource === 'spoken' ? null :
        editedRateCompatible || preserveRate && (rateRatio !== null || !line.spokenRateUnit) ? line.rateSource
        : line.spokenRate !== null && !line.rate.trim() ? null
        : line.rateSource === 'spoken' ? null : retailerPrice === undefined ? 'catalog' : 'retailer',
      issues: validQuantity && quantityRatio !== null && quantityRatio !== 1
        ? [...line.issues, `Converted spoken quantity to ${quantity} ${unit.unit_name}; verify before saving`] : line.issues });
  };

  function queueVoiceChunk(end: number) {
    if (!session || !consent || end <= chunkCursor.current) return;
    const rate = pcmRate.current;
    const start = Math.max(0, chunkCursor.current - rate * 2 * 2);
    chunkCursor.current = end;
    const file = new File(Paths.cache, `voice-part-${randomUUID()}.wav`);
    try { file.write(wavBytes(pcmParts.current, start, end, rate)); }
    catch { chunkFailed.current = true; return; }
    const keyterms = products.flatMap((product) => [product.name, ...product.aliases]).slice(0, 35);
    const task = commerceApi.transcribeVoiceChunk(session.access_token, file.uri, keyterms)
      .then((speech): TimedTranscript => {
        if (speech.quality?.avgLogprob !== null && speech.quality?.avgLogprob !== undefined &&
          speech.quality.avgLogprob < -0.7 || speech.quality?.maxNoSpeechProb !== null &&
          speech.quality?.maxNoSpeechProb !== undefined && speech.quality.maxNoSpeechProb > 0.8)
          throw new Error('Audio part was unclear');
        const part = { startSec: start / (rate * 2), endSec: end / (rate * 2),
          transcript: speech.transcript, words: speech.words };
        completedChunks.current.push(part);
        const ordered = [...completedChunks.current].sort((a, b) => a.startSec - b.startSec);
        setEarlyTranscript(mergeTimedTranscripts(ordered)?.transcript ?? ordered.map((item) => item.transcript).join(' '));
        return part;
      }).catch(() => { setPreviewWarning(true); return null; })
      .finally(() => { try { if (file.exists) file.delete(); } catch { /* OS cleanup. */ } });
    chunkTasks.current.push(task);
  }

  async function stopRecording() {
    if (!recordingRef.current) return;
    setFinishingRecording(true);
    if (!pausedRef.current) recordedMs.current += Date.now() - segmentStartedAt.current;
    recordingRef.current = false;
    pausedRef.current = false;
    const durationSeconds = Math.ceil(recordedMs.current / 1000);
    setRecording(false);
    setPaused(false);
    setRecordedSeconds(durationSeconds);
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    try {
      let finishedSample: Sample;
      if (Platform.OS === 'web' && webRecorder.current) {
        const mediaRecorder = webRecorder.current;
        const mimeType = mediaRecorder.mimeType.split(';')[0] || 'audio/webm';
        const blob = await new Promise<Blob>((resolve, reject) => {
          mediaRecorder.addEventListener('stop', () => resolve(new Blob(webChunks.current, { type: mimeType })), { once: true });
          mediaRecorder.addEventListener('error', () => reject(new Error('Microphone recording failed')), { once: true });
          mediaRecorder.stop();
        });
        if (!blob.size) throw new Error('Recording was empty; try again closer to the microphone');
        const uri = URL.createObjectURL(blob);
        webSampleUrl.current = uri;
        const name = mimeType === 'audio/mp4' ? 'voice-order.m4a' :
          mimeType === 'audio/ogg' ? 'voice-order.ogg' : 'voice-order.webm';
        finishedSample = { uri, name, mimeType, file: new globalThis.File([blob], name, { type: mimeType }), durationSeconds };
      } else {
        let uri: string | null;
        if (recordingMode.current === 'stream') {
          audioStream.stop();
          const rate = pcmRate.current, bytes = pcmBytes.current;
          if (bytes < rate) throw new Error('Recording was too short; try speaking again');
          if (durationSeconds <= 30 && bytes > chunkCursor.current) queueVoiceChunk(bytes);
          const output = new File(Paths.document, `voice-order-${session!.user.id}-${randomUUID()}.wav`);
          output.write(wavBytes(pcmParts.current, 0, bytes, rate));
          setRecoverableRecordings((current) => [output, ...current]);
          uri = output.uri;
        } else {
          await recorder.stop();
          if (recorder.uri) {
            const output = new File(Paths.document, `voice-order-${session!.user.id}-${randomUUID()}.m4a`);
            await new File(recorder.uri).copy(output);
            setRecoverableRecordings((current) => [output, ...current]);
            uri = output.uri;
          } else uri = null;
        }
        if (!uri) throw new Error('Recording did not produce an audio file');
        temporaryNativeAudio.current = uri;
        const mimeType = recordingMode.current === 'stream' ? 'audio/wav' : Platform.OS === 'web' ? 'audio/webm' : 'audio/mp4';
        const name = recordingMode.current === 'stream' ? 'voice-order.wav' : `voice-order.${Platform.OS === 'web' ? 'webm' : 'm4a'}`;
        const file = Platform.OS === 'web' ? new globalThis.File([await (await fetch(uri)).blob()], name, { type: mimeType }) : undefined;
        finishedSample = { uri, name, mimeType, file, durationSeconds,
          playbackRanges: meterSpeechRanges(meterSamples.current, durationSeconds) };
        void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      }
      setSample(finishedSample);
      setResult(null); setQuote(null);
      if (durationSeconds <= 30 && recordingMode.current === 'stream' && chunkTasks.current.length) {
        const chunks = await Promise.all(chunkTasks.current);
        prefetchedSpeech.current = !chunkFailed.current && chunks.every(Boolean)
          ? mergeTimedTranscripts(chunks as TimedTranscript[]) : null;
      }
      if (consent) void processSample(finishedSample,
        durationSeconds <= 30 ? prefetchedSpeech.current ?? undefined : undefined);
      else setNotice('Recording ready. Confirm consent, then process it.');
    } catch (cause) { setError(message(cause)); }
    finally {
      await stopWebMeter();
      webRecorder.current?.stream.getTracks().forEach((track) => track.stop());
      webRecorder.current = null; setRecording(false); setFinishingRecording(false);
    }
  }
  function armRecordingTimer() {
    segmentStartedAt.current = Date.now();
    const remaining = 120000 - recordedMs.current;
    timer.current = setTimeout(() => void stopRecording(), Math.max(0, remaining));
  }
  function pauseRecording() {
    if (!recordingRef.current || pausedRef.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    try {
      if (Platform.OS === 'web' && webRecorder.current) webRecorder.current.pause();
      else if (recordingMode.current === 'stream') audioStream.stop();
      else recorder.pause();
      recordedMs.current += Date.now() - segmentStartedAt.current;
      pausedRef.current = true;
      setRecordedSeconds(Math.floor(recordedMs.current / 1000));
      setPaused(true);
      setNotice('Recording paused. Continue when ready.');
    } catch (cause) { setError(message(cause)); }
  }
  async function continueRecording() {
    if (!recordingRef.current || !pausedRef.current) return;
    try {
      if (Platform.OS === 'web' && webRecorder.current) webRecorder.current.resume();
      else if (recordingMode.current === 'stream') {
        pausedRef.current = false;
        try { await audioStream.start(); }
        catch (cause) { pausedRef.current = true; throw cause; }
      }
      else recorder.record();
      pausedRef.current = false;
      setPaused(false);
      setNotice(null);
      armRecordingTimer();
    } catch (cause) { setError(message(cause)); }
  }
  async function startRecording() {
    processingGeneration.current++;
    setFullCheckPending(false); setFullCheckResult(null); setFullCheckConflict(false); setFullCheckFailed(false);
    setError(null); setNotice(null);
    setMeterHistory(Array(18).fill(0)); setMeterAvailable(true);
    recordedMs.current = 0; setRecordedSeconds(0); setPaused(false);
    meterSamples.current = []; latestMeterDb.current = undefined;
    pcmParts.current = []; pcmBytes.current = 0; pcmRate.current = 16000;
    nextChunkAt.current = 16000 * 2 * 5.8; chunkCursor.current = 0;
    chunkPeakDb.current = -80; lastSpeechAt.current = 0;
    chunkTasks.current = []; completedChunks.current = []; chunkFailed.current = false;
    prefetchedSpeech.current = null; setEarlyTranscript(''); setPreviewWarning(false);
    pausedRef.current = false;
    try {
      if (Platform.OS === 'web' && typeof MediaRecorder !== 'undefined') {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: {
          autoGainControl: true, noiseSuppression: true, echoCancellation: true, channelCount: 1
        } });
        try {
          const preferredType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
            .find((type) => MediaRecorder.isTypeSupported(type));
          const mediaRecorder = new MediaRecorder(stream, {
            ...(preferredType ? { mimeType: preferredType } : {}), audioBitsPerSecond: 128000
          });
          webChunks.current = [];
          mediaRecorder.addEventListener('dataavailable', (event) => { if (event.data.size) webChunks.current.push(event.data); });
          webRecorder.current = mediaRecorder;
          mediaRecorder.start();
          startWebMeter(stream);
        } catch (cause) { stream.getTracks().forEach((track) => track.stop()); throw cause; }
        recordingMode.current = 'web'; recordingRef.current = true;
        stopCallPlayback(); releaseTemporaryRecording(false);
        setRecording(true); setSample(null); setResult(null); setQuote(null);
        armRecordingTimer();
        return;
      }
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) throw new Error('Microphone permission is required');
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      stopCallPlayback(); releaseTemporaryRecording(false);
      if (Platform.OS === 'android') {
        recordingMode.current = 'stream';
        recordingRef.current = true;
        try { await audioStream.start(); }
        catch { audioStream.stop(); recordingRef.current = false; recordingMode.current = 'recorder'; }
      }
      if (recordingMode.current !== 'stream') {
        recordingMode.current = 'recorder';
        await recorder.prepareToRecordAsync();
        recorder.record();
      }
      recordingRef.current = true;
      setRecording(true); setSample(null); setResult(null); setQuote(null);
      armRecordingTimer();
    } catch (cause) { setError(message(cause)); }
  }
  async function pickAudio() {
    setError(null); setNotice(null);
    try {
      const chosen = await DocumentPicker.getDocumentAsync({ type: ['audio/*', 'application/ogg'], multiple: false, copyToCacheDirectory: true, base64: false });
      if (chosen.canceled) return;
      const asset = chosen.assets[0];
      if (!asset) return;
      processingGeneration.current++;
      setFullCheckPending(false); setFullCheckResult(null); setFullCheckConflict(false); setFullCheckFailed(false);
      if (asset.size && asset.size > 10 * 1024 * 1024) throw new Error('Audio must be under 10 MB');
      if (temporaryNativeAudio.current === asset.uri) temporaryNativeAudio.current = null;
      stopCallPlayback(); releaseTemporaryRecording(false);
      prefetchedSpeech.current = null;
      if (Platform.OS !== 'web') temporaryNativeAudio.current = asset.uri;
      setSample({ uri: asset.uri, name: asset.name, mimeType: audioMime(asset.name, asset.mimeType), file: asset.file });
      setResult(null); setQuote(null);
    } catch (cause) { setError(message(cause)); }
  }
  function restoreRecording(file: File) {
    if (busy || recording || finishingRecording) return;
    stopCallPlayback(); releaseTemporaryRecording(false);
    processingGeneration.current++; prefetchedSpeech.current = null;
    setFullCheckPending(false); setFullCheckResult(null); setFullCheckConflict(false); setFullCheckFailed(false);
    temporaryNativeAudio.current = file.uri;
    const wav = file.extension.toLowerCase() === '.wav';
    setSample({ uri: file.uri, name: file.name, mimeType: wav ? 'audio/wav' : 'audio/mp4',
      durationSeconds: wav ? Math.ceil(Math.max(0, file.size - 44) / 32000) : undefined });
    setResult(null); setLines([]); setQuote(null); setError(null);
    setNotice('Unfinished recording restored. Listen to it, then transcribe again when ready.');
  }
  async function shareRecording() {
    if (!sample || Platform.OS === 'web') return;
    try {
      if (!await Sharing.isAvailableAsync()) throw new Error('Sharing is unavailable on this device');
      await Sharing.shareAsync(sample.uri, { mimeType: sample.mimeType, dialogTitle: 'Share voice order recording' });
    } catch (cause) { setError(message(cause)); }
  }
  function applyVoiceResult(parsed: VoiceResult) {
    pendingCreateId.current = null; pendingCreateInputKey.current = null; savedInputKey.current = null;
    setResult(parsed); setSavedOrderId(null); setQuote(null); setQuoteKey('');
    setContactId(parsed.matched.retailer_contact_id ?? '');
    setRetailerSearch(''); setRetailerReviewed(false); setPlace('');
    setInstructions(parsed.extraction.instructions ?? '');
    setLines(parsed.matched.lines.map((item, index) => ({
      key: nextKey.current++, search: item.product_name, productId: item.product_id ?? '', unitId: item.product_unit_id ?? '',
      quantity: item.quantity_milli === null ? '' : decimal(item.quantity_milli, 3),
      rate: item.rate_paise === null ? '' : decimal(item.rate_paise, 2), rateSource: item.rate_source,
      discount: decimal(item.discount_bps, 2),
      instructions: item.instructions ?? '', evidence: item.evidence, confidence: item.confidence, issues: item.issues,
      reviewed: false, showAllProducts: false, oneOffApproved: false,
      unitName: displayUnit(item.unit_name ?? item.rate_unit ?? ''), spokenRateUnit: item.rate_unit ?? '',
      spokenQuantity: item.quantity, spokenUnit: item.unit_name ?? '', spokenRate: item.rate,
      spokenTotal: item.price_basis === 'line_total' ? item.spoken_total ?? null : null,bottleSizeLitres: '',
      gstRate: account?.business?.gstin ? '' : '0', hsnCode: '',
      suggestions: item.suggestions ?? [], spokenName: item.product_name, aliasDismissed: false,
      audioClip: parsed.audio_clips?.[index] ?? null
    })));
    const contact = contacts.find((item) => item.id === parsed.matched.retailer_contact_id);
    setPlace(contact?.state ?? account?.business?.state ?? '');
    if (parsed.backup_warning) setNotice(parsed.backup_warning);
    else if (!parsed.matched.lines.length) setNotice('No line items were recognized. Add them manually after reviewing the transcript.');
    else if (parsed.matched.lines.some((item) => item.rate_paise === null))
      setNotice(parsed.matched.lines.some((item) => item.rate_paise === null && item.rate !== null &&
        (bottleUnit(item.unit_name ?? '') || bottleUnit(item.rate_unit ?? '')))
        ? 'The bottle prices were heard. Enter each bottle size to calculate its bill amount.'
        : 'One or more prices are missing or use a different unit. Enter a compatible rate before saving the bill.');
    else if (parsed.speech.provider.startsWith('sarvam:') && parsed.alternative_speech)
      setNotice('The order rows use the backup transcription. Review names, quantities and prices against the audio before saving.');
  }
  useEffect(() => {
    const callId = route.params?.callId;
    if (!session || !callId || loading || loadedCallId.current === callId) return;
    loadedCallId.current = callId;
    void callsApi.get(session.access_token, callId).then(({ call }) => {
      if (call.recording_status !== 'ready' || !call.extracted_order)
        throw new Error('The call draft is not ready yet. Use a voice memo if recording failed.');
      applyVoiceResult(call.extracted_order as VoiceResult);
      setCallAudioUntil(call.audio_retained_until);
      setSavedOrderId(call.review_order_id);
      setNotice((call.extracted_order as VoiceResult).backup_warning ??
        'Call draft loaded. Check the transcript, retailer, items, quantities and prices before saving.');
    }).catch((cause) => { loadedCallId.current = null; setError(message(cause)); });
  // The review screen loads a given call draft once after its catalog data is ready.
  }, [session, loading, route.params?.callId]);
  function useOtherTranscription() {
    if (!result?.alternative_speech || !result.alternative_extraction || !result.alternative_matched) return;
    const warning = 'Selected from the other transcription; verify name, quantity, unit and price against the audio';
    const otherMatched = { ...result.alternative_matched, lines: result.alternative_matched.lines.map((item) => ({
      ...item, issues: item.issues.includes(warning) ? item.issues : [...item.issues, warning]
    })) };
    applyVoiceResult({ ...result, speech: result.alternative_speech, extraction: result.alternative_extraction,
      matched: otherMatched, audio_clips: result.alternative_audio_clips ?? [],
      alternative_audio_clips: result.audio_clips ?? [], alternative_speech: result.speech,
      alternative_extraction: result.extraction, alternative_matched: result.matched });
    setNotice('The order fields now use the other transcription. Review every item before saving.');
  }
  async function processSample(providedSample?: Sample,
    prefetched?: { transcript: string; words: { word: string; start: number; end: number }[] }) {
    const selectedSample = providedSample ?? sample;
    if (!session || !selectedSample || !consent) { setError('Select audio and confirm consent from every recorded speaker'); return; }
    if (processingRef.current) return;
    const generation = ++processingGeneration.current;
    processingRef.current = true;
    setBusy(true); setError(null); setNotice(null); setQuote(null);
    setFullCheckPending(Boolean(prefetched)); setFullCheckResult(null); setFullCheckConflict(false); setFullCheckFailed(false);
    try {
      const uploaded = Platform.OS === 'web' && selectedSample.file ? await prepareVoiceAudio(selectedSample.file) : selectedSample.file;
      const preparedSample = uploaded && uploaded !== selectedSample.file
        ? { ...selectedSample, file: uploaded, name: uploaded.name, mimeType: uploaded.type } : selectedSample;
      if (Platform.OS === 'web') {
        if (preparedWebAudioUrl.current) URL.revokeObjectURL(preparedWebAudioUrl.current);
        preparedWebAudioUrl.current = uploaded && uploaded !== selectedSample.file ? URL.createObjectURL(uploaded) : null;
      }
      let parsed: VoiceResult;
      try { parsed = await commerceApi.processVoice(session.access_token, preparedSample, prefetched); }
      catch (quickError) {
        if (!prefetched) throw quickError;
        const checked = await commerceApi.processVoice(session.access_token, preparedSample);
        if (generation === processingGeneration.current) {
          applyVoiceResult(checked);
          setFullCheckPending(false);
        }
        return;
      }
      if (generation !== processingGeneration.current) return;
      // Chunk timestamps may omit quiet words. Keep the complete recording playable during quick review.
      const completeRange = selectedSample.durationSeconds
        ? [{ start_sec: 0, end_sec: selectedSample.durationSeconds }] : parsed.speech_ranges;
      applyVoiceResult({ ...parsed, speech_ranges: completeRange, audio_clips: [] });
      // Start the complete pass after the quick draft, so two uploads do not compete for mobile bandwidth.
      if (prefetched) void commerceApi.processVoice(session.access_token, preparedSample)
        .then((value) => ({ value, error: null as unknown }),
          (error: unknown) => ({ value: null, error })).then((checked) => {
        if (generation !== processingGeneration.current) return;
        setFullCheckPending(false);
        if (!checked.value) {
          setFullCheckFailed(true);
          setNotice('The full recording check could not finish. Listen to the original and verify every field before confirming.');
          return;
        }
        const full = checked.value;
        setFullCheckResult(full);
        const fields = (value: VoiceResult) => JSON.stringify({
          retailer: value.matched.retailer_contact_id,
          lines: value.matched.lines.map((line) => ({
            name: line.product_name.normalize('NFKC').toLocaleLowerCase().trim(),
            quantity: line.quantity_milli, unit: line.unit_name, rate: line.rate_paise,
            rateUnit: line.rate_unit, priceBasis: line.price_basis, total: line.spoken_total,
            discount: line.discount_bps
          }))
        });
        const differs = fields(parsed) !== fields(full);
        setFullCheckConflict(differs);
        if (differs) setNotice('The full recording found different item details. Compare both versions before confirming.');
        else {
          setLines((current) => current.map((line, index) => ({
            ...line, audioClip: full.audio_clips?.[index]?.approximate ? null : full.audio_clips?.[index] ?? null
          })));
          setNotice('The full recording check agrees on the bill fields. Listen and review each item before confirming.');
        }
      });
    } catch (cause) {
      if (generation === processingGeneration.current) {
        setError(message(cause)); setFullCheckPending(false);
        if (result) setFullCheckFailed(true);
      }
    }
    finally { processingRef.current = false; setBusy(false); }
  }

  const orderInput = useCallback((): OrderInput => {
    if (!contactId) throw new Error('Choose a retailer');
    if (!place.trim()) throw new Error('Enter the place of supply state');
    if (!lines.length) throw new Error('Add at least one item');
    return { retailer_contact_id: contactId, place_of_supply_state: place.trim(), instructions: instructions.trim() || null,
      lines: lines.map((line, index) => {
        const quantity_milli = parseDecimal(line.quantity, 3, `item ${index + 1} quantity`);
        if (quantity_milli <= 0) throw new Error(`Item ${index + 1}: quantity must be greater than zero`);
        const rate_paise = parseDecimal(line.rate, 2, `item ${index + 1} rate`);
        const discount_bps = parseDecimal(line.discount, 2, `item ${index + 1} discount`);
        if (discount_bps > 10000) throw new Error(`Item ${index + 1}: discount must be 0–100%`);
        const lineInstructions = line.instructions.trim() || null;
        const lineTotal = line.spokenTotal !== null && line.rateSource === 'spoken'
          ? { line_total_paise: parseDecimal(String(line.spokenTotal), 2, `item ${index + 1} total`) } : {};
        if (line.oneOffApproved) {
          if (!line.search.trim()) throw new Error(`Item ${index + 1}: enter the one-off product name`);
          if (!line.unitName.trim()) throw new Error(`Item ${index + 1}: enter a selling unit for the one-off product`);
          const gst_rate_bps = parseDecimal(line.gstRate, 2, `item ${index + 1} GST rate`);
          if (gst_rate_bps > 10000) throw new Error(`Item ${index + 1}: GST rate must be 0–100%`);
          const hsn_code = line.hsnCode.trim() || null;
          if (hsn_code && !/^[0-9]{4,8}$/.test(hsn_code)) throw new Error(`Item ${index + 1}: HSN must be 4–8 digits`);
          return { source: 'one_off' as const, product_name: line.search.trim(), unit_name: line.unitName.trim(),
            hsn_code, gst_rate_bps, quantity_milli, rate_paise, discount_bps,
            ...lineTotal,instructions: lineInstructions };
        }
        if (!line.productId) throw new Error(`Item ${index + 1}: select a product from the catalog choices. If it is missing, add it in Products.`);
        if (!line.unitId) throw new Error(`Item ${index + 1}: select a selling unit for the chosen product.`);
        return { product_unit_id: line.unitId, quantity_milli, rate_paise, discount_bps,
          ...lineTotal,instructions: lineInstructions };
      }) };
  }, [contactId, place, instructions, lines]);
  const inputKey = useMemo(() => { try { return JSON.stringify(orderInput()); } catch { return ''; } }, [orderInput]);
  const currentQuote = quote && quoteKey === inputKey && inputKey ? quote : null;
  const confirmReady = Boolean(inputKey) && retailerReviewed && lines.every((line) => line.reviewed) &&
    !fullCheckPending && !fullCheckConflict && !fullCheckFailed;
  useEffect(() => {
    if (!session || !result || !inputKey) { setQuote(null); setQuoteError(null); return; }
    const input = JSON.parse(inputKey) as OrderInput;
    let active = true;
    const timeout = setTimeout(() => {
      void commerceApi.quoteOrder(session.access_token, input).then((response) => {
        if (active) { setQuote(response.quote); setQuoteKey(JSON.stringify(input)); setQuoteError(null); }
      }).catch((cause: unknown) => { if (active) { setQuote(null); setQuoteError(message(cause)); } });
    }, 500);
    return () => { active = false; clearTimeout(timeout); };
  }, [session, result, inputKey, quoteRetry]);

  async function save(confirm: boolean) {
    if (!session || !result || savingRef.current) return;
    if (confirm && (fullCheckPending || fullCheckConflict || fullCheckFailed)) {
      setError('Compare the complete recording with the quick draft before saving the bill'); return;
    }
    if (!currentQuote) {
      try { orderInput(); setError(quoteError ?? 'Wait for the bill preview to finish calculating'); }
      catch (cause) { setError(message(cause)); }
      return;
    }
    if (confirm && !confirmReady) { setError('Check the retailer and every item before confirming'); return; }
    if (confirm && account?.business?.gstin) {
      const missingHsn = lines.findIndex((line) => line.oneOffApproved && !line.hsnCode.trim());
      if (missingHsn >= 0) { setError(`Item ${missingHsn + 1}: enter the HSN code before confirming this GST order`); return; }
    }
    savingRef.current = true;
    setBusy(true); setError(null); setNotice(null);
    try {
      const data = orderInput();
      const payload = { ...data, expected_total_paise: currentQuote.total_paise };
      let order = savedOrderId;
      if (!order) {
        if (!pendingCreateId.current) {
          pendingCreateId.current = randomUUID();
          pendingCreateInputKey.current = inputKey;
        }
        ({ order } = await commerceApi.saveOrder(session.access_token,
          { ...payload, client_order_id: pendingCreateId.current }));
        if (pendingCreateInputKey.current !== inputKey)
          await commerceApi.saveOrder(session.access_token, payload, order);
      } else if (savedInputKey.current !== inputKey) {
        await commerceApi.saveOrder(session.access_token, payload, order);
      }
      savedInputKey.current = inputKey;
      setSavedOrderId(order);
      let callLinkWarning = '';
      if (route.params?.callId && callAudioUntil && new Date(callAudioUntil).getTime() > Date.now()) {
        try { await callsApi.linkOrder(session.access_token, route.params.callId, order); }
        catch { callLinkWarning = ' The call audio could not be linked and will be removed at its retention deadline.'; }
      }
      if (confirm) {
        try { await commerceApi.confirm(session.access_token, order); }
        catch (cause) { setNotice(`Draft ${order} was saved, but confirmation failed: ${message(cause)}`); return; }
      }
      if (confirm && callLinkWarning && route.params?.callId)
        await callsApi.releaseAudio(session.access_token, route.params.callId).then(() => { callLinkWarning = ''; }).catch(() => undefined);
      stopCallPlayback(); setCallAudioUntil(null);
      if (confirm) {
        releaseTemporaryRecording();
        setResult(null); setLines([]); setSample(null); setSavedOrderId(null);
      }
      navigation.navigate('Orders', { orderId: order,
        notice: (confirm ? 'Order confirmed. Its confirmation PDF is ready. A tax invoice is issued separately when GST details are complete.'
          : 'Draft saved. Open it below to edit or confirm.') + callLinkWarning });
    } catch (cause) { setError(message(cause)); }
    finally { savingRef.current = false; setBusy(false); }
  }

  return <Screen>
    <View style={styles.pageHead}><Text style={styles.eyebrow}>VOICE WORKFLOW</Text>
      <Text style={styles.title}>Voice to order</Text>
      <Text style={styles.hint}>Capture a conversation, check the details, then create a bill.</Text></View>
    <View style={styles.steps}><View style={styles.stepDone}><Text style={styles.stepDoneText}>✓  Capture</Text></View>
      <View style={styles.stepLine} /><View style={styles.stepCurrent}><Text style={styles.stepCurrentText}>2  Review</Text></View>
      <View style={styles.stepLine} /><Text style={styles.stepFuture}>3  Confirm</Text></View>
    <AppCard style={styles.card}>
      <SectionTitle>Audio recording</SectionTitle>
      <Text style={styles.hint}>Speak normally in Hindi, English or Hinglish.</Text>
      <View style={styles.recordPanel}><View style={styles.recordIcon}><AppIcon name="mic" size={26} color={colors.primary} /></View>
        <View style={styles.recordCopy}><Text style={styles.name}>{recording ? paused ? 'Recording paused' : 'Listening to your order' : 'Ready to record'}</Text>
          <Text style={styles.hint}>Up to 2 minutes · pause and continue as needed</Text></View></View>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }} onPress={() => setConsent((value) => !value)} style={styles.consent}>
        <Text style={styles.body}>{consent ? '☑' : '☐'} I have consent from everyone recorded to process this audio for an order. Whisper checks it first. If a word, quantity or price is unclear, the app may check it with Sarvam. Temporary audio stays on this device for review until you confirm or discard it.</Text>
      </Pressable>
      <Row>
        {!recording ? <AppButton title="Record voice" icon="mic" onPress={() => void startRecording()} disabled={busy || finishingRecording || !consent} /> : <>
          <AppButton title={paused ? 'Continue recording' : 'Pause recording'} icon={paused ? 'mic' : 'clock'}
            onPress={() => paused ? continueRecording() : pauseRecording()} disabled={busy} />
          <AppButton title="Finish recording" variant="secondary" onPress={() => void stopRecording()} disabled={busy || finishingRecording} />
        </>}
        <AppButton title="Upload audio" icon="plus" variant="secondary" onPress={() => void pickAudio()} disabled={busy || recording || finishingRecording} />
      </Row>
      {recording ? <Text style={styles.warning}>{paused ? 'Paused' : 'Recording'} · {Math.floor(recordedSeconds / 60)}:{String(recordedSeconds % 60).padStart(2, '0')} / 2:00</Text> : null}
      {earlyTranscript && (recording || finishingRecording || busy) ? <View style={styles.meterCard}>
        <Text style={styles.hint}>Whisper is hearing parts while you speak. This is an early transcript; the order appears after the full conversation is checked.</Text>
        <Text style={styles.body}>{earlyTranscript}</Text>
      </View> : null}
      {previewWarning && recording ? <Text style={styles.warning}>
        Live text is temporarily unavailable. The complete recording is still being saved for the order.
      </Text> : null}
      {recording && !paused ? <View style={styles.meterCard} accessibilityRole="progressbar"
        accessibilityLabel="Live microphone level" accessibilityValue={{ min: 0, max: 100,
          now: Math.round((meterHistory[meterHistory.length - 1] ?? 0) * 100) }}>
        <Text style={styles.hint}>Microphone level · speak normally and watch the bars move</Text>
        {meterAvailable ? <View style={styles.meterBars}>{meterHistory.map((level, index) =>
          <View key={index} style={[styles.meterBar, { height: 5 + Math.round(level * 35),
            backgroundColor: level > 0.88 ? colors.error : colors.primary }]} />)}</View> :
          <Text style={styles.hint}>Live level is unavailable on this browser; recording continues.</Text>}
      </View> : null}
      {sample ? <Text style={styles.body}>Selected: {sample.name}{sample.durationSeconds ? ` · ${sample.durationSeconds} seconds` : ''}</Text> : null}
      {!sample && !recording && Platform.OS !== 'web' && recoverableRecordings[0] ? <>
        <Text style={styles.hint}>An unfinished recording is saved privately on this phone.</Text>
        <AppButton title="Restore last recording" variant="secondary"
          onPress={() => restoreRecording(recoverableRecordings[0]!)} disabled={busy || finishingRecording} />
      </> : null}
      {sample && Platform.OS !== 'web' ? <AppButton title="Share original recording" variant="secondary"
        onPress={() => void shareRecording()} disabled={busy || recording || finishingRecording} /> : null}
      {sample ? <AppButton title="Discard selected audio" variant="secondary" onPress={() => {
        processingGeneration.current++; setFullCheckPending(false); setFullCheckResult(null);
        setFullCheckConflict(false); setFullCheckFailed(false);
        stopCallPlayback(); releaseTemporaryRecording(); setSample(null); setResult(null); setLines([]);
      }} /> : null}
      <AppButton title={busy ? 'Processing…' : finishingRecording ? 'Preparing recording…' : 'Transcribe and extract'}
        icon="spark" onPress={() => void processSample()} disabled={!sample || !consent || busy || recording || finishingRecording} />
      {consent ? <Text style={styles.hint}>With consent checked, Finish recording starts transcription automatically.</Text> : null}
      <Text style={styles.hint}>Short parts show a quick draft. The complete recording checks names, quantities and prices before confirmation.</Text>
      {busy ? <ActivityIndicator color={colors.primary} /> : null}
    </AppCard>
    {result ? <>
      {route.params?.callId ? <AppCard style={styles.card}>
        <SectionTitle>Call audio review</SectionTitle>
        {callAudioUntil && new Date(callAudioUntil).getTime() > Date.now() ? <>
          <Text style={styles.hint}>Available until {new Date(callAudioUntil).toLocaleString('en-IN')}. Saved privately and removed after order confirmation, dismissal, or expiry.</Text>
          <Row><AppButton title={playingAudio === 'full' ? 'Stop playback' : 'Play full call'} variant="secondary"
            onPress={() => void playCallAudio('full')} />
            <AppButton title="Dismiss draft and delete audio" variant="secondary" disabled={busy}
              onPress={() => void dismissCallDraft()} /></Row>
        </> : <Text style={styles.hint}>Call audio is no longer available. The transcript remains for review.</Text>}
      </AppCard> : null}
      <AppCard style={styles.card}>
        <SectionTitle>What we heard</SectionTitle>
        {fullCheckPending ? <Text style={styles.hint}>Checking the complete recording for missed or changed items…</Text> : null}
        {fullCheckFailed ? <>
          <Text style={styles.warning}>The complete recording check did not finish. This quick draft may omit items or prices and cannot be confirmed yet.</Text>
          <AppButton title="Retry complete recording check" variant="secondary"
            onPress={() => void processSample()} disabled={busy || finishingRecording} />
        </> : null}
        {fullCheckResult && fullCheckResult.speech.transcript !== result.speech.transcript ? <>
          <Text style={styles.name}>Complete recording transcription</Text>
          <Text selectable style={styles.body}>{fullCheckResult.speech.transcript}</Text>
        </> : null}
        {fullCheckConflict && fullCheckResult ? <>
          <Text style={styles.warning}>The quick and complete versions disagree on an item name, quantity or price. Choose one after listening to the original recording.</Text>
          <Row><AppButton title="Use complete recording result" onPress={() => {
            applyVoiceResult(fullCheckResult); setFullCheckConflict(false); setFullCheckResult(null);
            setNotice('Complete recording selected. Check every item and price against the audio.');
          }} />
            <AppButton title="Keep quick draft" variant="secondary" onPress={() => {
              setFullCheckConflict(false); setFullCheckResult(null);
              setLines((current) => current.map((line) => ({ ...line, reviewed: false })));
              setRetailerReviewed(false);
              setNotice('Quick draft kept. Review every item against the original recording.');
            }} /></Row>
        </> : null}
        <Text style={styles.hint}>Read this against what was actually said.</Text>
        {sample && !route.params?.callId ? <AppButton title={playingAudio === 'memo-full' ? 'Stop playback' : 'Listen to all spoken words'}
          icon="volume" variant="secondary" onPress={() => void playMemoAudio('memo-full')} /> : null}
        {sample?.durationSeconds ? <Text style={styles.hint}>This playback keeps the entire recording so quiet words and prices are not cut off.</Text> : null}
        {sample && !route.params?.callId ? <AppButton title={playingAudio === 'memo-original' ? 'Stop playback' : 'Play original recording'}
          variant="secondary" onPress={() => void playMemoAudio('memo-original', null, true)} /> : null}
        <View style={styles.transcriptBox}><Text selectable style={styles.body}>{result.speech.transcript}</Text></View>
        <Text style={styles.hint}>Detected language: {result.speech.language_code ?? 'unknown'}. Compare every extracted value with this transcript.</Text>
        {result.alternative_speech && result.alternative_speech.transcript !== result.speech.transcript ? <>
          <Text style={styles.name}>Other transcription</Text>
          <Text selectable style={styles.body}>{result.alternative_speech.transcript}</Text>
          <Text style={styles.warning}>If the two versions disagree on a name, quantity or price, correct the item fields before confirming.</Text>
          {result.alternative_extraction && result.alternative_matched ? <>
            <AppButton title="Use this transcription for the order" variant="secondary"
              onPress={useOtherTranscription} />
            <Text style={styles.hint}>This replaces the current extracted item fields. Review all items again before saving.</Text>
          </> : null}
        </> : null}
      </AppCard>
      <AppCard style={styles.card}>
        <SectionTitle>Review this order</SectionTitle>
        <Text style={styles.hint}>Select the retailer and check every item before confirming.</Text>
        {result.matched.retailer_issues.map((issue) => <Text key={issue} style={styles.warning}>{issue}</Text>)}
        {result.extraction.retailer_name ? <Text style={styles.body}>Spoken retailer: {result.extraction.retailer_name}</Text> : null}
        <AppField label="Find retailer" value={retailerSearch} onChangeText={(value) => {
          setRetailerSearch(value); setContactId(''); setRetailerReviewed(false); setError(null);
        }} hint="Search saved and connected retailers by name, phone or email. Leave empty to see all." />
        <Row><AppButton title="Clear search" variant="secondary" onPress={() => setRetailerSearch('')} />
          <AppButton title="Manage retailers" variant="secondary" onPress={() => navigation.navigate('Contacts')} /></Row>
        {loading ? <ActivityIndicator color={colors.primary} /> : <Text style={styles.hint}>
          {retailerMatches.length ? `${retailerMatches.length} retailer${retailerMatches.length === 1 ? '' : 's'} found` :
            contacts.length ? 'No retailer matches. Clear the search or add the retailer in Retailers.' : 'No retailers yet. Connect or add one in Retailers.'}
        </Text>}
        {selectedContact ? <Text style={styles.name}>Selected retailer: {selectedContact.name}</Text> :
          <Text style={styles.hint}>Select a retailer below to use it for this order.</Text>}
        <Row>{retailerMatches.map((contact) => <Choice key={contact.id} title={contact.name}
          subtitle={[contact.retailer_business_id ? 'Connected retailer' : 'Saved retailer', contact.phone, contact.email]
            .filter(Boolean).join(' · ')}
          selected={contactId === contact.id} onPress={() => {
          setContactId(contact.id); setRetailerSearch(contact.name); setRetailerReviewed(false); setPlace(contact.state ?? account?.business?.state ?? '');
          setLines((current) => current.map((line) => {
            const unit = products.flatMap((product) => product.units).find((entry) => entry.id === line.unitId);
            const retailerPrice = contact.prices.find((entry) => entry.product_unit_id === line.unitId)?.price_paise;
            return { ...line, reviewed: false, ...((line.rateSource === 'retailer' || line.rateSource === 'catalog') && unit ? {
              rate: decimal(retailerPrice ?? unit.standard_price_paise, 2), rateSource: retailerPrice === undefined ? 'catalog' as const : 'retailer' as const
            } : {}) };
          }));
        }} />)}</Row>
        <AppField label="Place of supply state" value={place} onChangeText={(value) => { setPlace(value); setRetailerReviewed(false); }} />
        <AppField label="Order instructions" value={instructions} onChangeText={setInstructions} multiline />
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: retailerReviewed }} onPress={() => setRetailerReviewed((value) => !value)}>
          <Text style={styles.review}>{retailerReviewed ? '☑' : '☐'} I checked the retailer and place of supply</Text>
        </Pressable>
      </AppCard>
      {lines.map((line, index) => {
        const product = products.find((item) => item.id === line.productId);
        const aliasOffer = product && line.spokenName.trim() && !line.aliasDismissed &&
          aliasKey(line.spokenName) !== aliasKey(product.name) &&
          !product.aliases.some((alias) => aliasKey(alias) === aliasKey(line.spokenName));
        const aliasSaved = product && line.spokenName.trim() && aliasKey(line.spokenName) !== aliasKey(product.name) &&
          product.aliases.some((alias) => aliasKey(alias) === aliasKey(line.spokenName));
        const selectedUnit = product?.units.find((unit) => unit.id === line.unitId && unit.active);
        const otherHearing = result.alternative_extraction?.items.length === lines.length
          ? result.alternative_extraction.items[index] : null;
        const safeOtherName = otherHearing?.product_name && otherHearing.product_name.trim() !== line.search.trim() &&
          otherHearing.quantity === Number(line.quantity) && otherHearing.rate === Number(line.rate);
        const safeOtherQuantity=otherHearing?.quantity !== null && otherHearing?.quantity !== undefined &&
          otherHearing.quantity>0 && otherHearing.quantity!==Number(line.quantity) &&
          (aliasKey(otherHearing.product_name)===aliasKey(line.spokenName) || Boolean(line.productId &&
            result.alternative_matched?.lines[index]?.product_id===line.productId)) &&
          (metricRatio(otherHearing.unit_name??'',selectedUnit?.unit_name??line.unitName)===1 ||
            aliasKey(otherHearing.unit_name??'')===aliasKey(selectedUnit?.unit_name??line.unitName));
        const matches = matchingProducts(products, line.search);
        const backendSuggestions = line.suggestions.map((candidate) => products.find((entry) => entry.id === candidate.product_id))
          .filter((candidate): candidate is Product => Boolean(candidate));
        const suggestions = matches.length ? [] : backendSuggestions.length ? backendSuggestions : suggestedProducts(products, line.search);
        const candidatePool = matches.length ? matches : suggestions.length ? suggestions : products;
        const candidates = line.showAllProducts ? candidatePool : candidatePool.slice(0, 12);
        const estimate = lineEstimate(line);
        const billedLine = currentQuote?.lines[index];
        const hasCallAudio = Boolean(route.params?.callId && line.audioClip && callAudioUntil &&
          new Date(callAudioUntil).getTime() > Date.now());
        const readyToReview = Boolean(selectedUnit || (line.oneOffApproved && line.search.trim() && line.unitName.trim() && line.gstRate.trim()));
        const pricePerBottle = bottleUnit(line.spokenRateUnit) && metricUnit(line.spokenUnit) === 'l';
        const pricePerLitre = bottleUnit(line.spokenUnit) && metricUnit(line.spokenRateUnit) === 'l';
        const bottleMismatch = line.spokenRate !== null && line.spokenQuantity !== null && (pricePerBottle || pricePerLitre);
        const bottleSizeText = line.bottleSizeLitres.trim().replace(',', '.');
        const bottleSize = Number(bottleSizeText);
        const bottleSizeValid = /^\d+(?:\.\d{1,3})?$/.test(bottleSizeText) &&
          bottleSize > 0 && bottleSize <= 20;
        return <AppCard key={line.key} style={styles.card}>
          <Row><SectionTitle>Item {index + 1}</SectionTitle><AppButton title="Remove" variant="secondary" onPress={() => setLines((current) => current.filter((item) => item.key !== line.key))} /></Row>
          {line.evidence ? <Text style={styles.hint}>Heard: “{line.evidence}” · AI confidence {Math.round((line.confidence ?? 0) * 100)}%</Text> : <Text style={styles.hint}>Added manually</Text>}
          {safeOtherName && otherHearing ? <Row><Text style={styles.hint}>Other transcription heard: “{otherHearing.product_name}”</Text>
            <AppButton title="Use other name" variant="secondary" onPress={() => updateLine(line.key, {
              search: otherHearing.product_name, productId: '', unitId: '', evidence: otherHearing.evidence,
              unitName: otherHearing.unit_name ?? line.unitName
            })} /></Row> : null}
          {safeOtherQuantity && otherHearing?.quantity!==null && otherHearing?.quantity!==undefined ?
            <Row><Text style={styles.warning}>Other transcription heard {otherHearing.quantity} {otherHearing.unit_name}.
              Replay the audio before choosing.</Text>
              <AppButton title={`Use ${otherHearing.quantity}`} variant="secondary" onPress={()=>updateLine(line.key,{
                quantity:String(otherHearing.quantity),spokenQuantity:otherHearing.quantity,spokenTotal:null,
                reviewed:false})} /></Row>:null}
          {line.issues.filter((issue) => !((line.productId || line.oneOffApproved) && issue.startsWith('Choose a catalog product')) &&
            !((line.unitId || line.oneOffApproved) && issue.startsWith('Choose the catalog unit'))).map((issue) =>
            <Text key={issue} style={styles.warning}>Review: {issue}</Text>)}
          <AppField label={line.oneOffApproved ? 'One-off product name' : 'Find catalog product'} value={line.search}
            hint={line.oneOffApproved ? 'This name appears on the order and PDF.' : 'Search a saved product name, SKU or alias.'} onChangeText={(value) => updateLine(line.key, {
            search: value, productId: '', unitId: '', showAllProducts: false, suggestions: [],
            rate: line.rateSource === 'spoken' || line.rateSource === 'edited' ? line.rate : '',
            rateSource: line.rateSource === 'spoken' || line.rateSource === 'edited' ? line.rateSource : null
          })} />
          {!product && (line.search.trim() && !matches.length || !products.length || line.oneOffApproved) ?
            <View style={styles.oneOffPrompt}>
              <Text style={styles.name}>{suggestions.length
                ? `No exact catalog match for “${line.search.trim()}”. Check the possible matches below or include it as a one-off item.`
                : `“${line.search.trim() || `Item ${index + 1}`}” is not in your inventory. Continue with it?`}</Text>
              <Text style={styles.hint}>A one-off item appears on this order but is not added to Products or deducted from tracked stock.</Text>
              <Row><Choice title="Yes, include in the bill" selected={line.oneOffApproved} onPress={() => updateLine(line.key, {
                oneOffApproved: true, productId: '', unitId: '',
                gstRate: line.gstRate || (account?.business?.gstin ? '' : '0')
              })} />
                <Choice title="No, use inventory product" selected={!line.oneOffApproved} onPress={() => updateLine(line.key, { oneOffApproved: false })} /></Row>
            </View> : null}
          {line.oneOffApproved ? <>
            <Text style={styles.name}>One-off item: {line.search.trim() || 'Enter a name above'}</Text>
            <Row><View style={styles.field}><AppField label="Selling unit" value={line.unitName} placeholder="kg, bag, piece"
              onChangeText={(value) => updateLine(line.key, { unitName: value })} /></View>
              <View style={styles.field}><AppField label="GST rate %" value={line.gstRate} keyboardType="decimal-pad"
                placeholder="Enter 0 if applicable" onChangeText={(value) => updateLine(line.key, { gstRate: value })} /></View>
              <View style={styles.field}><AppField label="HSN code for tax invoice" value={line.hsnCode} keyboardType="number-pad"
                placeholder="4–8 digits" onChangeText={(value) => updateLine(line.key, { hsnCode: value })} /></View></Row>
            <Text style={styles.hint}>Check the GST rate. {account?.business?.gstin
              ? 'HSN is required before confirming this GST order.' : 'HSN will be needed if a GST tax invoice is issued later.'}</Text>
          </> : <>
            <Row><AppButton title="Clear product search" variant="secondary" onPress={() => updateLine(line.key, {
              search: '', productId: '', unitId: '', showAllProducts: false,
              rate: line.rateSource === 'spoken' || line.rateSource === 'edited' ? line.rate : '',
              rateSource: line.rateSource === 'spoken' || line.rateSource === 'edited' ? line.rateSource : null
            })} />
              <AppButton title="Add or edit in Products" variant="secondary" onPress={() => navigation.navigate('Products')} /></Row>
            {!product ? <Text style={styles.warning}>Item {index + 1}: choose a product below or use it as a one-off item above.</Text> :
              <Text style={styles.name}>Selected product: {product.name}</Text>}
            {!matches.length && suggestions.length && !product ?
              <Text style={styles.hint}>Possible matches for the spoken spelling. Check the name before selecting.</Text> : null}
            <Row>{candidates.map((item) => <Choice key={item.id} title={item.name}
              subtitle={[line.suggestions.find((candidate) => candidate.product_id === item.id)
                ? `${Math.round(line.suggestions.find((candidate) => candidate.product_id === item.id)!.score * 100)}% spelling match` : '',
              item.sku ? `SKU ${item.sku}` : ''].filter(Boolean).join(' · ') || undefined} selected={line.productId === item.id}
              onPress={() => selectProduct(line, item)} />)}</Row>
            {candidatePool.length > 12 ? <AppButton title={line.showAllProducts ? 'Show fewer products' : `Show all ${candidatePool.length} products`}
              variant="secondary" onPress={() => setLines((current) => current.map((item) => item.key === line.key
                ? { ...item, showAllProducts: !item.showAllProducts } : item))} /> : null}
          </>}
          {product ? <><Text style={styles.hint}>Choose a selling unit and check its packaging conversion.</Text>
            {aliasSaved ? <Text style={styles.hint}>“{line.spokenName.trim()}” is saved as an alias for {product.name}.</Text> : null}
            {aliasOffer ? <View style={styles.aliasPrompt}>
              <Text style={styles.name}>Save “{line.spokenName.trim()}” as an alias for {product.name} for future voice orders?</Text>
              <Row><AppButton title={aliasSavingKey === line.key ? 'Saving alias…' : 'Save alias'}
                disabled={aliasSavingKey !== null} onPress={() => void saveSpokenAlias(line, product)} />
                <AppButton title="Not now" variant="secondary" onPress={() => setLines((current) => current.map((item) =>
                  item.key === line.key ? { ...item, aliasDismissed: true } : item))} /></Row>
            </View> : null}
            {!selectedUnit ? <Text style={styles.warning}>Item {index + 1}: select a selling unit below.</Text> :
              <Text style={styles.name}>Selected unit: {displayUnit(selectedUnit.unit_name)}</Text>}
            {!product.units.some((unit) => unit.active) ? <Text style={styles.warning}>This product has no active selling unit. Add one in Products.</Text> : null}
            <Row>{product.units.filter((unit) => unit.active).map((unit) =>
            <Choice key={unit.id} title={unit.unit_name} subtitle={`1 ${unit.unit_name} = ${decimal(unit.stock_factor_milli, 3)} stock units`}
              selected={line.unitId === unit.id} onPress={() => selectUnit(line, product, unit.id)} />)}</Row></> : null}
          <Row><View style={styles.field}><AppField label="Quantity" value={line.quantity} keyboardType="decimal-pad" onChangeText={(value) => updateLine(line.key, { quantity: value, spokenTotal: null })} /></View>
            <View style={styles.field}><AppField label="Rate (₹ per selected unit)" value={line.rate} keyboardType="decimal-pad" onChangeText={(value) => updateLine(line.key, { rate: value, rateSource: 'edited' })} /></View>
            <View style={styles.field}><AppField label="Discount %" value={line.discount} keyboardType="decimal-pad" onChangeText={(value) => updateLine(line.key, { discount: value })} /></View></Row>
          {line.spokenRate !== null ? <Text style={styles.hint}>Heard price: {rupees(Math.round(line.spokenRate * 100))} per {displayUnit(line.spokenRateUnit || 'unit')}</Text> : null}
          {line.spokenTotal !== null ? <Text style={styles.hint}>Heard line total: {rupees(Math.round(line.spokenTotal * 100))}. Check the implied unit rate before confirming.</Text> : null}
          {bottleMismatch ? <View style={styles.oneOffPrompt}>
            <Text style={styles.name}>Bottle size needed for this bill</Text>
            <Text style={styles.hint}>{pricePerBottle
              ? `The order is ${line.spokenQuantity} L, but the price is per bottle.`
              : `The order is ${line.spokenQuantity} bottles, but the price is per L.`} Enter the size of one bottle to calculate the total.</Text>
            <Row><View style={styles.field}><AppField label="Litres in one bottle" value={line.bottleSizeLitres}
              keyboardType="decimal-pad" placeholder="0.5 for 500 mL, 1 for 1 L" onChangeText={(value) => updateLine(line.key, { bottleSizeLitres: value })} /></View>
              <AppButton title="Apply bottle size" disabled={!bottleSizeValid || Boolean(selectedUnit && metricUnit(selectedUnit.unit_name) !== 'l')}
                onPress={() => {
                  if (line.spokenQuantity === null || line.spokenRate === null) return;
                  const quantity = pricePerLitre ? line.spokenQuantity * bottleSize : line.spokenQuantity;
                  const rate = pricePerBottle ? line.spokenRate / bottleSize : line.spokenRate;
                  if (!Number.isFinite(quantity) || !Number.isFinite(rate) ||
                    Number(quantity.toFixed(3)) !== quantity || Number(rate.toFixed(2)) !== rate) {
                    setError('This bottle size needs more precision than the bill supports. Enter the final quantity and rate manually.');
                    return;
                  }
                  updateLine(line.key, { quantity: String(quantity), rate: String(rate), unitName: 'L', rateSource: 'edited',
                    issues: [...line.issues.filter((issue) => !/Quantity unit and spoken rate unit differ|per-bottle price was heard|per-litre price was heard|Verify the spoken rate unit|Enter a valid rate/.test(issue)),
                      `Converted using ${bottleSize} L per bottle; verify the bottle size before billing`] });
                  setError(null);
                }} /></Row>
            {selectedUnit && metricUnit(selectedUnit.unit_name) !== 'l' ?
              <Text style={styles.warning}>Choose a litre selling unit to apply this bottle size.</Text> : null}
          </View> : null}
          {estimate ? <View style={styles.calculation}>
            <Text style={styles.body}>{line.spokenTotal !== null && line.rateSource === 'spoken'
              ? `${displayQuantity(parseDecimal(line.quantity, 3, 'quantity'), selectedUnit?.unit_name ?? line.unitName)} · Whole-line price ${rupees(estimate.gross_paise)}`
              : `${displayQuantity(parseDecimal(line.quantity, 3, 'quantity'), selectedUnit?.unit_name ?? line.unitName)} × ${rupees(parseDecimal(line.rate, 2, 'rate'))}/${displayUnit(selectedUnit?.unit_name ?? line.unitName)} = ${rupees(estimate.gross_paise)}`}</Text>
            <Text style={styles.body}>Discount {line.discount}%: −{rupees(estimate.discount_paise)}</Text>
            <Text style={styles.name}>Item total before tax: {rupees(estimate.taxable_paise)}</Text>
            {billedLine ? <>
              <Text style={styles.body}>GST {decimal(billedLine.gst_rate_bps, 2)}%: {currentQuote?.tax_mode === 'intra'
                ? `CGST ${rupees(billedLine.cgst_paise)} + SGST ${rupees(billedLine.sgst_paise)}`
                : currentQuote?.tax_mode === 'inter' ? `IGST ${rupees(billedLine.igst_paise)}` : 'No GST charged'}</Text>
              <Text style={styles.lineTotal}>Item total with tax: {rupees(billedLine.total_paise)}</Text>
            </> : <Text style={styles.hint}>Select the retailer and complete the {line.oneOffApproved ? 'one-off unit and GST rate' : 'catalog product and unit'} to calculate GST and final total.</Text>}
          </View> : <Text style={styles.hint}>Enter a valid quantity, rate and discount to see this item’s total.</Text>}
          {(sample && !route.params?.callId || hasCallAudio) ?
            <View style={styles.audioReview}>
              <Text style={styles.name}>Check this bill line against the recording</Text>
              {sample && !route.params?.callId && line.audioClip ? <AppButton
                title={playingAudio === `memo-${line.key}` ? 'Stop playback' :
                  line.audioClip.approximate ? 'Listen to this item (approx.)' : 'Listen to this item'}
                icon="volume" variant="secondary" onPress={() => void playMemoAudio(`memo-${line.key}`, line.audioClip)} /> : null}
              {sample && !route.params?.callId && line.audioClip?.approximate ?
                <Text style={styles.hint}>This section is estimated from the recording. Use the full recording if the item boundary sounds wrong.</Text> : null}
              {sample && !route.params?.callId && !line.audioClip ?
                <Text style={styles.hint}>A short clip for this item is unavailable. Play the recording above to check it.</Text> : null}
              {hasCallAudio && line.audioClip ?
                <AppButton title={playingAudio === String(line.key) ? 'Stop playback' : 'Listen to this item'} icon="volume" variant="secondary"
                  onPress={() => void playCallAudio(String(line.key), line.audioClip)} /> : null}
              <Text style={styles.hint}>Check the product, quantity and rate above before marking this item reviewed.</Text>
            </View> : null}
          {line.rateSource ? <Text style={styles.hint}>Rate source: {line.rateSource}</Text> : null}
          <AppField label="Item instructions" value={line.instructions} onChangeText={(value) => updateLine(line.key, { instructions: value })} multiline />
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: line.reviewed, disabled: !readyToReview }} disabled={!readyToReview}
            onPress={() => setLines((current) => current.map((item) => item.key === line.key ? { ...item, reviewed: !item.reviewed } : item))}>
            <Text style={[styles.review, !readyToReview && styles.disabledReview]}>{line.reviewed ? '☑' : '☐'} I checked this item against the transcript and {line.oneOffApproved ? 'one-off details' : 'catalog'}</Text>
          </Pressable>
        </AppCard>;
      })}
      <AppButton title="Add item" icon="plus" variant="secondary" onPress={() => setLines((current) => [...current, blankLine(nextKey.current++)])} />
      <AppCard style={styles.card}>
        <SectionTitle>Bill preview</SectionTitle>
        {currentQuote ? <><View style={styles.summaryLine}><Text style={styles.hint}>Items subtotal</Text><Text style={styles.name}>{rupees(currentQuote.subtotal_paise)}</Text></View>
          <View style={styles.summaryLine}><Text style={styles.hint}>Discount</Text><Text style={styles.name}>−{rupees(currentQuote.discount_paise)}</Text></View>
          <View style={styles.summaryLine}><Text style={styles.hint}>After discount</Text><Text style={styles.name}>{rupees(currentQuote.taxable_paise)}</Text></View>
          <View style={styles.summaryLine}><Text style={styles.hint}>GST ({currentQuote.tax_mode})</Text><Text style={styles.name}>+{rupees(currentQuote.cgst_paise + currentQuote.sgst_paise + currentQuote.igst_paise)}</Text></View>
          <View style={styles.summaryTotal}><Text style={styles.name}>Order total</Text><Text style={styles.total}>{rupees(currentQuote.total_paise)}</Text></View>
          <Text style={styles.hint}>CGST {rupees(currentQuote.cgst_paise)} · SGST {rupees(currentQuote.sgst_paise)} · IGST {rupees(currentQuote.igst_paise)}</Text>
        </> : <Text style={styles.hint}>Complete the fields to calculate the bill.</Text>}
        {quoteError ? <><Text style={styles.warning}>{quoteError}</Text>
          <AppButton title="Retry bill total" variant="secondary" onPress={() => setQuoteRetry((value) => value + 1)} /></> : null}
        <Text style={styles.hint}>The server recalculates tax and total after edits. A complete quote can be saved as a draft. To confirm, also check the retailer and every item.</Text>
        <Row><AppButton title="Save draft" icon="orders" variant="secondary" disabled={busy} onPress={() => void save(false)} />
          <AppButton title="Confirm order" icon="check" disabled={busy} onPress={() => void save(true)} /></Row>
      </AppCard>
    </> : null}
    <Notice error={error} message={notice} />
  </Screen>;
}

const styles = StyleSheet.create({
  pageHead: { gap: spacing.xs },
  eyebrow: { color: colors.primary, fontSize: type.caption, fontWeight: '900', letterSpacing: 1.4 },
  title: { color: colors.ink, fontSize: type.title, fontWeight: '800', letterSpacing: -0.6 },
  steps: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  stepDone: { backgroundColor: colors.primarySoft, borderRadius: 18, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  stepDoneText: { color: colors.primaryDark, fontSize: type.caption, fontWeight: '800' },
  stepCurrent: { backgroundColor: colors.primary, borderRadius: 18, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  stepCurrentText: { color: colors.surface, fontSize: type.caption, fontWeight: '800' },
  stepFuture: { color: colors.muted, fontSize: type.caption, fontWeight: '800' },
  stepLine: { width: 17, height: 1, backgroundColor: colors.border },
  recordPanel: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#B7D7C1', backgroundColor: '#F7FBF7',
    borderRadius: radius.md, padding: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  recordIcon: { width: 52, height: 52, borderRadius: radius.md, backgroundColor: colors.primarySoft,
    alignItems: 'center', justifyContent: 'center' },
  recordCopy: { flex: 1, gap: spacing.xs },
  transcriptBox: { backgroundColor: '#F4FAF4', borderLeftWidth: 3, borderLeftColor: '#8AC69C',
    borderRadius: radius.sm, padding: spacing.lg },
  summaryLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm,
    paddingVertical: spacing.xs },
  summaryTotal: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm,
    borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md, marginTop: spacing.xs },
  body: { color: colors.ink, fontSize: type.body, lineHeight: 24 },
  hint: { color: colors.muted, fontSize: type.caption, lineHeight: 20 },
  warning: { color: colors.error, fontSize: type.label, lineHeight: 20 },
  card: { gap: spacing.md },
  consent: { paddingVertical: spacing.sm },
  field: { flexGrow: 1, minWidth: 150 },
  review: { color: colors.primaryDark, fontSize: type.label, fontWeight: '700', paddingVertical: spacing.md },
  disabledReview: { opacity: 0.55 },
  oneOffPrompt: { backgroundColor: colors.primarySoft, borderRadius: 10, padding: spacing.md, gap: spacing.sm },
  aliasPrompt: { backgroundColor: colors.primarySoft, borderRadius: 10, padding: spacing.md, gap: spacing.sm },
  meterCard: { gap: spacing.sm, padding: spacing.md, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm,
    backgroundColor: '#F7FBF7' },
  meterBars: { height: 42, flexDirection: 'row', alignItems: 'flex-end', gap: 3 },
  meterBar: { flex: 1, maxWidth: 12, borderRadius: 3 },
  calculation: { backgroundColor: colors.primarySoft, borderRadius: radius.sm, padding: spacing.md, gap: spacing.xs },
  audioReview: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm,
    padding: spacing.md, gap: spacing.sm, alignItems: 'flex-start' },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  lineTotal: { color: colors.primaryDark, fontSize: type.body, fontWeight: '800' },
  total: { color: colors.primaryDark, fontSize: type.heading + 2, fontWeight: '800' }
});
