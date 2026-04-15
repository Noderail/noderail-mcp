/**
 * OAuth Token Endpoint.
 *
 * POST /oauth/token handles two grant types:
 *   - authorization_code  — exchanges a code for access + refresh tokens (with PKCE)
 *   - refresh_token       — rotates an expired access token
 *
 * Access tokens live 1 hour. Refresh tokens live 30 days and are rotated on use.
 */

import { Router, json, urlencoded } from 'express';
import { randomBytes, createHash } from 'crypto';
import db from '../db.js';

export const tokenRouter = Router();

// Accept both JSON and form-encoded bodies (OAuth spec allows either)
tokenRouter.post('/oauth/token', json(), urlencoded({ extended: false }), (req, res) => {
  const { grant_type } = req.body;

  if (grant_type === 'authorization_code') {
    handleAuthorizationCode(req, res);
    return;
  }
  if (grant_type === 'refresh_token') {
    handleRefreshToken(req, res);
    return;
  }

  res.status(400).json({ error: 'unsupported_grant_type' });
});

// ── Authorization Code → Tokens ───────────────────────────────────────────

function handleAuthorizationCode(req: any, res: any): void {
  const { code, client_id, client_secret, redirect_uri, code_verifier } = req.body;

  // Validate client
  const client = db
    .prepare('SELECT client_id FROM oauth_clients WHERE client_id = ? AND client_secret = ?')
    .get(client_id, client_secret) as { client_id: string } | undefined;
  if (!client) {
    res.status(401).json({ error: 'invalid_client' });
    return;
  }

  // Validate authorization code
  const authCode = db
    .prepare('SELECT * FROM authorization_codes WHERE code = ? AND used = 0')
    .get(code) as any;
  if (!authCode) {
    res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid or already-used code.' });
    return;
  }

  // Check expiry
  if (new Date(authCode.expires_at) < new Date()) {
    res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code expired.' });
    return;
  }

  // Validate redirect_uri matches
  if (authCode.redirect_uri !== redirect_uri) {
    res.status(400).json({ error: 'invalid_grant', error_description: 'redirect_uri mismatch.' });
    return;
  }

  // ── PKCE verification ─────────────────────────────────────────────
  if (!code_verifier) {
    res.status(400).json({ error: 'invalid_request', error_description: 'code_verifier is required.' });
    return;
  }
  const expectedChallenge = createHash('sha256').update(code_verifier).digest('base64url');
  if (expectedChallenge !== authCode.code_challenge) {
    res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE verification failed.' });
    return;
  }

  // Mark code as used (one-time use)
  db.prepare('UPDATE authorization_codes SET used = 1 WHERE code = ?').run(code);

  // Issue token pair
  issueTokens(res, client_id, authCode.user_id, authCode.scope);
}

// ── Refresh Token → New Token Pair ────────────────────────────────────────

function handleRefreshToken(req: any, res: any): void {
  const { refresh_token, client_id, client_secret } = req.body;

  // Validate client
  const client = db
    .prepare('SELECT client_id FROM oauth_clients WHERE client_id = ? AND client_secret = ?')
    .get(client_id, client_secret) as { client_id: string } | undefined;
  if (!client) {
    res.status(401).json({ error: 'invalid_client' });
    return;
  }

  // Validate refresh token
  const stored = db
    .prepare('SELECT * FROM refresh_tokens WHERE token = ?')
    .get(refresh_token) as any;
  if (!stored || new Date(stored.expires_at) < new Date()) {
    res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid or expired refresh token.' });
    return;
  }

  // Rotate: delete old refresh token, issue new pair
  db.prepare('DELETE FROM refresh_tokens WHERE token = ?').run(refresh_token);

  issueTokens(res, client_id, stored.user_id, stored.scope);
}

// ── Shared: issue access + refresh tokens ─────────────────────────────────

function issueTokens(res: any, clientId: string, userId: string, scope: string): void {
  const accessToken = randomBytes(32).toString('hex');
  const refreshToken = randomBytes(32).toString('hex');
  const accessExpiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();           // 1 hour
  const refreshExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(); // 30 days

  db.prepare(
    'INSERT INTO access_tokens (token, client_id, user_id, scope, expires_at) VALUES (?, ?, ?, ?, ?)'
  ).run(accessToken, clientId, userId, scope, accessExpiresAt);

  db.prepare(
    'INSERT INTO refresh_tokens (token, client_id, user_id, scope, expires_at) VALUES (?, ?, ?, ?, ?)'
  ).run(refreshToken, clientId, userId, scope, refreshExpiresAt);

  res.json({
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: 3600,
    refresh_token: refreshToken,
    scope,
  });
}
