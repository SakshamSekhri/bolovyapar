import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ReactNode } from 'react';
import { colors, spacing, type } from '../theme/tokens';

export const rupees = (paise: number) => {
  const amount=BigInt(paise);
  const positive=amount<0n?-amount:amount;
  return `${amount<0n?'-':''}₹${(positive/100n).toLocaleString('en-IN')}.${String(positive%100n).padStart(2,'0')}`;
};
export const decimal = (integer: number, places: number) => (integer / 10 ** places).toString();
export function displayUnit(unitName: string): string {
  const unit = unitName.normalize('NFKC').trim().toLocaleLowerCase('en-IN');
  if (/^(?:kg|kgs|kilo|kilos|kilogram|kilograms|किलो|किल्लो|किलोग्राम|केजी)$/u.test(unit)) return 'kg';
  if (/^(?:g|gm|gram|grams|ग्राम)$/u.test(unit)) return 'g';
  if (/^(?:l|lt|ltr|ltrs|liter|liters|litre|litres|लीटर|लिटर|लितर|लेटर)$/u.test(unit)) return 'L';
  if (/^(?:ml|milliliter|milliliters|millilitre|millilitres|मिलीलीटर|मिली लीटर)$/u.test(unit)) return 'ml';
  return unitName.trim();
}
export function displayQuantity(quantityMilli: number, unitName: string): string {
  const unit = displayUnit(unitName);
  if (unit === 'kg' && quantityMilli > 0 && quantityMilli < 1000) return `${quantityMilli}g`;
  if (unit === 'L' && quantityMilli > 0 && quantityMilli < 1000) return `${quantityMilli}ml`;
  return `${decimal(quantityMilli, 3)}${['kg', 'L', 'g', 'ml'].includes(unit) ? '' : ' '}${unit}`.trim();
}
export function parseDecimal(value: string, places: number, label: string): number {
  const input=value.trim();
  if (!new RegExp(`^\\d+(?:\\.\\d{1,${places}})?$`).test(input))
    throw new Error(`Enter a valid ${label} with at most ${places} decimal places`);
  const [whole,fraction='']=input.split('.');
  const integer=BigInt(whole!)*10n**BigInt(places)+BigInt(fraction.padEnd(places,'0')||'0');
  if(integer>BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`${label} is too large`);
  return Number(integer);
}
export function Choice({ title, selected, onPress, subtitle }: { title: string; selected?: boolean; onPress: () => void; subtitle?: string }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[styles.choice, selected && styles.selected]}>
    <Text style={styles.title}>{title}</Text>{subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
  </Pressable>;
}
export function Notice({ error, message }: { error?: string | null; message?: string | null }) {
  return <>{error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {message ? <Text accessibilityRole="alert" style={styles.message}>{message}</Text> : null}</>;
}
export function SectionTitle({ children }: { children: ReactNode }) { return <Text style={styles.heading}>{children}</Text>; }
export function Row({ children }: { children: ReactNode }) { return <View style={styles.row}>{children}</View>; }

const styles = StyleSheet.create({
  choice: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.md,
    gap: spacing.xs, minWidth: 120, minHeight: 48, justifyContent: 'center', backgroundColor: colors.surface },
  selected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  title: { color: colors.ink, fontSize: type.label, fontWeight: '800' },
  subtitle: { color: colors.muted, fontSize: type.caption },
  error: { color: colors.error, backgroundColor: colors.errorSoft, padding: spacing.md, borderRadius: 8 },
  message: { color: colors.primaryDark, backgroundColor: colors.primarySoft, padding: spacing.md, borderRadius: 8 },
  heading: { color: colors.ink, fontSize: type.heading, fontWeight: '800', letterSpacing: -0.3 },
  row: { flexDirection: 'row', gap: spacing.md, flexWrap: 'wrap' }
});
