/**
 * NodeRail — SQLite database for OAuth and contributor accounts.
 *
 * Tables: users, oauth_clients, authorization_codes, access_tokens, refresh_tokens.
 * Uses better-sqlite3 for synchronous, zero-dependency SQLite access.
 */

import Database from 'better-sqlite3';
import { join } from 'path';

const DB_PATH = process.env.NODERAIL_DB_PATH ?? join(process.cwd(), 'noderail.db');

const db = new Database(DB_PATH);

// WAL mode for better concurrent read performance
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT UNIQUE NOT NULL,
    display_name  TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at    TEXT DEFAULT (datetime('now')),
    updated_at    TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS oauth_clients (
    client_id      TEXT PRIMARY KEY,
    client_secret  TEXT NOT NULL,
    redirect_uris  TEXT NOT NULL,   -- JSON array of allowed redirect URIs
    client_name    TEXT,
    created_at     TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS authorization_codes (
    code                  TEXT PRIMARY KEY,
    client_id             TEXT NOT NULL,
    user_id               TEXT NOT NULL,
    redirect_uri          TEXT NOT NULL,
    scope                 TEXT,
    code_challenge        TEXT NOT NULL,
    code_challenge_method TEXT DEFAULT 'S256',
    expires_at            TEXT NOT NULL,
    used                  INTEGER DEFAULT 0,
    FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id),
    FOREIGN KEY (user_id)   REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS access_tokens (
    token       TEXT PRIMARY KEY,
    client_id   TEXT NOT NULL,
    user_id     TEXT NOT NULL,
    scope       TEXT,
    expires_at  TEXT NOT NULL,
    FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id),
    FOREIGN KEY (user_id)   REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS refresh_tokens (
    token       TEXT PRIMARY KEY,
    client_id   TEXT NOT NULL,
    user_id     TEXT NOT NULL,
    scope       TEXT,
    expires_at  TEXT NOT NULL,
    FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id),
    FOREIGN KEY (user_id)   REFERENCES users(id)
  );
`);

export default db;
