// OAuth 2.1 (PKCE) for MCP clients: discovery, register, authorize, token.
// Routes arrive via rewrites/redirects with ?oauth_route=... (see
// vercel.json / netlify.toml). Implementation: netlify/lib/oauth.mjs.
import { handler } from '../lib/oauth.mjs';

export { handler };
