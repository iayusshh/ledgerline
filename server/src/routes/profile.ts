import { Router } from 'express';
import { z } from 'zod';
import { ACCOUNT_KINDS, type Profile, type ProfileAccount } from '@ledgerline/shared';
import { HttpError } from '../lib/errors.ts';
import { User } from '../models/user.ts';
import { ISSUERS } from '../parsers/banks.ts';

const BANKS = ISSUERS.map((issuer) => issuer.name);

const account = z
  .object({
    id: z.string().optional(), // an existing account keeps its balance's anchor time unless the balance changes
    kind: z.enum(ACCOUNT_KINDS),
    bank: z.string().refine((bank) => BANKS.includes(bank), 'Choose a bank from the list'),
    last4: z.string().trim().regex(/^\d{4}$/, 'Enter the last 4 digits'),
    balance: z.number().min(0).max(1_000_000_000).transform((r) => Math.round(r * 100)).nullable().default(null), // ₹
  })
  .refine((a) => a.kind === 'bank' || a.balance === null, { message: 'Cards have no balance', path: ['balance'] });

const body = z.object({
  accounts: z.array(account).max(20).superRefine((accounts, ctx) => {
    const seen = new Set<string>();
    const ids = new Set<string>();
    accounts.forEach((a, i) => {
      if (a.id && ids.has(a.id)) ctx.addIssue({ code: 'custom', message: 'Listed twice', path: [i, 'id'] });
      if (a.id) ids.add(a.id);
      const key = `${a.kind}:${a.bank}:${a.last4}`;
      if (seen.has(key)) ctx.addIssue({ code: 'custom', message: 'Already in the list', path: [i, 'last4'] });
      seen.add(key);
    });
  }),
});

type Stored = { _id: { toString(): string }; kind: ProfileAccount['kind']; bank: string; last4: string; balancePaise?: number | null; balanceAt?: Date | null };

const toAccount = (a: Stored): ProfileAccount => ({
  id: a._id.toString(),
  kind: a.kind,
  bank: a.bank,
  last4: a.last4,
  balancePaise: a.balancePaise ?? null,
  balanceAt: a.balanceAt?.toISOString() ?? null,
});

export function profileRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const user = await User.findById(req.userId, { accounts: 1 }).lean();
    if (!user) throw new HttpError(401, 'Account no longer exists');
    // lean() skips schema defaults: users saved before Profile existed have no accounts field
    res.json({ accounts: (user.accounts ?? []).map(toAccount), banks: BANKS } satisfies Profile);
  });

  router.put('/accounts', async (req, res) => {
    const { accounts } = body.parse(req.body);
    const user = await User.findById(req.userId);
    if (!user) throw new HttpError(401, 'Account no longer exists');
    const now = new Date();
    const previous = new Map(user.accounts.map((a) => [a._id.toString(), a]));
    user.set('accounts', accounts.map(({ id, balance, ...a }) => {
      const before = id ? previous.get(id) : undefined;
      const unchanged = before && before.balancePaise === balance;
      return {
        ...(before ? { _id: before._id } : {}),
        ...a,
        balancePaise: balance,
        balanceAt: balance === null ? null : unchanged ? before.balanceAt : now,
      };
    }));
    await user.save();
    res.json({ accounts: user.accounts.map(toAccount) });
  });

  return router;
}
