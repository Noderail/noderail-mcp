/**
 * OAuth Authorization Endpoint.
 *
 * GET  /oauth/authorize  — renders the login + consent page.
 * POST /oauth/authorize  — validates credentials, issues an auth code, redirects.
 *
 * This is the page users see in their browser when they connect NodeRail
 * from Claude. They log in with their NodeRail email/password and approve
 * the connection.
 */

import { Router, urlencoded } from 'express';
import { randomBytes } from 'crypto';
import bcryptjs from 'bcryptjs';
import db from '../db.js';

export const authorizeRouter = Router();

// ── Helpers ────────────────────────────────────────────────────────────────

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loginPage(params: {
  client_id: string;
  redirect_uri: string;
  state: string;
  scope: string;
  code_challenge: string;
  code_challenge_method: string;
  error?: string;
}): string {
  const e = (v: string) => escapeHtml(v);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Sign in to NodeRail</title>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: system-ui, -apple-system, sans-serif;
      max-width: 420px; margin: 60px auto; padding: 0 20px;
      color: #1a1a2e; background: #fafafa;
    }
    h1 { font-size: 1.4rem; margin-bottom: 4px; }
    .subtitle { color: #555; margin-bottom: 24px; }
    .scope-box {
      background: #eef; padding: 10px 14px; border-radius: 6px;
      margin-bottom: 20px; font-size: 0.9rem;
    }
    label { display: block; margin-top: 14px; font-weight: 500; font-size: 0.95rem; }
    input[type="email"], input[type="password"] {
      width: 100%; padding: 10px; margin-top: 4px;
      border: 1px solid #ccc; border-radius: 6px; font-size: 1rem;
    }
    button {
      margin-top: 24px; width: 100%; padding: 12px;
      background: #1a1a2e; color: #fff; border: none;
      border-radius: 6px; cursor: pointer; font-size: 1rem; font-weight: 500;
    }
    button:hover { background: #2a2a4e; }
    .error { color: #c0392b; margin-top: 12px; font-size: 0.9rem; }
    .footer { margin-top: 32px; font-size: 0.8rem; color: #888; text-align: center; }
    .footer a { color: #888; }
  </style>
</head>
<body>
  <h1>Sign in to NodeRail</h1>
  <p class="subtitle"><strong>Claude</strong> wants to access your NodeRail account.</p>
  <div class="scope-box">Permissions requested: <strong>${e(params.scope)}</strong></div>
  ${params.error ? `<p class="error">${e(params.error)}</p>` : ''}
  <form method="POST" action="/oauth/authorize">
    <input type="hidden" name="client_id" value="${e(params.client_id)}" />
    <input type="hidden" name="redirect_uri" value="${e(params.redirect_uri)}" />
    <input type="hidden" name="state" value="${e(params.state)}" />
    <input type="hidden" name="scope" value="${e(params.scope)}" />
    <input type="hidden" name="code_challenge" value="${e(params.code_challenge)}" />
    <input type="hidden" name="code_challenge_method" value="${e(params.code_challenge_method)}" />
    <label>Email<input type="email" name="email" required autocomplete="email" /></label>
    <label>Password<input type="password" name="password" required autocomplete="current-password" /></label>
    <button type="submit">Authorize</button>
  </form>
  <p class="footer">
    <a href="https://noderail.org/docs/privacy.html">Privacy Policy</a> ·
    <a href="https://noderail.org/docs/terms.html">Terms</a>
  </p>
</body>
</html>`;
}

// ── GET /oauth/authorize — render login form ──────────────────────────────

authorizeRouter.get('/oauth/authorize', (req, res) => {
  const {
    client_id,
    redirect_uri,
    state,
    scope,
    code_challenge,
    code_challenge_method,
    response_type,
  } = req.query as Record<string, string>;

  if (response_type !== 'code') {
    res.status(400).send('Unsupported response_type. Must be "code".');
    return;
  }
  if (!code_challenge || code_challenge_method !== 'S256') {
    res.status(400).send('PKCE with S256 is required.');
    return;
  }

  const client = db
    .prepare('SELECT client_id FROM oauth_clients WHERE client_id = ?')
    .get(client_id) as { client_id: string } | undefined;
  if (!client) {
    res.status(400).send('Unknown client_id.');
    return;
  }

  res.send(
    loginPage({
      client_id,
      redirect_uri: redirect_uri ?? '',
      state: state ?? '',
      scope: scope ?? 'read',
      code_challenge,
      code_challenge_method: code_challenge_method ?? 'S256',
    })
  );
});

// ── POST /oauth/authorize — validate credentials, issue code, redirect ────

authorizeRouter.post('/oauth/authorize', urlencoded({ extended: false }), (req, res) => {
  const {
    email,
    password,
    client_id,
    redirect_uri,
    state,
    scope,
    code_challenge,
    code_challenge_method,
  } = req.body;

  // Authenticate
  const user = db
    .prepare('SELECT id, password_hash FROM users WHERE email = ?')
    .get(email) as { id: string; password_hash: string } | undefined;

  if (!user || !bcryptjs.compareSync(password, user.password_hash)) {
    res.status(200).send(
      loginPage({
        client_id,
        redirect_uri: redirect_uri ?? '',
        state: state ?? '',
        scope: scope ?? 'read',
        code_challenge,
        code_challenge_method: code_challenge_method ?? 'S256',
        error: 'Invalid email or password.',
      })
    );
    return;
  }

  // Issue authorization code — 5-minute lifetime
  const code = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

  db.prepare(
    `INSERT INTO authorization_codes
       (code, client_id, user_id, redirect_uri, scope, code_challenge, code_challenge_method, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(code, client_id, user.id, redirect_uri, scope ?? 'read', code_challenge, code_challenge_method ?? 'S256', expiresAt);

  // Redirect back to Claude
  const url = new URL(redirect_uri);
  url.searchParams.set('code', code);
  if (state) url.searchParams.set('state', state);

  res.redirect(302, url.toString());
});
