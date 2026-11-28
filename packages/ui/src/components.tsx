import { Children, createContext, useContext } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text as RNText,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '@gym/shared';
import { FadeIn, PressableScale } from './motion';

const { colors, spacing, radius, fontSize, minTouch, motion } = theme;
export { colors, spacing, radius, fontSize };

/** Which surface the content sits on. Text and controls pick readable colours from this. */
type Surface = 'light' | 'dark';
const SurfaceContext = createContext<Surface>('light');
export const useSurface = () => useContext(SurfaceContext);

type Variant = 'display' | 'title' | 'heading' | 'body' | 'caption' | 'label';

export function Text({
  variant = 'body',
  muted,
  style,
  ...rest
}: TextProps & { variant?: Variant; muted?: boolean }) {
  const dark = useSurface() === 'dark';
  const soft = muted || variant === 'caption' || variant === 'label';
  const color = dark ? (soft ? colors.onBrickMuted : colors.onBrick) : soft ? colors.muted : colors.ink;
  return <RNText {...rest} style={[styles[variant], { color }, style]} maxFontSizeMultiplier={1.5} />;
}

/**
 * Page container. Children fade and lift in one after another.
 * `safeTop` adds the status-bar inset (tab screens without a native header);
 * `tabBarSpace` leaves room for the floating tab bar.
 */
export function Screen({
  children,
  scroll = true,
  style,
  safeTop,
  tabBarSpace,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  style?: StyleProp<ViewStyle>;
  safeTop?: boolean;
  tabBarSpace?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const pad = {
    paddingTop: spacing.md + (safeTop ? insets.top : 0),
    paddingBottom: (tabBarSpace ? 96 : spacing.xl) + insets.bottom,
  };
  const items = Children.toArray(children).map((child, i) => (
    <FadeIn key={i} delay={Math.min(i, 8) * motion.stagger}>
      {child}
    </FadeIn>
  ));
  if (!scroll) return <View style={[styles.screen, styles.screenPad, pad, style]}>{items}</View>;
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.screenPad, pad, style]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {items}
    </ScrollView>
  );
}

type Tone = 'dark' | 'light' | 'accent' | 'danger' | 'brand' | 'premium';

/** The "brick": a rounded block. Dark by default; `light` is outlined; `accent` is lavender. */
export function Card({ children, style, tone = 'dark' }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; tone?: Tone }) {
  const t = tone === 'brand' || tone === 'premium' ? 'accent' : tone;
  const surface: Surface = t === 'dark' ? 'dark' : 'light';
  return (
    <SurfaceContext.Provider value={surface}>
      <View
        style={[
          styles.card,
          t === 'dark' && { backgroundColor: colors.brick },
          t === 'light' && { backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.line },
          t === 'accent' && { backgroundColor: colors.accent },
          t === 'danger' && { backgroundColor: colors.dangerSoft },
          style,
        ]}
      >
        {children}
      </View>
    </SurfaceContext.Provider>
  );
}

/**
 * Stacks dark bricks 4px apart and fuses them with a bridge, leaving a small slot at each edge.
 */
export function Joined({ children }: { children: React.ReactNode }) {
  const items = Children.toArray(children);
  return (
    <View>
      {items.map((child, i) => (
        <View key={i} style={i > 0 ? { marginTop: 4 } : undefined}>
          {i > 0 && <View style={styles.bridge} />}
          {child}
        </View>
      ))}
    </View>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'premium';

export function Button({
  title,
  variant = 'primary',
  loading,
  disabled,
  style,
  compact,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & {
  title: string;
  variant?: ButtonVariant;
  loading?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const dark = useSurface() === 'dark';
  // Primary flips with the surface so it always has the strongest contrast.
  let bg: string = 'transparent';
  let fg: string = dark ? colors.onBrick : colors.ink;
  let border: string | undefined;
  if (variant === 'primary') {
    bg = dark ? colors.accent : colors.brick;
    fg = dark ? colors.accentInk : colors.onBrick;
  } else if (variant === 'premium') {
    bg = colors.accent;
    fg = colors.accentInk;
  } else if (variant === 'secondary') {
    border = dark ? colors.onBrickMuted : colors.ink;
  } else if (variant === 'danger') {
    fg = colors.danger;
    border = colors.danger;
  }
  const off = !!disabled || !!loading;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: !!loading }}
      disabled={off}
      style={[
        styles.button,
        compact && { minHeight: 40, paddingHorizontal: spacing.lg },
        { backgroundColor: bg, opacity: disabled ? 0.45 : 1 },
        border ? { borderWidth: 1, borderColor: border } : null,
        style,
      ]}
      {...rest}
    >
      {loading ? <ActivityIndicator color={fg} /> : <RNText style={[styles.buttonText, { color: fg }]}>{title}</RNText>}
    </PressableScale>
  );
}

export function Input({ label, hint, error, style, ...rest }: TextInputProps & { label: string; hint?: string; error?: string | null }) {
  const dark = useSurface() === 'dark';
  return (
    <View style={{ gap: 6 }}>
      <Text variant="label">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={dark ? colors.onBrickMuted : colors.muted}
        style={[
          styles.input,
          dark
            ? { backgroundColor: colors.brickRaised, borderColor: colors.lineOnBrick, color: colors.onBrick }
            : { backgroundColor: colors.surface, borderColor: colors.line, color: colors.ink },
          !!error && { borderColor: colors.danger },
          style,
        ]}
        {...rest}
      />
      {error ? <RNText style={{ color: colors.danger, fontSize: fontSize.sm }}>{error}</RNText> : hint ? <Text variant="caption">{hint}</Text> : null}
    </View>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress?: () => void }) {
  const dark = useSurface() === 'dark';
  const bg = selected ? (dark ? colors.accent : colors.brick) : 'transparent';
  const fg = selected ? (dark ? colors.accentInk : colors.onBrick) : dark ? colors.onBrick : colors.ink;
  const border = selected ? bg : dark ? colors.lineOnBrick : colors.line;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      scaleTo={0.94}
      style={[styles.chip, { backgroundColor: bg, borderColor: border }]}
    >
      <RNText style={{ fontSize: fontSize.sm, fontWeight: '500', color: fg }}>{label}</RNText>
    </PressableScale>
  );
}

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'premium' | 'brand' | 'success' | 'danger' | 'accent' }) {
  const dark = useSurface() === 'dark';
  let bg: string = dark ? colors.brickRaised : colors.surface;
  let fg: string = dark ? colors.onBrick : colors.inkSoft;
  let border: string | undefined = dark ? undefined : colors.line;
  if (tone === 'premium' || tone === 'brand' || tone === 'accent') {
    bg = dark ? colors.accent : colors.accentSoft;
    fg = colors.accentInk;
    border = undefined;
  } else if (tone === 'success') {
    bg = colors.successSoft;
    fg = colors.success;
    border = undefined;
  } else if (tone === 'danger') {
    bg = colors.dangerSoft;
    fg = colors.danger;
    border = undefined;
  }
  return (
    <View style={[styles.badge, { backgroundColor: bg }, border ? { borderWidth: 1, borderColor: border } : null]}>
      <RNText style={[styles.badgeText, { color: fg }]}>{label}</RNText>
    </View>
  );
}

export function Row({ children, style, gap = spacing.sm }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap }, style]}>{children}</View>;
}

export function Loader({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  if (error)
    return (
      <View style={styles.center}>
        <Text style={{ textAlign: 'center', marginBottom: spacing.md }}>{error}</Text>
        {onRetry && <Button title="Try again" variant="secondary" onPress={onRetry} />}
      </View>
    );
  return (
    <View style={styles.center}>
      <ActivityIndicator color={colors.brick} />
    </View>
  );
}

export function EmptyState({ title, body }: { title: string; body?: string }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: spacing.xl }}>
      <Text variant="heading" style={{ textAlign: 'center' }}>{title}</Text>
      {body && <Text muted style={{ textAlign: 'center', marginTop: spacing.xs }}>{body}</Text>}
    </View>
  );
}

export function Banner({ text, tone = 'info' }: { text: string; tone?: 'info' | 'error' | 'success' }) {
  const bg = tone === 'error' ? colors.dangerSoft : tone === 'success' ? colors.successSoft : 'transparent';
  const fg = tone === 'error' ? colors.danger : tone === 'success' ? colors.success : colors.muted;
  return (
    <View
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      style={[
        { backgroundColor: bg, padding: spacing.md, borderRadius: radius.md },
        tone === 'info' && { borderWidth: 1, borderColor: colors.line },
      ]}
    >
      <RNText style={{ color: fg, fontSize: fontSize.sm, lineHeight: 19 }}>{text}</RNText>
    </View>
  );
}

export function ListItem({
  title,
  subtitle,
  right,
  onPress,
  last,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  onPress?: () => void;
  last?: boolean;
}) {
  const dark = useSurface() === 'dark';
  const body = (
    <>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontWeight: '500' }}>{title}</Text>
        {subtitle ? <Text variant="caption">{subtitle}</Text> : null}
      </View>
      {right ?? (onPress ? <Text muted>›</Text> : null)}
    </>
  );
  const rowStyle = [
    styles.listItem,
    { borderBottomColor: dark ? colors.lineOnBrick : colors.line, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth },
  ];
  if (!onPress) return <View style={rowStyle}>{body}</View>;
  return (
    <PressableScale accessibilityRole="button" onPress={onPress} scaleTo={0.985} style={rowStyle}>
      {body}
    </PressableScale>
  );
}

/** Dark header block with the app wordmark and an optional status pill. */
export function TopBar({ wordmark, badge }: { wordmark: string; badge?: string }) {
  return (
    <Card style={styles.topBar}>
      <RNText style={styles.wordmark} accessibilityRole="header">{wordmark}</RNText>
      {badge ? <Badge label={badge} tone="accent" /> : null}
    </Card>
  );
}

/** Label + large value, used inside dark stat bricks. */
export function Stat({ label, caption, children }: { label: string; caption?: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ fontWeight: '500' }}>{label}</Text>
      {caption ? <Text variant="caption">{caption}</Text> : null}
      <View style={{ marginTop: spacing.sm }}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  display: { fontSize: 34, lineHeight: 38, fontWeight: '400', letterSpacing: -0.8 },
  title: { fontSize: fontSize.xl, lineHeight: 29, fontWeight: '400', letterSpacing: -0.4 },
  heading: { fontSize: fontSize.lg, lineHeight: 22, fontWeight: '500', letterSpacing: -0.2 },
  body: { fontSize: fontSize.md, lineHeight: 21 },
  caption: { fontSize: fontSize.sm - 1, lineHeight: 17 },
  label: { fontSize: fontSize.xs, fontWeight: '600', letterSpacing: 0.9, textTransform: 'uppercase' },
  number: { fontSize: 30, lineHeight: 34, fontWeight: '400', letterSpacing: -0.6, color: colors.onBrick },
  screen: { flex: 1, backgroundColor: colors.canvas },
  screenPad: { paddingHorizontal: spacing.md, gap: 4 + spacing.sm },
  card: { borderRadius: radius.lg, padding: 18, gap: spacing.sm },
  bridge: { position: 'absolute', top: -5, left: 30, right: 30, height: 6, backgroundColor: colors.brick },
  button: { minHeight: minTouch + 4, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl },
  buttonText: { fontSize: 12, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  input: { minHeight: minTouch + 6, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.lg, fontSize: fontSize.md },
  chip: { minHeight: 36, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, justifyContent: 'center' },
  badge: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 6, alignSelf: 'flex-start' },
  badgeText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, backgroundColor: colors.canvas },
  listItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: minTouch + 10, paddingVertical: spacing.sm },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14 },
  wordmark: { color: colors.onBrick, fontSize: 17, fontWeight: '500', letterSpacing: 3 },
});

/** Large light numeral used for stats on dark bricks. */
export const numberStyle = styles.number;
