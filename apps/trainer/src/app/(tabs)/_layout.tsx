import { Redirect, Tabs } from 'expo-router';
import { colors, FloatingTabBar, useAuth } from '@gym/ui';

export default function TabsLayout() {
  const { ready, token } = useAuth();
  if (ready && !token) return <Redirect href="/sign-in" />;
  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} circle={{ account: '•••' }} />}
      screenOptions={{ headerShown: false, animation: 'fade', sceneStyle: { backgroundColor: colors.canvas } }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="calendar" options={{ title: 'Calendar' }} />
      <Tabs.Screen name="members" options={{ title: 'Members' }} />
      <Tabs.Screen name="application" options={{ title: 'Profile' }} />
      <Tabs.Screen name="account" options={{ title: 'Account' }} />
    </Tabs>
  );
}
