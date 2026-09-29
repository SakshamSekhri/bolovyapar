import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from './src/auth/AuthProvider';
import { AppButton } from './src/components/AppButton';
import { AuthScreen } from './src/screens/AuthScreen';
import { ConnectionScreen } from './src/screens/ConnectionScreen';
import { RetailerDashboardScreen, SupplierDashboardScreen } from './src/screens/DashboardScreen';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { PasswordResetScreen } from './src/screens/PasswordResetScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { signOut } from './src/services/auth';
import { colors, spacing } from './src/theme/tokens';

export type RootStackParams = {
  Auth: undefined;
  Onboarding: undefined;
  SupplierDashboard: undefined;
  RetailerDashboard: undefined;
  Settings: undefined;
  PasswordReset: undefined;
  Connection: undefined;
};

const Stack = createNativeStackNavigator<RootStackParams>();

export default function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider><AppNavigator /></AuthProvider>
    </SafeAreaProvider>
  );
}

function AppNavigator() {
  const { session, account, loading, error, recoveryMode, refreshAccount } = useAuth();
  if (session && recoveryMode) return <NavigationContainer><StatusBar style="dark" /><Stack.Navigator><Stack.Screen name="PasswordReset" component={PasswordResetScreen} options={{ headerShown: false }} /></Stack.Navigator></NavigationContainer>;
  if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} size="large" /><Text style={styles.status}>Loading your workspace…</Text></View>;
  if (session && error) return <View style={styles.center}><Text accessibilityRole="alert" style={styles.error}>{error}</Text><View style={styles.actions}><AppButton title="Retry" onPress={refreshAccount} /><AppButton title="Sign out" variant="secondary" onPress={() => void signOut()} /></View></View>;

  return <NavigationContainer>
    <StatusBar style="dark" />
    <Stack.Navigator screenOptions={{
      headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.ink,
      headerTitleStyle: { fontWeight: '700' }, contentStyle: { backgroundColor: colors.background }
    }}>
      {!session ? <Stack.Screen name="Auth" component={AuthScreen} options={{ headerShown: false }} />
        : !account?.business ? <Stack.Screen name="Onboarding" component={OnboardingScreen} options={{ headerShown: false }} />
            : account.business.kind === 'supplier' ? <>
              <Stack.Screen name="SupplierDashboard" component={SupplierDashboardScreen} options={{ headerShown: false }} />
              <Stack.Screen name="Settings" component={SettingsScreen} options={{ title: 'Profile settings' }} />
              <Stack.Screen name="Connection" component={ConnectionScreen} options={{ title: 'Connection check' }} />
            </> : <>
              <Stack.Screen name="RetailerDashboard" component={RetailerDashboardScreen} options={{ headerShown: false }} />
              <Stack.Screen name="Settings" component={SettingsScreen} options={{ title: 'Profile settings' }} />
              <Stack.Screen name="Connection" component={ConnectionScreen} options={{ title: 'Connection check' }} />
            </>}
    </Stack.Navigator>
  </NavigationContainer>;
}

const styles = StyleSheet.create({
  center: { flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', gap: spacing.lg, padding: spacing.xl },
  status: { color: colors.muted },
  error: { color: colors.error, textAlign: 'center' },
  actions: { width: '100%', maxWidth: 280, gap: spacing.md }
});
