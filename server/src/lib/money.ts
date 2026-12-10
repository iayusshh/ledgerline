import { z } from 'zod';

export const rupees = z.number().positive().max(10_000_000).transform((r) => Math.round(r * 100)); // client sends ₹, we store paise
