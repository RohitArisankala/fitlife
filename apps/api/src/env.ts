import 'dotenv/config';

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProd = nodeEnv === 'production';

if (isProd) {
  for (const k of ['JWT_SECRET', 'OTP_SECRET', 'PAYMENT_WEBHOOK_SECRET']) {
    const v = process.env[k];
    if (!v || v.startsWith('change-me')) throw new Error(`${k} must be set to a strong secret in production`);
  }
}

export const env = {
  nodeEnv,
  isProd,
  port: Number(process.env.PORT ?? 4000),
  jwtSecret: required('JWT_SECRET', isProd ? undefined : 'change-me-dev-only'),
  otpSecret: required('OTP_SECRET', isProd ? undefined : 'change-me-dev-only'),
  webhookSecret: required('PAYMENT_WEBHOOK_SECRET', isProd ? undefined : 'change-me-dev-only'),
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3000,http://localhost:8081')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  /**
   * Hosted test environments only: identifiers whose sign-in code is shown on screen instead of
   * being sent (there is no SMS/email sender yet). Comma-separated emails/numbers; "*@domain"
   * allows a whole test domain. Leave empty for a real launch.
   */
  testLoginAllowlist: (process.env.TEST_LOGIN_ALLOWLIST ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  /**
   * Required (in production) for admin-console sign-in, in addition to the sign-in code. At least
   * 16 characters; shorter values are treated as unset so console sign-in stays disabled.
   */
  staffAccessKey: (process.env.STAFF_ACCESS_KEY ?? '').length >= 16 ? (process.env.STAFF_ACCESS_KEY as string) : '',
  /** AI coach (PRD §05). Without a key the coach answers from reviewed catalogue picks instead. */
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? '',
  aiModel: process.env.AI_COACH_MODEL || 'claude-opus-5-5',
  /** Spending guard: once today's estimated model spend reaches this, the coach falls back to catalogue picks. */
  aiDailyBudgetUsd: Number(process.env.AI_DAILY_BUDGET_USD ?? 5),
  /** Fair-use limits per member per 24 hours (PRD §01: "reasonable AI usage safeguards"). */
  aiFreeDailyMessages: Number(process.env.AI_FREE_DAILY_MESSAGES ?? 5),
  aiPremiumDailyMessages: Number(process.env.AI_PREMIUM_DAILY_MESSAGES ?? 50),
  /** In-app video (LiveKit Cloud): wss URL, API key and secret. Without them, rooms report "not switched on". */
  livekitUrl: process.env.LIVEKIT_URL ?? '',
  livekitApiKey: process.env.LIVEKIT_API_KEY ?? '',
  livekitApiSecret: process.env.LIVEKIT_API_SECRET ?? '',
  /**
   * Trainer earnings rule — an open business decision. PER_SESSION (provisional default): each
   * completed session earns its share of the package minus commission. NONE: record nothing.
   */
  earningsPolicy: (process.env.EARNINGS_POLICY ?? 'PER_SESSION') as 'PER_SESSION' | 'NONE',
  /** Media (Supabase Storage, private bucket). Without these, photo uploads report "not switched on". */
  supabaseUrl: (process.env.SUPABASE_URL ?? '').replace(/\/$/, ''),
  supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
  mediaBucket: process.env.MEDIA_BUCKET || 'fitlife-media',
  /** Push (Firebase Cloud Messaging): the service-account JSON, raw or base64. Without it, only the in-app inbox is used. */
  firebaseServiceAccount: process.env.FIREBASE_SERVICE_ACCOUNT ?? '',
  /** Hosted test environments only: keep the simulated checkout available. Must be off for a real launch. */
  allowMockPayments: !isProd || process.env.ALLOW_MOCK_PAYMENTS === 'true',
};

/** True when this identifier may see its sign-in code on screen. Always true outside production. */
export function showsCodeOnScreen(identifier: string): boolean {
  if (!isProd) return true;
  const id = identifier.toLowerCase();
  return env.testLoginAllowlist.some((rule) => (rule.startsWith('*@') ? id.endsWith(rule.slice(1)) : rule === id));
}
