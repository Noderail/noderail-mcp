/**
 * NodeRail MCP Server
 *
 * Exposes 6 tools for reading and trust-evaluating NodeRail knowledge nodes.
 * Content is read directly from Markdown files with YAML frontmatter.
 *
 * Transport: stdio (default) or Streamable HTTP (MCP_TRANSPORT=http).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import express from 'express';
import { randomUUID } from 'crypto';

import {
  getAllNodes,
  getNodeById,
  summarize,
  resolveIds,
  REPO_PATH,
  DOCS_PATH,
} from './reader.js';
import { buildTrustReport } from './trust.js';

// OAuth modules
import { metadataRouter } from './oauth/metadata.js';
import { registerRouter } from './oauth/register.js';
import { authorizeRouter } from './oauth/authorize.js';
import { tokenRouter } from './oauth/token.js';
import { requireAuth } from './oauth/middleware.js';

// ── Helpers ────────────────────────────────────────────────────────────────

function text(content: string) {
  return { content: [{ type: 'text' as const, text: content }] };
}

function json(data: unknown) {
  return text(JSON.stringify(data, null, 2));
}

function notFound(nodeId: string) {
  return text(
    `Node not found: "${nodeId}"\n` +
      `Searched in: ${REPO_PATH} (docs/, nodes/, fields/)\n` +
      `Tip: use noderail_list_nodes to browse available nodes.`
  );
}

// ── Server factory ─────────────────────────────────────────────────────────
// Creates a fresh McpServer per HTTP session (required for concurrent connections).

function createServer(): McpServer {
  const server = new McpServer({
    name: 'noderail',
    version: '1.0.0',
  });

// ── Tool 1: noderail_get_field ─────────────────────────────────────────────

server.tool(
  'noderail_get_field',
  [
    'Get a Field node by ID or name with full provenance.',
    'Returns scope, governance, canonical registry, lineage, citation, and a content preview.',
    'If neither field_id nor field_name is provided, lists all available fields.',
  ].join(' '),
  {
    field_id: z
      .string()
      .optional()
      .describe('node_id of the Field node (e.g. NR-20260224-HCS-001)'),
    field_name: z
      .string()
      .optional()
      .describe('Human-readable field name (e.g. "Human Capacity Science")'),
  },
  { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async ({ field_id, field_name }) => {
    const all = await getAllNodes();
    const fields = all.filter((n) => n.frontmatter.node_type === 'field');

    if (!field_id && !field_name) {
      return json({
        message: 'No field_id or field_name specified. Available fields:',
        available_fields: fields.map((f) => ({
          node_id: f.frontmatter.node_id,
          title: f.frontmatter.title,
          status: f.frontmatter.status,
          version: f.frontmatter.version,
          maintainer: f.frontmatter.maintainer,
          path: f.relativePath,
        })),
      });
    }

    const field = fields.find(
      (n) =>
        (field_id && n.frontmatter.node_id === field_id) ||
        (field_name &&
          n.frontmatter.title?.toLowerCase() === field_name.toLowerCase())
    );

    if (!field) {
      return text(
        `No field node found for id="${field_id ?? ''}" / name="${field_name ?? ''}".`
      );
    }

    const fm = field.frontmatter;

    return json({
      node_id: fm.node_id,
      title: fm.title,
      node_type: fm.node_type,
      status: fm.status,
      version: fm.version,
      license: fm.license,
      created_by: fm.created_by,
      created_at: fm.created_at ? String(fm.created_at) : undefined,
      maintainer: fm.maintainer,
      tags: fm.tags ?? [],
      scope: fm.scope,
      governance: fm.governance,
      canonical: fm.canonical,
      lineage: fm.lineage,
      citation: fm.citation,
      path: field.relativePath,
      content_preview:
        field.body.length > 1200
          ? field.body.slice(0, 1200) + '\n…[truncated — use noderail_get_node for full body]'
          : field.body,
    });
  }
);

// ── Tool 2: noderail_list_nodes ────────────────────────────────────────────

server.tool(
  'noderail_list_nodes',
  'List all nodes in the NodeRail knowledge graph with status and version. Filter by field, node_type, or status.',
  {
    field: z
      .string()
      .optional()
      .describe('Filter by field name (e.g. "Human Capacity Science")'),
    node_type: z
      .enum(['field', 'framework', 'measurement', 'project'])
      .optional()
      .describe('Filter by node type'),
    status: z
      .enum(['draft', 'pilot', 'validated', 'contested', 'deprecated'])
      .optional()
      .describe('Filter by status'),
  },
  { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async ({ field, node_type, status }) => {
    let nodes = await getAllNodes();

    if (field) {
      const fl = field.toLowerCase();
      nodes = nodes.filter(
        (n) =>
          n.frontmatter.field?.toLowerCase() === fl ||
          (n.frontmatter.node_type === 'field' &&
            n.frontmatter.title?.toLowerCase() === fl)
      );
    }
    if (node_type) {
      nodes = nodes.filter((n) => n.frontmatter.node_type === node_type);
    }
    if (status) {
      nodes = nodes.filter(
        (n) => n.frontmatter.status?.toLowerCase() === status
      );
    }

    return json({
      filters: { field, node_type, status },
      total: nodes.length,
      nodes: nodes.map(summarize),
    });
  }
);

// ── Tool 3: noderail_get_node ──────────────────────────────────────────────

server.tool(
  'noderail_get_node',
  'Get any node by ID with full content — all frontmatter fields and the complete Markdown body.',
  {
    node_id: z
      .string()
      .describe('The unique node_id (e.g. NR-20260224-HCS-001)'),
    include_body: z
      .boolean()
      .optional()
      .default(true)
      .describe('Include full Markdown body (default: true)'),
  },
  { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async ({ node_id, include_body }) => {
    const node = await getNodeById(node_id);
    if (!node) return notFound(node_id);

    const fm = node.frontmatter;
    const result: Record<string, unknown> = {
      node_id: fm.node_id,
      node_type: fm.node_type,
      title: fm.title,
      status: fm.status,
      version: fm.version,
      license: fm.license,
      created_by: fm.created_by,
      created_at: fm.created_at ? String(fm.created_at) : undefined,
      maintainer: fm.maintainer,
      field: fm.field,
      tags: fm.tags ?? [],
      lineage: fm.lineage,
      citation: fm.citation,
      path: node.relativePath,
    };

    // Include type-specific blocks
    if (fm.scope) result.scope = fm.scope;
    if (fm.governance) result.governance = fm.governance;
    if (fm.canonical) result.canonical = fm.canonical;
    if (fm.measurement) result.measurement = fm.measurement;
    if (fm.project) result.project = fm.project;
    if (fm.contributors) result.contributors = fm.contributors;

    if (include_body !== false) {
      result.body = node.body;
    }

    return json(result);
  }
);

// ── Tool 4: noderail_get_lineage ───────────────────────────────────────────

server.tool(
  'noderail_get_lineage',
  [
    'Get the version history and full lineage chain for a node.',
    'Returns declared parents, forked_from, adopted_from, declared children,',
    'and nodes discovered by reverse-lookup that reference this node as a parent or fork source.',
  ].join(' '),
  {
    node_id: z.string().describe('The node_id to trace lineage for'),
  },
  { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async ({ node_id }) => {
    const all = await getAllNodes();
    const node = all.find((n) => n.frontmatter.node_id === node_id);
    if (!node) return notFound(node_id);

    const fm = node.frontmatter;
    const lineage = fm.lineage ?? {};

    // Declared relationships
    const parents = resolveIds(lineage.parents ?? [], all);
    const declaredChildren = resolveIds(lineage.children ?? [], all);

    // Reverse-lookup: nodes that claim this as a parent
    const impliedChildren = all
      .filter(
        (n) =>
          n.frontmatter.node_id !== node_id &&
          (n.frontmatter.lineage?.parents ?? []).includes(node_id)
      )
      .map((n) => ({
        node_id: n.frontmatter.node_id,
        title: n.frontmatter.title,
        status: n.frontmatter.status,
        relationship: 'child (reverse-lookup)',
      }));

    // Nodes that forked from this one
    const knownForks = all
      .filter(
        (n) =>
          n.frontmatter.node_id !== node_id &&
          !Array.isArray(n.frontmatter.lineage?.forked_from) &&
          n.frontmatter.lineage?.forked_from === node_id
      )
      .map((n) => ({
        node_id: n.frontmatter.node_id,
        title: n.frontmatter.title,
        status: n.frontmatter.status,
        relationship: 'fork',
      }));

    return json({
      node_id,
      title: fm.title,
      node_type: fm.node_type,
      version: fm.version,
      status: fm.status,
      created_by: fm.created_by,
      created_at: fm.created_at ? String(fm.created_at) : undefined,
      citation: fm.citation,
      lineage: {
        parents,
        forked_from: lineage.forked_from ?? null,
        adopted_from: lineage.adopted_from ?? [],
        declared_children: declaredChildren,
        implied_children: impliedChildren,
        known_forks: knownForks,
        summary: {
          parent_count: parents.length,
          adopted_from_count: (lineage.adopted_from ?? []).length,
          child_count: declaredChildren.length + impliedChildren.length,
          fork_count: knownForks.length,
          is_original: parents.length === 0 && (!lineage.forked_from || Array.isArray(lineage.forked_from) || lineage.forked_from === ""),
        },
      },
    });
  }
);

// ── Tool 5: noderail_search_nodes ──────────────────────────────────────────

server.tool(
  'noderail_search_nodes',
  [
    'Search NodeRail nodes by keyword (scans title, tags, body text, and node_id)',
    'or filter by author/maintainer name.',
    'At least one parameter must be provided.',
  ].join(' '),
  {
    query: z
      .string()
      .optional()
      .describe('Keyword or phrase to search in title, tags, body, and node_id'),
    author: z
      .string()
      .optional()
      .describe('Filter by creator, maintainer, or contributor name'),
    node_type: z
      .enum(['field', 'framework', 'measurement', 'project'])
      .optional()
      .describe('Restrict search to a node type'),
    field: z
      .string()
      .optional()
      .describe('Restrict search to a specific field'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .default(10)
      .describe('Maximum results to return (default: 10, max: 50)'),
  },
  { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async ({ query, author, node_type, field, limit }) => {
    if (!query && !author && !node_type && !field) {
      return text(
        'Provide at least one of: query, author, node_type, or field.'
      );
    }

    let nodes = await getAllNodes();

    if (node_type) {
      nodes = nodes.filter((n) => n.frontmatter.node_type === node_type);
    }

    if (field) {
      const fl = field.toLowerCase();
      nodes = nodes.filter(
        (n) =>
          n.frontmatter.field?.toLowerCase().includes(fl) ||
          (n.frontmatter.node_type === 'field' &&
            n.frontmatter.title?.toLowerCase().includes(fl))
      );
    }

    if (author) {
      const al = author.toLowerCase();
      nodes = nodes.filter(
        (n) =>
          n.frontmatter.created_by?.toLowerCase().includes(al) ||
          n.frontmatter.maintainer?.toLowerCase().includes(al) ||
          (n.frontmatter.contributors ?? []).some((c) =>
            c.toLowerCase().includes(al)
          )
      );
    }

    if (query) {
      const ql = query.toLowerCase();
      nodes = nodes.filter((n) => {
        const fm = n.frontmatter;
        return (
          fm.title?.toLowerCase().includes(ql) ||
          (fm.tags ?? []).some((t) => t.toLowerCase().includes(ql)) ||
          n.body.toLowerCase().includes(ql) ||
          fm.node_id?.toLowerCase().includes(ql) ||
          fm.created_by?.toLowerCase().includes(ql)
        );
      });
    }

    const safeLimit = limit ?? 10;

    return json({
      search: { query, author, node_type, field },
      total_matches: nodes.length,
      showing: Math.min(nodes.length, safeLimit),
      results: nodes.slice(0, safeLimit).map(summarize),
    });
  }
);

// ── Tool 6: noderail_get_trust_status ─────────────────────────────────────

server.tool(
  'noderail_get_trust_status',
  [
    'Provenance gate: generate a full trust report for a node.',
    '',
    'Returns:',
    '  • evidence_level     — HIGH / MEDIUM / LOW / CONTESTED / DEPRECATED',
    '  • canonical_status   — whether the node is registered in its field\'s canonical registry',
    '  • permitted_use      — license, citation requirements, and use guidance',
    '  • warnings           — ordered list of trust concerns',
    '  • recommendation     — clear AI action guidance (SUITABLE / PILOT / DRAFT / CAUTION / DO NOT USE)',
    '  • provenance         — DOI, lineage, maintainer, and validation coverage',
    '',
    'MCP answers: what can AI access?',
    'NodeRail answers: what should AI trust?',
    'Always call this tool before citing a node in authoritative AI outputs.',
  ].join('\n'),
  {
    node_id: z.string().describe('The node_id to evaluate'),
  },
  { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async ({ node_id }) => {
    const all = await getAllNodes();
    const node = all.find((n) => n.frontmatter.node_id === node_id);
    if (!node) return notFound(node_id);

    const report = buildTrustReport(node, all);
    return json(report);
  }
);

  return server;
}

// ── Transport setup ────────────────────────────────────────────────────────

async function startStdio(): Promise<void> {
  const transport = new StdioServerTransport();
  await createServer().connect(transport);
}

async function startHttp(port: number): Promise<void> {
  const app = express();

  // ── OAuth routes (no auth required on these) ──────────────────────
  app.use(metadataRouter);
  app.use(registerRouter);
  app.use(authorizeRouter);
  app.use(tokenRouter);

  // JSON body parsing for MCP requests
  app.use(express.json());

  // Session registry — one transport per MCP session
  const sessions = new Map<string, StreamableHTTPServerTransport>();

  async function handleMcp(
    req: express.Request,
    res: express.Response
  ): Promise<void> {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;

    let transport: StreamableHTTPServerTransport;

    if (sessionId && sessions.has(sessionId)) {
      // Existing session
      transport = sessions.get(sessionId)!;
    } else if (!sessionId && req.method === 'POST') {
      // New session — initialise
      const id = randomUUID();
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => id,
      });
      sessions.set(id, transport);
      transport.onclose = () => sessions.delete(id);
      await createServer().connect(transport);
    } else {
      res.status(400).json({
        error: 'Missing or invalid mcp-session-id. Start a new session with POST /mcp.',
      });
      return;
    }

    await transport.handleRequest(req, res, req.body);
  }

  // MCP endpoint — protected by OAuth Bearer token
  app.post('/mcp', requireAuth, handleMcp);
  app.get('/mcp', requireAuth, handleMcp);
  app.delete('/mcp', requireAuth, handleMcp);

  // Health check
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      server: 'noderail-mcp',
      repo: REPO_PATH,
      sessions: sessions.size,
    });
  });

  app.listen(port, () => {
    process.stderr.write(
      [
        `NodeRail MCP server (HTTP) — http://localhost:${port}/mcp`,
        `Repo: ${REPO_PATH}`,
        '',
      ].join('\n')
    );
  });
}

// ── Entry ──────────────────────────────────────────────────────────────────

const transportMode = process.env.MCP_TRANSPORT ?? 'stdio';
const port = parseInt(process.env.PORT ?? '3000', 10);

if (transportMode === 'http') {
  startHttp(port).catch((err) => {
    process.stderr.write(`Failed to start HTTP server: ${err}\n`);
    process.exit(1);
  });
} else {
  startStdio().catch((err) => {
    process.stderr.write(`Failed to start stdio server: ${err}\n`);
    process.exit(1);
  });
}
