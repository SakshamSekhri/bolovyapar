import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { colors } from '../theme/tokens';

export type AppIconName = 'home' | 'mic' | 'orders' | 'call' | 'users' | 'settings' | 'bell' | 'arrow' |
  'plus' | 'check' | 'receipt' | 'clock' | 'shield' | 'search' | 'download' | 'send' | 'spark' |
  'volume' | 'earpiece' | 'mute' | 'end' | 'more';

const paths: Record<AppIconName, string> = {
  home: 'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z',
  mic: 'M5 11a7 7 0 0 0 14 0M12 18v4m-4 0h8',
  orders: 'M9 8h6M9 12h6M9 16h4',
  call: 'M7 3 4 5c-1 1 0 6 5 11s10 6 11 5l2-3-5-4-3 2c-2-1-4-3-5-5l2-3z',
  users: 'M3 21v-2a6 6 0 0 1 12 0v2H3Zm14-16a3 3 0 0 1 0 6m1 5a5 5 0 0 1 3 5',
  settings: 'm4 9-1 3 1 3 3 1 2 3 3 1 3-1 2-3 3-1 1-3-1-3-3-1-2-3-3-1-3 1-2 3z',
  bell: 'M5 18h14l-2-3V9a5 5 0 0 0-10 0v6zM10 21h4',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  plus: 'M12 4v16M4 12h16',
  check: 'm4 12 5 5L20 6',
  receipt: 'M5 2h14v20l-3-2-4 2-4-2-3 2zM8 7h8M8 11h8M8 15h5',
  clock: 'M12 7v5l4 2',
  shield: 'm12 2 8 4v6c0 5-3 8-8 10-5-2-8-5-8-10V6zM9 12l2 2 4-4',
  search: 'm16 16 5 5',
  download: 'M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4',
  send: 'm3 3 18 9-18 9 3-8 9-1-9-1z',
  spark: 'm12 2 2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z',
  volume: 'M4 9h4l5-4v14l-5-4H4zM16 8a6 6 0 0 1 0 8m2-11a10 10 0 0 1 0 14',
  earpiece: 'M8 15c-2-2-3-4-3-7a7 7 0 0 1 14 0c0 4-2 5-4 7-2 2-2 5-5 5-2 0-3-1-3-3',
  mute: 'M9 4v8a3 3 0 0 0 5 2M15 4v7M5 11a7 7 0 0 0 12 5M12 18v4m-4 0h8M3 3l18 18',
  end: 'M3 15c5-5 13-5 18 0l-2 4-4-2v-3H9v3l-4 2z',
  more: 'M5 12h.01M12 12h.01M19 12h.01'
};

export function AppIcon({ name, size = 20, color = colors.ink }: { name: AppIconName; size?: number; color?: string }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8}
    strokeLinecap="round" strokeLinejoin="round">
    {name === 'mic' ? <Rect x={9} y={2} width={6} height={13} rx={3} /> : null}
    {name === 'orders' ? <Rect x={5} y={3} width={14} height={18} rx={2} /> : null}
    {name === 'users' ? <Circle cx={9} cy={8} r={3} /> : null}
    {name === 'settings' ? <Circle cx={12} cy={12} r={3} /> : null}
    {name === 'clock' ? <Circle cx={12} cy={12} r={9} /> : null}
    {name === 'search' ? <Circle cx={10.5} cy={10.5} r={6.5} /> : null}
    <Path d={paths[name]} />
  </Svg>;
}
