/**
 * NodeRail — Seed a test account for Anthropic Connectors Directory review.
 *
 * Run once:  npx tsx src/seed.ts
 *
 * Creates a reviewer account that Anthropic's team can use to authenticate
 * and verify the OAuth flow + tool access during directory review.
 */

import db from './db.js';
import bcryptjs from 'bcryptjs';
import { randomUUID } from 'crypto';

const EMAIL = process.env.SEED_EMAIL ?? 'reviewer@noderail.org';
const PASSWORD = process.env.SEED_PASSWORD ?? 'noderail-review-2026';
const DISPLAY_NAME = process.env.SEED_NAME ?? 'Anthropic Reviewer';

const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(EMAIL) as
  | { id: string }
  | undefined;

if (existing) {
  console.log(`Account already exists for ${EMAIL} (id: ${existing.id})`);
} else {
  const id = randomUUID();
  const hash = bcryptjs.hashSync(PASSWORD, 12);

  db.prepare(
    'INSERT INTO users (id, email, display_name, password_hash) VALUES (?, ?, ?, ?)'
  ).run(id, EMAIL, DISPLAY_NAME, hash);

  console.log(`Test account created:`);
  console.log(`  Email:    ${EMAIL}`);
  console.log(`  Password: ${PASSWORD}`);
  console.log(`  ID:       ${id}`);
}
