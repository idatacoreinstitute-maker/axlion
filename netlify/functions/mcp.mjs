// POST /api/mcp — Axlion MCP server (Streamable HTTP, stateless).
// JSON-RPC 2.0: initialize, ping, tools/list, tools/call.
// Auth: Axlion security code via x-axlion-code header or
// Authorization: Bearer <code>. Fail-closed when unset.
// Implementation: netlify/lib/mcp.mjs (reuses the app handlers).
import { handler } from '../lib/mcp.mjs';

export { handler };
