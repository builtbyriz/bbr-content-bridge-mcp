/**
 * Railway server entry point.
 * Runs the BBR Content Bridge MCP server as a standalone Express app
 * with SSE transport — no serverless timeouts.
 */
import express from 'express';
import { randomUUID } from 'crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { getDb, generateId, safeJsonParse, parseContentRow } from './lib/db.js';
import { z } from 'zod';

const app = express();
const port = parseInt(process.env.PORT ?? '3457', 10);

// Middleware
app.use(express.json());
app.use((_req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Accept');
  if (_req.method === 'OPTIONS') { res.sendStatus(204); return; }
  next();
});

// Health
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', version: '1.0.0', transport: 'sse' });
});

app.get('/', (_req, res) => {
  res.json({ name: 'BBR Content Bridge', status: 'running', tools: 26 });
});

// ── Tool definitions (same as route.ts) ──
function registerTools(server: Server) {
  const db = getDb();

  // 1. publish_content
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      { name: 'publish_content', description: 'Create a new content item in the queue', inputSchema: { type: 'object', properties: { type: { type: 'string' }, style: { type: 'string' }, data: { type: 'object' }, auto_approve: { type: 'boolean' } }, required: ['type', 'style', 'data'] } },
      { name: 'check_status', description: 'Check status of content items', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } },
      { name: 'get_deliverables', description: 'Get deliverables for a content item', inputSchema: { type: 'object', properties: { content_id: { type: 'string' } }, required: ['content_id'] } },
      { name: 'get_pending', description: 'Get pending items from queue', inputSchema: { type: 'object', properties: { limit: { type: 'number' } } } },
      { name: 'mark_building', description: 'Mark item as building', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
      { name: 'save_deliverable', description: 'Save a deliverable record', inputSchema: { type: 'object', properties: { content_id: { type: 'string' }, file_path: { type: 'string' }, type: { type: 'string' }, metadata: { type: 'object' } }, required: ['content_id', 'file_path', 'type'] } },
      { name: 'mark_complete', description: 'Mark item as complete', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
      { name: 'mark_draft', description: 'Mark item as draft', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
      { name: 'mark_failed', description: 'Mark item as failed', inputSchema: { type: 'object', properties: { id: { type: 'string' }, error: { type: 'string' } }, required: ['id'] } },
      { name: 'approve', description: 'Approve a draft item', inputSchema: { type: 'object', properties: { id: { type: 'string' }, feedback_ids: { type: 'array', items: { type: 'string' } } }, required: ['id'] } },
      { name: 'request_revision', description: 'Request revision on a draft', inputSchema: { type: 'object', properties: { id: { type: 'string' }, notes: { type: 'string' } }, required: ['id', 'notes'] } },
      { name: 'retry', description: 'Retry a failed item', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
      { name: 'plan_week', description: 'Plan content for a week', inputSchema: { type: 'object', properties: { week_of: { type: 'string' }, entries: { type: 'array' } }, required: ['week_of', 'entries'] } },
      { name: 'get_calendar', description: 'Get calendar entries', inputSchema: { type: 'object', properties: { start_date: { type: 'string' }, end_date: { type: 'string' } }, required: ['start_date', 'end_date'] } },
      { name: 'process_queue', description: 'Process pending items (runs locally via Claude Code)', inputSchema: { type: 'object', properties: {} } },
      { name: 'build_now', description: 'Build a specific item (runs locally via Claude Code)', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
      { name: 'scrape_competitor', description: 'Scrape Instagram profile (runs locally)', inputSchema: { type: 'object', properties: { handle: { type: 'string' } }, required: ['handle'] } },
      { name: 'research_topic', description: 'Research a topic (runs locally)', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
      { name: 'ingest_transcript', description: 'Ingest Read.AI transcript (runs locally)', inputSchema: { type: 'object', properties: { meeting_id: { type: 'string' } } } },
      { name: 'extract_testimonials', description: 'Extract testimonials (runs locally)', inputSchema: { type: 'object', properties: { meeting_id: { type: 'string' } }, required: ['meeting_id'] } },
      { name: 'mine_content_ideas', description: 'Mine content ideas (runs locally)', inputSchema: { type: 'object', properties: { days: { type: 'number' } } } },
      { name: 'render_video', description: 'Render video (runs locally)', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
      { name: 'render_still', description: 'Render still frame (runs locally)', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
      { name: 'get_learning_rules', description: 'Get learning rules', inputSchema: { type: 'object', properties: { category: { type: 'string' } } } },
      { name: 'log_analytics', description: 'Log analytics data', inputSchema: { type: 'object', properties: { content_id: { type: 'string' }, likes: { type: 'number' }, comments: { type: 'number' }, saves: { type: 'number' }, shares: { type: 'number' }, reach: { type: 'number' } }, required: ['content_id', 'likes', 'comments', 'saves', 'shares', 'reach'] } },
      { name: 'get_analytics', description: 'Get analytics data', inputSchema: { type: 'object', properties: { content_id: { type: 'string' }, days: { type: 'number' } } } },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const a = (args ?? {}) as Record<string, unknown>;

    try {
      switch (name) {
        case 'publish_content': {
          const id = generateId();
          await db.execute({
            sql: `INSERT INTO content_queue (id, type, style, data, status, auto_approve) VALUES (?, ?, ?, ?, 'pending', ?)`,
            args: [id, a.type as string, a.style as string, JSON.stringify(a.data ?? {}), a.auto_approve ? 1 : 0],
          });
          return { content: [{ type: 'text', text: JSON.stringify({ id, status: 'pending', message: 'Content published to queue' }) }] };
        }

        case 'check_status': {
          if (a.id) {
            const r = await db.execute({ sql: 'SELECT * FROM content_queue WHERE id = ?', args: [a.id as string] });
            if (r.rows.length === 0) return { content: [{ type: 'text', text: 'Not found' }] };
            return { content: [{ type: 'text', text: JSON.stringify(parseContentRow(r.rows[0] as Record<string, unknown>)) }] };
          }
          const r = await db.execute('SELECT * FROM content_queue ORDER BY created_at DESC LIMIT 20');
          return { content: [{ type: 'text', text: JSON.stringify(r.rows.map(row => parseContentRow(row as Record<string, unknown>))) }] };
        }

        case 'get_deliverables': {
          const r = await db.execute({ sql: 'SELECT * FROM deliverables WHERE content_id = ?', args: [a.content_id as string] });
          return { content: [{ type: 'text', text: JSON.stringify(r.rows) }] };
        }

        case 'get_pending': {
          const limit = (a.limit as number) || 10;
          const r = await db.execute({ sql: `SELECT * FROM content_queue WHERE status IN ('pending', 'revision') ORDER BY created_at ASC LIMIT ?`, args: [limit] });
          return { content: [{ type: 'text', text: JSON.stringify(r.rows.map(row => parseContentRow(row as Record<string, unknown>))) }] };
        }

        case 'mark_building': {
          const r = await db.execute({ sql: 'SELECT status FROM content_queue WHERE id = ?', args: [a.id as string] });
          if (r.rows.length === 0) return { content: [{ type: 'text', text: 'Not found' }] };
          await db.execute({ sql: `UPDATE content_queue SET status = 'building', updated_at = datetime('now') WHERE id = ?`, args: [a.id as string] });
          return { content: [{ type: 'text', text: JSON.stringify({ id: a.id, status: 'building' }) }] };
        }

        case 'save_deliverable': {
          const id = generateId();
          await db.execute({
            sql: `INSERT INTO deliverables (id, content_id, file_path, type, metadata) VALUES (?, ?, ?, ?, ?)`,
            args: [id, a.content_id as string, a.file_path as string, a.type as string, JSON.stringify(a.metadata ?? {})],
          });
          return { content: [{ type: 'text', text: JSON.stringify({ id, saved: true }) }] };
        }

        case 'mark_complete': {
          await db.execute({ sql: `UPDATE content_queue SET status = 'complete', updated_at = datetime('now') WHERE id = ?`, args: [a.id as string] });
          return { content: [{ type: 'text', text: JSON.stringify({ id: a.id, status: 'complete' }) }] };
        }

        case 'mark_draft': {
          await db.execute({ sql: `UPDATE content_queue SET status = 'draft', updated_at = datetime('now') WHERE id = ?`, args: [a.id as string] });
          return { content: [{ type: 'text', text: JSON.stringify({ id: a.id, status: 'draft' }) }] };
        }

        case 'mark_failed': {
          await db.execute({ sql: `UPDATE content_queue SET status = 'failed', error_message = ?, updated_at = datetime('now') WHERE id = ?`, args: [a.error as string ?? '', a.id as string] });
          return { content: [{ type: 'text', text: JSON.stringify({ id: a.id, status: 'failed' }) }] };
        }

        case 'approve': {
          const r = await db.execute({ sql: 'SELECT status FROM content_queue WHERE id = ?', args: [a.id as string] });
          if (r.rows.length === 0) return { content: [{ type: 'text', text: 'Not found' }] };
          if (r.rows[0].status !== 'draft') return { content: [{ type: 'text', text: `Cannot approve: status is ${r.rows[0].status}, expected draft` }] };
          await db.execute({ sql: `UPDATE content_queue SET status = 'approved', updated_at = datetime('now') WHERE id = ?`, args: [a.id as string] });
          await db.execute({ sql: `INSERT INTO feedback_log (content_id, action, source_feedback_ids) VALUES (?, 'approve', ?)`, args: [a.id as string, JSON.stringify(a.feedback_ids ?? [])] });
          return { content: [{ type: 'text', text: JSON.stringify({ id: a.id, status: 'approved' }) }] };
        }

        case 'request_revision': {
          const r = await db.execute({ sql: 'SELECT status FROM content_queue WHERE id = ?', args: [a.id as string] });
          if (r.rows.length === 0) return { content: [{ type: 'text', text: 'Not found' }] };
          await db.execute({ sql: `UPDATE content_queue SET status = 'revision', updated_at = datetime('now') WHERE id = ?`, args: [a.id as string] });
          await db.execute({ sql: `INSERT INTO feedback_log (content_id, action, notes) VALUES (?, 'revision', ?)`, args: [a.id as string, a.notes as string] });
          return { content: [{ type: 'text', text: JSON.stringify({ id: a.id, status: 'revision' }) }] };
        }

        case 'retry': {
          await db.execute({ sql: `UPDATE content_queue SET status = 'pending', error_message = NULL, updated_at = datetime('now') WHERE id = ?`, args: [a.id as string] });
          return { content: [{ type: 'text', text: JSON.stringify({ id: a.id, status: 'pending' }) }] };
        }

        case 'plan_week': {
          const entries = (a.entries as Array<Record<string, string>>) ?? [];
          for (const e of entries) {
            await db.execute({
              sql: `INSERT INTO calendar (date, content_type, style, time_slot, notes) VALUES (?, ?, ?, ?, ?)`,
              args: [e.date, e.content_type, e.style ?? '', e.time_slot ?? '', e.notes ?? ''],
            });
          }
          return { content: [{ type: 'text', text: JSON.stringify({ planned: entries.length, week_of: a.week_of }) }] };
        }

        case 'get_calendar': {
          const r = await db.execute({ sql: 'SELECT * FROM calendar WHERE date >= ? AND date <= ? ORDER BY date, time_slot', args: [a.start_date as string, a.end_date as string] });
          return { content: [{ type: 'text', text: JSON.stringify(r.rows) }] };
        }

        case 'get_learning_rules': {
          const sql = a.category
            ? { sql: 'SELECT * FROM learning_summary WHERE category = ? ORDER BY confidence DESC', args: [a.category as string] }
            : 'SELECT * FROM learning_summary ORDER BY confidence DESC';
          const r = await db.execute(sql);
          return { content: [{ type: 'text', text: JSON.stringify(r.rows) }] };
        }

        case 'log_analytics': {
          await db.execute({
            sql: `INSERT INTO analytics (content_id, likes, comments, saves, shares, reach) VALUES (?, ?, ?, ?, ?, ?)`,
            args: [a.content_id as string, a.likes as number, a.comments as number, a.saves as number, a.shares as number, a.reach as number],
          });
          return { content: [{ type: 'text', text: JSON.stringify({ logged: true, content_id: a.content_id }) }] };
        }

        case 'get_analytics': {
          if (a.content_id) {
            const r = await db.execute({ sql: 'SELECT * FROM analytics WHERE content_id = ? ORDER BY logged_at DESC', args: [a.content_id as string] });
            return { content: [{ type: 'text', text: JSON.stringify(r.rows) }] };
          }
          const days = (a.days as number) || 7;
          const r = await db.execute({ sql: `SELECT * FROM analytics WHERE logged_at >= datetime('now', '-' || ? || ' days') ORDER BY logged_at DESC`, args: [days] });
          return { content: [{ type: 'text', text: JSON.stringify(r.rows) }] };
        }

        // Local-only tools
        case 'process_queue':
        case 'build_now':
        case 'scrape_competitor':
        case 'research_topic':
        case 'ingest_transcript':
        case 'extract_testimonials':
        case 'mine_content_ideas':
        case 'render_video':
        case 'render_still':
          return { content: [{ type: 'text', text: `⚡ "${name}" runs locally via Claude Code. Use the local MCP server at localhost:3457 for this operation.` }] };

        default:
          return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
      }
    } catch (error: any) {
      return { content: [{ type: 'text', text: `Error: ${error.message}` }], isError: true };
    }
  });
}

// ── Streamable HTTP transport (claude.ai connects here) ──
const streamableSessions = new Map<string, { transport: StreamableHTTPServerTransport; server: Server }>();

function createStreamableSession(): { transport: StreamableHTTPServerTransport; server: Server } {
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
  });

  const server = new Server(
    { name: 'bbr-content-bridge', version: '1.0.0' },
    { capabilities: { tools: {} } }
  );
  registerTools(server);

  server.connect(transport);

  const sessionId = transport.sessionId;
  if (sessionId) {
    streamableSessions.set(sessionId, { transport, server });
    console.log(`Streamable HTTP session created: ${sessionId}`);
  }

  transport.onclose = () => {
    if (sessionId) {
      streamableSessions.delete(sessionId);
      console.log(`Streamable HTTP session closed: ${sessionId}`);
    }
  };

  return { transport, server };
}

// Handle all MCP requests at root path (POST, GET, DELETE)
app.post('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  let session: { transport: StreamableHTTPServerTransport; server: Server };

  if (sessionId && streamableSessions.has(sessionId)) {
    session = streamableSessions.get(sessionId)!;
  } else if (!sessionId) {
    // New session — initialize
    session = createStreamableSession();
  } else {
    res.status(404).json({ error: 'Session not found' });
    return;
  }

  await session.transport.handleRequest(req, res, req.body);
});

app.get('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (!sessionId || !streamableSessions.has(sessionId)) {
    res.status(400).json({ error: 'Session ID required for GET (SSE listen)' });
    return;
  }
  const session = streamableSessions.get(sessionId)!;
  await session.transport.handleRequest(req, res);
});

app.delete('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (!sessionId || !streamableSessions.has(sessionId)) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  const session = streamableSessions.get(sessionId)!;
  await session.transport.handleRequest(req, res);
});

// ── Legacy SSE transport (backward compatibility) ──
const sseTransports = new Map<string, SSEServerTransport>();

app.get('/sse', async (_req, res) => {
  console.log('SSE client connected');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const transport = new SSEServerTransport('/messages', res);
  const sessionId = transport.sessionId;
  sseTransports.set(sessionId, transport);

  const server = new Server(
    { name: 'bbr-content-bridge', version: '1.0.0' },
    { capabilities: { tools: {} } }
  );
  registerTools(server);

  res.on('close', () => {
    console.log(`SSE client disconnected: ${sessionId}`);
    sseTransports.delete(sessionId);
  });

  await server.connect(transport);
});

app.post('/messages', async (req, res) => {
  const sessionId = req.query.sessionId as string;
  const transport = sseTransports.get(sessionId);
  if (!transport) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }
  await transport.handlePostMessage(req, res);
});

app.listen(port, '0.0.0.0', () => {
  console.log(`BBR Content Bridge MCP server running on port ${port}`);
  console.log(`Streamable HTTP: /mcp (for claude.ai)`);
  console.log(`Legacy SSE: /sse`);
  console.log(`Health: /health`);
});
