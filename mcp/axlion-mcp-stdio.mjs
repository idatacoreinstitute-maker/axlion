#!/usr/bin/env node
// Axlion MCP stdio wrapper for local MCP clients that only speak stdio.
// Proxies newline-delimited JSON-RPC to the remote Streamable HTTP
// endpoint. The Axlion security code comes from the environment only:
//
//   AXLION_ACCESS_CODE=<your code> node mcp/axlion-mcp-stdio.mjs
//   AXLION_MCP_URL=https://axlion.vercel.app/api/mcp  (optional override)
//
// Never put the code in a committed config file; use your client's
// env/secret mechanism. Diagnostics go to stderr; stdout is protocol.
import { createInterface } from 'node:readline';

const URL_ = process.env.AXLION_MCP_URL || 'https://axlion.vercel.app/api/mcp';
const CODE = process.env.AXLION_ACCESS_CODE || '';
if (!CODE) {
  console.error('axlion-mcp-stdio: set AXLION_ACCESS_CODE in the environment (never commit it).');
  process.exit(1);
}

const rl = createInterface({ input: process.stdin });
for await (const line of rl) {
  const trimmed = line.trim();
  if (!trimmed) continue;
  let id = null;
  try { id = JSON.parse(trimmed).id ?? null; } catch { /* forwarded as-is */ }
  try {
    const res = await fetch(URL_, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-axlion-code': CODE,
      },
      body: trimmed,
    });
    const text = await res.text();
    if (res.status === 202 || !text) continue; // notification accepted
    process.stdout.write(`${text}\n`);
  } catch (err) {
    if (id !== null) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: { code: -32000, message: `axlion-mcp-stdio could not reach ${URL_}: ${err.message}` },
        })}\n`,
      );
    } else {
      console.error(`axlion-mcp-stdio: ${err.message}`);
    }
  }
}
