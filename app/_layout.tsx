import { useEffect } from 'react';
import { View, Image, StyleSheet } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { syncPushToken } from '@/lib/notifications';

function SplashScreen() {
  return (
    <View style={s.splash}>
      <Image
        source={require('@/assets/transperant-icon2-cropped.png')}
        style={s.splashLogo}
        resizeMode="contain"
      />
    </View>
  );
}

const s = StyleSheet.create({
  splash: { flex: 1, backgroundColor: '#F5F7FA', alignItems: 'center', justifyContent: 'center' },
  splashLogo: { width: 160, height: 160 },
});

export default function RootLayout() {
  const { session, user, loading, setSession, fetchUser } = useAuthStore();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      if (session?.user) fetchUser(session.user.id);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      if (session?.user) fetchUser(session.user.id);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) return;
    SecureStore.getItemAsync('notifications_enabled').then(val => {
      syncPushToken(user.id, val !== 'false');
    });
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as { type?: string };
      const group = user.role === 'landlord' ? '(landlord)' : '(tenant)';
      if (data?.type === 'message') router.push(`/${group}/messages`);
      else if (data?.type === 'issue') router.push(`/${group}/issues`);
    });
    return () => sub.remove();
  }, [user?.role]);

  useEffect(() => {
    if (loading) return;

    const inAuthGroup = segments[0] === '(auth)';
    const inTenantGroup = segments[0] === '(tenant)';
    const inLandlordGroup = segments[0] === '(landlord)';
    const inInviteGroup = segments[0] === 'invite';

    // Invitasjonsskjermen håndterer egen innlogging/registrering og
    // navigerer selv videre når invitasjonen er godtatt.
    if (inInviteGroup) return;

    if (!session && !inAuthGroup) {
      router.replace('/(auth)/login');
      return;
    }

    if (session && user) {
      if (user.role === 'tenant' && !inTenantGroup) {
        router.replace('/(tenant)/');
      } else if (user.role === 'landlord' && !inLandlordGroup) {
        router.replace('/(landlord)/');
      }
    }
  }, [session, user, loading, segments]);

  if (loading) return <SplashScreen />;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="(tenant)" />
      <Stack.Screen name="(landlord)" />
    </Stack>
  );
}
