import { Schema, model } from 'mongoose';

// One per user who connected Gmail. The refresh token is sealed with AES-256-GCM (services/gmail.ts);
// access tokens are never stored. syncedThrough is the newest Gmail internalDate already imported.
const gmailLinkSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    email: { type: String, required: true },
    refreshToken: { type: String, required: true },
    syncedThrough: { type: Date, default: null },
    lastSyncedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const GmailLink = model('GmailLink', gmailLinkSchema);
