import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { ImportResult } from '@ledgerline/shared';
import { HttpError } from '../lib/errors.ts';
import { fromEml, fromPastedText, fromScreenshot } from '../parsers/sources.ts';
import { ingest } from '../services/ingest.ts';

const MAX_FILES = 20;
// Memory storage: files are parsed and dropped, never written to disk or the database.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: MAX_FILES } });

const pasted = z.object({
  // Several alerts can be pasted at once, separated by a line of dashes or blank-line gaps.
  text: z.string().trim().min(10, 'Paste at least one full alert').max(50_000),
});

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
// sharp's prebuilt binary can't decode HEVC, so a HEIC camera photo would only fail inside OCR.
const HEIC_MESSAGE = 'HEIC is not supported. Send a PNG or JPEG screenshot instead';
const isHeic = (f: Express.Multer.File) => /^image\/hei[cf]$/i.test(f.mimetype) || /\.hei[cf]$/i.test(f.originalname);

export function importsRouter(): Router {
  const router = Router();

  router.post('/text', async (req, res) => {
    const { text } = pasted.parse(req.body);
    const chunks = text.split(/\n\s*-{3,}\s*\n|\n{3,}/).filter((c) => c.trim().length >= 10);
    const results: ImportResult[] = [];
    for (const [i, chunk] of chunks.entries()) {
      const name = chunks.length > 1 ? `Pasted alert ${i + 1}` : 'Pasted alert';
      results.push(await ingest(req.userId, name, 'email', fromPastedText(chunk)));
    }
    res.json({ results });
  });

  router.post('/emails', upload.array('files', MAX_FILES), async (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) throw new HttpError(400, 'Attach one or more .eml files');
    const results: ImportResult[] = [];
    for (const f of files) {
      if (!/\.eml$/i.test(f.originalname) && f.mimetype !== 'message/rfc822') {
        results.push({ name: f.originalname, outcome: 'failed', message: 'Not an .eml file' });
        continue;
      }
      results.push(await ingest(req.userId, f.originalname, 'email', await fromEml(f.buffer)));
    }
    res.json({ results });
  });

  router.post('/screenshots', upload.array('files', MAX_FILES), async (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) throw new HttpError(400, 'Attach one or more screenshots');
    const results: ImportResult[] = [];
    for (const f of files) {
      if (isHeic(f)) {
        results.push({ name: f.originalname, outcome: 'failed', message: HEIC_MESSAGE });
        continue;
      }
      if (!IMAGE_TYPES.has(f.mimetype)) {
        results.push({ name: f.originalname, outcome: 'failed', message: 'Use a PNG, JPEG or WebP image' });
        continue;
      }
      try {
        results.push(await ingest(req.userId, f.originalname, 'screenshot', await fromScreenshot(f.buffer)));
      } catch (err) {
        console.error('OCR failed', err);
        results.push({ name: f.originalname, outcome: 'failed', message: "Couldn't read this image" });
      }
    }
    res.json({ results });
  });

  return router;
}
