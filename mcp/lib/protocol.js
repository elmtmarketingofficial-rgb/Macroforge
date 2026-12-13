/* MCP over stdio, implemented directly rather than through the SDK.

   The stdio transport is newline-delimited JSON-RPC 2.0 and the surface a
   tools-only server needs is five methods, so the whole protocol is the file
   below. That is a deliberate trade: the alternative pulls express, hono, cors,
   ajv, jose and their transitive tree into a program whose entire job is to
   read someone's health data — a supply chain worth more than the code it
   would save. It matches how api/_store.js talks to Upstash over raw REST
   rather than through a client library.

   The reference SDK is still the arbiter: test/e2e.test.js drives this server
   with @modelcontextprotocol/sdk's own Client (a devDependency, never shipped),
   so compatibility is measured against the reference implementation rather
   than asserted. */
import { redactError } from './redact.js';

/* Newest first. A client asking for one of these gets it echoed back; a client
   asking for anything else gets PREFERRED and decides for itself whether to
   continue, which is what the spec asks a server to do. */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const PREFERRED_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
/* A tool that failed is a successful RPC carrying a failure the model can read
   and act on. Only protocol-level problems become JSON-RPC errors. */
const toolError = (id, message) => ok(id, { content: [{ type: 'text', text: message }], isError: true });

/**
 * @param {object} o
 * @param {{name: string, version: string}} o.serverInfo
 * @param {string} [o.instructions]
 * @param {Array<{name: string, description: string, inputSchema: object}>} o.tools
 * @param {(name: string, args: object) => Promise<{result?: any, unknown?: boolean, inputError?: string}>} o.callTool
 * @param {(message: string) => void} [o.log] stderr sink; never receives payloads.
 */
export function createSession({ serverInfo, instructions, tools, callTool, log = () => {} }) {
  let negotiatedVersion = null;

  async function dispatch(msg) {
    const { id, method, params } = msg;
    /* JSON-RPC allows id 0, so this tests for absence, not falsiness. */
    const isRequest = id !== undefined && id !== null;

    /* No id means a notification, and a notification never gets a reply — the
       response would have no id to correlate, which is not a valid JSON-RPC
       message. Guarding once here is what keeps every arm below from having to
       remember it. */
    if (!isRequest) {
      if (method !== 'notifications/initialized' && method !== 'initialized') log(`ignoring notification: ${method}`);
      return null;
    }

    switch (method) {
      case 'initialize': {
        const asked = params && params.protocolVersion;
        negotiatedVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(asked) ? asked : PREFERRED_PROTOCOL_VERSION;
        const client = (params && params.clientInfo) || {};
        log(`initialize from ${client.name || 'unknown client'} ${client.version || ''} (protocol ${asked || 'unspecified'} -> ${negotiatedVersion})`);
        return ok(id, {
          protocolVersion: negotiatedVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo,
          ...(instructions ? { instructions } : {}),
        });
      }

      /* Only reachable if a client sends these WITH an id. Answering beats
         leaving it waiting on a reply that would never come. */
      case 'notifications/initialized':
      case 'initialized':
      case 'ping':
        return ok(id, {});

      /* `tools` may be a function: which tools exist can depend on what the
         member allowed this key to do. */
      case 'tools/list': {
        const list = typeof tools === 'function' ? await tools() : tools;
        /* annotations say whether a tool reads, adds or replaces (readOnlyHint,
           destructiveHint, openWorldHint); clients use them to decide what to
           confirm with the member before calling */
        return ok(id, { tools: list.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, ...(t.annotations ? { annotations: t.annotations } : {}) })) });
      }

      case 'tools/call': {
        const name = params && params.name;
        if (typeof name !== 'string' || !name) return fail(id, INVALID_PARAMS, 'tools/call requires a "name".');
        log(`tools/call ${name}`);
        let outcome;
        try {
          outcome = await callTool(name, (params && params.arguments) || {});
        } catch (err) {
          /* Redacted because a network failure's message can carry the sync
             code inside the request URL. */
          const message = redactError(err);
          log(`tools/call ${name} failed: ${message}`);
          return toolError(id, message);
        }
        if (outcome.unknown) return fail(id, INVALID_PARAMS, `Unknown tool: ${name}`);
        if (outcome.inputError) return toolError(id, outcome.inputError);
        return ok(id, { content: [{ type: 'text', text: JSON.stringify(outcome.result, null, 2) }] });
      }

      default:
        return fail(id, METHOD_NOT_FOUND, `Unknown method: ${method}`);
    }
  }

  return {
    get protocolVersion() { return negotiatedVersion; },

    /** @returns {Promise<object|null>} the reply to write, or null for none. */
    async handle(msg) {
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return fail(null, INVALID_REQUEST, 'Expected a JSON-RPC object.');
      /* No `method` means this is a response to a request — and this server
         never sends requests, so there is nothing to correlate it with. */
      if (typeof msg.method !== 'string') return null;
      const isRequest = msg.id !== undefined && msg.id !== null;
      try {
        return await dispatch(msg);
      } catch (err) {
        const message = redactError(err);
        log(`internal error handling ${msg.method}: ${message}`);
        return isRequest ? fail(msg.id, INTERNAL_ERROR, message) : null;
      }
    },
  };
}

/**
 * Frame the transport: read newline-delimited JSON from `input`, write
 * newline-delimited JSON to `output`. Nothing but protocol messages may reach
 * `output` — that is the one hard rule of MCP stdio.
 */
export function serveStdio({ session, input, output, log = () => {}, maxLineBytes = 8 * 1024 * 1024 }) {
  let buffer = '';
  const write = (msg) => output.write(`${JSON.stringify(msg)}\n`);
  /* Requests already accepted when stdin closes still have to be answered.
     Without this the process can exit mid-fetch and a client is left holding a
     request that was received, worked on, and silently never replied to. */
  const inflight = new Set();
  const track = (p) => { inflight.add(p); p.finally(() => inflight.delete(p)); return p; };

  input.setEncoding('utf8');
  input.on('data', (chunk) => {
    buffer += chunk;
    /* Drain whole lines first. A large chunk that happens to contain many
       complete messages is fine; only an unterminated remainder is a problem. */
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      track(handleLine(line).catch((err) => log(`dropped a message that could not be handled: ${redactError(err)}`)));
    }
    if (buffer.length > maxLineBytes) {
      /* A client that never sends a newline would otherwise grow this
         unbounded. Drop it and say so rather than exhausting memory. */
      buffer = '';
      log(`dropped an oversized message (> ${maxLineBytes} bytes) with no line terminator`);
      write(fail(null, PARSE_ERROR, 'Message exceeded the maximum size.'));
    }
  });

  async function handleLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      write(fail(null, PARSE_ERROR, 'Invalid JSON.'));
      return;
    }
    /* Batches were removed in the 2025-06-18 spec but 2024-11-05 clients may
       still send them, and answering is cheaper than refusing. */
    if (Array.isArray(msg)) {
      if (!msg.length) { write(fail(null, INVALID_REQUEST, 'Empty batch.')); return; }
      const replies = (await Promise.all(msg.map((m) => session.handle(m)))).filter(Boolean);
      if (replies.length) write(replies);
      return;
    }
    const reply = await session.handle(msg);
    if (reply) write(reply);
  }

  return new Promise((resolve) => {
    const drain = async () => {
      /* Loop, because draining one round can be all that is needed but a batch
         still settling can leave another behind. */
      while (inflight.size) await Promise.allSettled([...inflight]);
      resolve();
    };
    input.on('end', drain);
    input.on('close', drain);
  });
}
