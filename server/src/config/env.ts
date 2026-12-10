import { z } from 'zod';

// Fail fast at boot if configuration is missing, instead of failing on the first request.
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'), // comma-separated list allowed
  // Gmail linking (optional, all three or none). Empty values count as unset.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GMAIL_TOKEN_KEY: z
    .string()
    .optional()
    .refine((k) => !k || Buffer.from(k, 'base64').length === 32, 'GMAIL_TOKEN_KEY must be 32 random bytes, base64-encoded'),
}).refine(
  (e) => {
    const set = [e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET, e.GMAIL_TOKEN_KEY].filter(Boolean).length;
    return set === 0 || set === 3;
  },
  { message: 'Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GMAIL_TOKEN_KEY together', path: ['GOOGLE_CLIENT_ID'] },
);

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment:\n${lines.join('\n')}`);
  }
  return result.data;
}
