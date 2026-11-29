import { Redirect, Tabs } from 'expo-router';
import { colors, FloatingTabBar, useAuth } from '@gym/ui';

export default function TabsLayout() {
  const { ready, token } = useAuth();
  if (ready && !token) return <Redirect href="/sign-in" />;
  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} circle={{ profile: '•••' }} />}
      screenOptions={{ headerShown: false, animation: 'fade', sceneStyle: { backgroundColor: colors.canvas } }}
    >
      <Tabs.Screen name="index" options={{ title: 'Today' }} />
      <Tabs.Screen name="explore" options={{ title: 'Explore' }} />
      <Tabs.Screen name="coach" options={{ title: 'Coach' }} />
      <Tabs.Screen name="community" options={{ title: 'Social' }} />
      <Tabs.Screen name="progress" options={{ title: 'Progress' }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}
