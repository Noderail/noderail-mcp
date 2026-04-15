/**
 * OAuth 2.1 Authorization Server Metadata (RFC 8414).
 *
 * Claude discovers this endpoint at /.well-known/oauth-authorization-server
 * to learn where the authorize, token, and registration endpoints live.
 */

import { Router } from 'express';

const BASE_URL = process.env.NODERAIL_BASE_URL ?? 'https://mcp.noderail.org';

export const metadataRouter = Router();

metadataRouter.get('/.well-known/oauth-authorization-server', (_req, res) => {
  res.json({
    issuer: BASE_URL,
    authorization_endpoint: `${BASE_URL}/oauth/authorize`,
    token_endpoint: `${BASE_URL}/oauth/token`,
    registration_endpoint: `${BASE_URL}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['client_secret_post'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: ['read', 'write'],
  });
});
