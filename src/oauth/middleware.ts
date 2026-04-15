/**
 * Bearer token middleware for protecting the /mcp endpoint.
 *
 * requireAuth  — blocks unauthenticated requests (use for write tools).
 * optionalAuth — attaches user info if a token is present, passes through otherwise.
 */

import type { Request, Response, NextFunction } from 'express';
import db from '../db.js';

export interface AuthenticatedRequest extends Request {
  userId?: string;
  userEmail?: string;
  userDisplayName?: string;
  scope?: string;
}

/**
 * Require a valid Bearer token. Returns 401 if missing or expired.
 */
export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'Authentication required. Please connect your NodeRail account.',
      },
      id: null,
    });
    return;
  }

  const token = authHeader.slice(7);
  const row = db
    .prepare(
      `SELECT at.user_id, at.scope, u.email, u.display_name
       FROM access_tokens at
       JOIN users u ON u.id = at.user_id
       WHERE at.token = ? AND at.expires_at > datetime('now')`
    )
    .get(token) as
    | { user_id: string; scope: string; email: string; display_name: string }
    | undefined;

  if (!row) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'Token expired or invalid. Please re-authenticate.',
      },
      id: null,
    });
    return;
  }

  req.userId = row.user_id;
  req.userEmail = row.email;
  req.userDisplayName = row.display_name;
  req.scope = row.scope;
  next();
}

/**
 * Attach user info if a valid Bearer token is present, but don't block.
 * Useful for read-only endpoints that work for everyone but can show
 * contributor identity when available.
 */
export function optionalAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;

  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    const row = db
      .prepare(
        `SELECT at.user_id, at.scope, u.email, u.display_name
         FROM access_tokens at
         JOIN users u ON u.id = at.user_id
         WHERE at.token = ? AND at.expires_at > datetime('now')`
      )
      .get(token) as
      | { user_id: string; scope: string; email: string; display_name: string }
      | undefined;

    if (row) {
      req.userId = row.user_id;
      req.userEmail = row.email;
      req.userDisplayName = row.display_name;
      req.scope = row.scope;
    }
  }

  next();
}
