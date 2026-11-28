import { PrismaClient } from '@prisma/client';

// Interactive transactions default to a 5s limit, which multi-step transactions (refunds, checkout)
// can exceed when the database is far away (e.g. local dev against a Supabase region overseas).
// maxWait lets bursts (e.g. many members buying the last cohort seats at once) queue for a pooled
// connection instead of failing.
export const prisma = new PrismaClient({
  transactionOptions: { maxWait: 30_000, timeout: 30_000 },
});

export type Tx = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>;
