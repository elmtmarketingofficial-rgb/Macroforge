/* The transport is hand-rolled, so the edges get tested directly rather than
   only through a client that happens never to exercise them. */
import { describe, it, expect } from 'vitest';
import { PassThrough } from 'node:stream';
import { createSession, serveStdio, SUPPORTED_PROTOCOL_VERSIONS, PREFERRED_PROTOCOL_VERSION } from '../lib/protocol.js';

const TOOLS = [{ name: 'demo_read', description: 'demo', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }];

function harness({ callTool = async () => ({ result: { ok: true } }) } = {}) {
  const logs = [];
  const session = createSession({ serverInfo: { name: 'test', version: '0' }, instructions: 'hi', tools: TOOLS, callTool, log: (m) => logs.push(m) });
  const input = new PassThrough();
  const chunks = [];
  const output = { write: (s) => { chunks.push(s); return true; } };
  const done = serveStdio({ session, input, output, log: (m) => logs.push(m), maxLineBytes: 512 });
  const settle = () => new Promise((r) => setImmediate(() => setImmediate(r)));
  return {
    logs, chunks, input, done, settle,
    async send(...lines) {
      for (const l of lines) input.write(`${typeof l === 'string' ? l : JSON.stringify(l)}\n`);
      await settle();
    },
    messages: () => chunks.map((c) => JSON.parse(c.trim())),
  };
}

const req = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
const note = (method, params) => ({ jsonrpc: '2.0', method, ...(params ? { params } : {}) });

describe('JSON-RPC framing', () => {
  it('writes one newline-terminated JSON object per message and nothing else', async () => {
    const h = harness();
    await h.send(req(1, 'tools/list'));
    expect(h.chunks).toHaveLength(1);
    expect(h.chunks[0].endsWith('\n')).toBe(true);
    expect(h.chunks[0].slice(0, -1)).not.toContain('\n');
    expect(() => JSON.parse(h.chunks[0])).not.toThrow();
  });

  it('reassembles a message split across chunks', async () => {
    const h = harness();
    h.input.write('{"jsonrpc":"2.0","id":1,"me');
    await h.settle();
    expect(h.chunks).toHaveLength(0);
    h.input.write('thod":"ping"}\n');
    await h.settle();
    expect(h.messages()[0]).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
  });

  it('answers every complete line in one oversized chunk instead of dropping them', async () => {
    const h = harness(); // maxLineBytes is 512 here
    const many = Array.from({ length: 20 }, (_, i) => JSON.stringify(req(i + 1, 'ping'))).join('\n');
    h.input.write(`${many}\n`);
    await h.settle();
    expect(many.length).toBeGreaterThan(512);
    expect(h.messages().map((m) => m.id)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('drops only an unterminated overlong remainder, and keeps working after', async () => {
    const h = harness();
    h.input.write('x'.repeat(600));
    await h.settle();
    expect(h.messages()[0]).toMatchObject({ id: null, error: { code: -32700 } });
    await h.send(req(9, 'ping'));
    expect(h.messages()[1]).toEqual({ jsonrpc: '2.0', id: 9, result: {} });
  });

  it('reports malformed JSON as a parse error against a null id', async () => {
    const h = harness();
    await h.send('not json');
    expect(h.messages()[0]).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON.' } });
  });

  it('answers a batch as a batch, omitting the notifications', async () => {
    const h = harness();
    await h.send([req('a', 'ping'), note('notifications/initialized'), req('b', 'tools/list')]);
    const out = h.messages()[0];
    expect(Array.isArray(out)).toBe(true);
    expect(out.map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('answers a request that was still in flight when stdin closed', async () => {
    /* The failure this guards against is the worst kind: the request was
       received and worked on, and the process exited before replying. */
    let release;
    const h = harness({ callTool: () => new Promise((r) => { release = () => r({ result: { late: true } }); }) });
    await h.send(req(1, 'tools/call', { name: 'demo_read' }));
    expect(h.chunks).toHaveLength(0); // still working
    h.input.end();
    release();
    await h.done;
    expect(JSON.parse(h.chunks[0]).result.content[0].text).toContain('"late": true');
  });

  it('rejects an empty batch instead of going silent', async () => {
    const h = harness();
    await h.send([]);
    expect(h.messages()[0]).toMatchObject({ id: null, error: { code: -32600 } });
  });

  it('ignores a response from the client — this server never sends requests', async () => {
    const h = harness();
    await h.send({ jsonrpc: '2.0', id: 1, result: {} });
    expect(h.chunks).toHaveLength(0);
  });
});

describe('notifications', () => {
  it('never answers one, even for a method that is normally a request', async () => {
    const h = harness();
    await h.send(note('tools/list'), note('initialize', { protocolVersion: PREFERRED_PROTOCOL_VERSION }), note('tools/call', { name: 'demo_read' }));
    expect(h.chunks).toHaveLength(0);
  });

  it('stays quiet about an unknown notification', async () => {
    const h = harness();
    await h.send(note('notifications/cancelled', { requestId: 4 }));
    expect(h.chunks).toHaveLength(0);
    expect(h.logs.join(' ')).toContain('ignoring notification: notifications/cancelled');
  });

  it('treats id 0 as a real request, because JSON-RPC allows it', async () => {
    const h = harness();
    await h.send(req(0, 'ping'));
    expect(h.messages()[0]).toEqual({ jsonrpc: '2.0', id: 0, result: {} });
  });
});

describe('initialize', () => {
  it('echoes any protocol version it supports', async () => {
    for (const v of SUPPORTED_PROTOCOL_VERSIONS) {
      const h = harness();
      await h.send(req(1, 'initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 'c', version: '1' } }));
      expect(h.messages()[0].result.protocolVersion).toBe(v);
    }
  });

  it('falls back to its own latest for a version it does not know', async () => {
    const h = harness();
    await h.send(req(1, 'initialize', { protocolVersion: '2099-01-01', capabilities: {} }));
    expect(h.messages()[0].result).toMatchObject({ protocolVersion: PREFERRED_PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: 'test' }, instructions: 'hi' });
  });

  it('survives initialize with no params at all', async () => {
    const h = harness();
    await h.send(req(1, 'initialize'));
    expect(h.messages()[0].result.protocolVersion).toBe(PREFERRED_PROTOCOL_VERSION);
  });
});

describe('tools/call', () => {
  it('needs a name', async () => {
    const h = harness();
    await h.send(req(1, 'tools/call', { arguments: {} }));
    expect(h.messages()[0].error).toMatchObject({ code: -32602 });
  });

  it('reports an unknown tool as invalid params, not as a tool failure', async () => {
    const h = harness({ callTool: async () => ({ unknown: true }) });
    await h.send(req(1, 'tools/call', { name: 'nope' }));
    expect(h.messages()[0].error).toMatchObject({ code: -32602, message: 'Unknown tool: nope' });
  });

  it('returns a thrown handler error as an isError result the model can read', async () => {
    const h = harness({ callTool: async () => { throw new Error('sync endpoint said no for ABCD-EFGH-JKMN-PQRS'); } });
    await h.send(req(1, 'tools/call', { name: 'demo_read' }));
    const r = h.messages()[0].result;
    expect(r.isError).toBe(true);
    // and the credential does not ride along in it, or in the log line
    expect(r.content[0].text).not.toContain('ABCD-EFGH-JKMN-PQRS');
    expect(h.logs.join(' ')).not.toContain('ABCD-EFGH-JKMN-PQRS');
  });

  it('serialises the handler result as pretty JSON text content', async () => {
    const h = harness({ callTool: async () => ({ result: { a: 1 } }) });
    await h.send(req(1, 'tools/call', { name: 'demo_read' }));
    expect(h.messages()[0].result.content).toEqual([{ type: 'text', text: '{\n  "a": 1\n}' }]);
  });
});

describe('unknown methods', () => {
  it('is a method-not-found error for a request', async () => {
    const h = harness();
    await h.send(req(1, 'resources/list'));
    expect(h.messages()[0].error).toMatchObject({ code: -32601 });
  });
});
