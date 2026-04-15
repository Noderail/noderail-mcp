/**
 * OAuth 2.0 Dynamic Client Registration (RFC 7591).
 *
 * Claude auto-registers itself as an OAuth client by POSTing here.
 * No manual client setup is needed — the server issues a client_id
 * and client_secret on the fly.
 */

import { Router, json } from 'express';
import { randomUUID, randomBytes } from 'crypto';
import db from '../db.js';

export const registerRouter = Router();

/** Claude's known callback URL prefixes — both domains are allowlisted. */
const ALLOWED_REDIRECT_PREFIXES = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
];

registerRouter.post('/oauth/register', json(), (req, res) => {
  const { redirect_uris, client_name } = req.body;

  // ── Validate redirect_uris ──────────────────────────────────────────
  if (!redirect_uris || !Array.isArray(redirect_uris) || redirect_uris.length === 0) {
    res.status(400).json({
      error: 'invalid_client_metadata',
      error_description: 'redirect_uris is required and must be a non-empty array.',
    });
    return;
  }

  for (const uri of redirect_uris) {
    const allowed = ALLOWED_REDIRECT_PREFIXES.some((prefix) => uri.startsWith(prefix));
    if (!allowed) {
      res.status(400).json({
        error: 'invalid_redirect_uri',
        error_description: `Redirect URI not allowed: ${uri}`,
      });
      return;
    }
  }

  // ── Issue credentials ───────────────────────────────────────────────
  const clientId = randomUUID();
  const clientSecret = randomBytes(32).toString('hex');

  db.prepare(
    'INSERT INTO oauth_clients (client_id, client_secret, redirect_uris, client_name) VALUES (?, ?, ?, ?)'
  ).run(clientId, clientSecret, JSON.stringify(redirect_uris), client_name ?? 'Unknown');

  res.status(201).json({
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uris,
    client_name: client_name ?? 'Unknown',
  });
});
