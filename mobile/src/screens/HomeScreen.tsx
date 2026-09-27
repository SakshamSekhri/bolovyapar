import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { StyleSheet, Text, View } from 'react-native';
import type { RootStackParams } from '../../App';
import { AppButton } from '../components/AppButton';
import { AppCard } from '../components/AppCard';
import { Screen } from '../components/Screen';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { isSupabaseConfigured } from '../services/supabase';
import { colors, spacing, type } from '../theme/tokens';

type Props = NativeStackScreenProps<RootStackParams, 'Home'>;

export function HomeScreen({ navigation }: Props) {
  const { isCompact, isMedium, isWide } = useResponsiveLayout();

  return (
    <Screen includeTopInset>
      <View style={styles.brandRow}>
        <View style={styles.mark}><Text style={styles.markText}>B</Text></View>
        <Text style={styles.brand}>BoloVyapar</Text>
      </View>

      <View style={[styles.main, isWide && styles.mainWide]}>
        <View style={[styles.hero, isWide && styles.heroWide]}>
          <Text style={styles.eyebrow}>PROJECT FOUNDATION</Text>
          <Text style={[styles.title, isCompact && styles.titleCompact, isWide && styles.titleWide]}>Business, better connected.</Text>
          <Text style={styles.subtitle}>Your workspace is ready. Connect the API and Supabase to prepare for business onboarding.</Text>
          <View style={[styles.action, isMedium && styles.actionMedium, isWide && styles.actionWide]}>
            <AppButton title="Check connections" onPress={() => navigation.navigate('Connection')} />
          </View>
          <Text style={styles.footer}>Authentication, orders, and billing arrive in later milestones.</Text>
        </View>

        <AppCard style={[styles.featureCard, isWide && styles.featureCardWide]}>
          <Text style={styles.cardKicker}>SETUP STATUS</Text>
          <View style={styles.statusRow}>
            <View style={styles.statusDot} />
            <Text style={styles.statusText}>App interface running</Text>
          </View>
          <View style={styles.divider} />
          <Text style={styles.supporting}>Supabase: {isSupabaseConfigured ? 'public client configured' : 'add public project values to mobile/.env'}</Text>
          <Text style={styles.supporting}>API: use Connection check to verify the backend and database.</Text>
        </AppCard>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  mark: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  markText: { color: colors.surface, fontSize: 19, fontWeight: '800' },
  brand: { color: colors.ink, fontSize: 21, fontWeight: '800', letterSpacing: -0.4 },
  main: { gap: spacing.xxl },
  mainWide: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.xxxl, paddingTop: spacing.xxxl },
  hero: { gap: spacing.lg },
  heroWide: { flex: 1, justifyContent: 'center' },
  eyebrow: { color: colors.primary, fontSize: type.caption, fontWeight: '800', letterSpacing: 1.5 },
  title: { color: colors.ink, fontSize: type.title, fontWeight: '800', lineHeight: 38, letterSpacing: -1 },
  titleCompact: { fontSize: 28, lineHeight: 34 },
  titleWide: { fontSize: 44, lineHeight: 50 },
  subtitle: { color: colors.muted, fontSize: type.body, lineHeight: 25, maxWidth: 560 },
  action: { paddingTop: spacing.sm },
  actionMedium: { maxWidth: 320 },
  actionWide: { width: 240 },
  featureCard: { gap: spacing.lg },
  featureCardWide: { flex: 0.9, justifyContent: 'center', minHeight: 330 },
  cardKicker: { color: colors.muted, fontSize: type.caption, fontWeight: '800', letterSpacing: 1 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  statusDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  statusText: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  divider: { height: 1, backgroundColor: colors.border },
  supporting: { color: colors.muted, fontSize: type.label, lineHeight: 21 },
  footer: { color: colors.muted, fontSize: type.caption, lineHeight: 19 }
});
