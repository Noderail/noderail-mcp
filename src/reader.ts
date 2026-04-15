import { readFileSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import matter from 'gray-matter';
import { glob } from 'glob';

// ── Repo path ──────────────────────────────────────────────────────────────

export const REPO_PATH =
  process.env.NODERAIL_REPO_PATH ?? join(homedir(), 'noderail-repo');

export const DOCS_PATH = join(REPO_PATH, 'docs');

/** All directories that may contain knowledge nodes */
const SCAN_PATHS = [
  join(REPO_PATH, 'docs'),
  join(REPO_PATH, 'nodes'),
  join(REPO_PATH, 'fields'),
];

// ── Types ──────────────────────────────────────────────────────────────────

export interface Lineage {
  parents?: string[];
  adopted_from?: string[];
  forked_from?: string | string[] | null;
  children?: string[];
}

export interface Citation {
  cite_as?: string;
  doi?: string;
  url?: string;
}

export interface NodeFrontmatter {
  node_id?: string;
  node_type?: 'field' | 'framework' | 'measurement' | 'project';
  title?: string;
  status?: string;
  version?: string;
  license?: string;
  created_by?: string;
  created_at?: string | Date;
  maintainer?: string;
  field?: string;
  tags?: string[];
  lineage?: Lineage;
  citation?: Citation;
  measurement?: {
    construct?: string;
    validation_status?: string;
    intended_use?: string[];
  };
  project?: {
    type?: string;
    context?: string;
    question?: string;
    method?: string[];
  };
  scope?: {
    domain?: string;
    audience?: string[];
  };
  governance?: {
    founder?: string;
    contribution_mode?: string;
    maintainer_policy?: string;
  };
  canonical?: {
    constructs?: string[];
    frameworks?: string[];
    measurements?: string[];
    projects?: string[];
  };
  contributors?: string[];
  [key: string]: unknown;
}

export interface NodeRecord {
  filePath: string;
  relativePath: string;
  frontmatter: NodeFrontmatter;
  body: string;
}

// ── Node loading ───────────────────────────────────────────────────────────

export async function getAllNodes(): Promise<NodeRecord[]> {
  const nodes: NodeRecord[] = [];
  const seen = new Set<string>();

  for (const scanPath of SCAN_PATHS) {
    let files: string[];
    try {
      files = await glob('**/*.md', { cwd: scanPath, ignore: ['**/node_modules/**'] });
    } catch {
      // Directory may not exist — skip silently
      continue;
    }

    for (const rel of files) {
      const filePath = join(scanPath, rel);
      if (seen.has(filePath)) continue;
      seen.add(filePath);

      try {
        const raw = readFileSync(filePath, 'utf-8');
        const { data, content } = matter(raw);
        if (data.node_id && !data.node_id.includes('YYYY')) {
          // Compute path relative to repo root for display
          const relativePath = filePath.replace(REPO_PATH + '/', '');
          nodes.push({
            filePath,
            relativePath,
            frontmatter: data as NodeFrontmatter,
            body: content.trim(),
          });
        }
      } catch {
        // Skip unreadable or malformed files
      }
    }
  }

  return nodes;
}

export async function getNodeById(nodeId: string): Promise<NodeRecord | null> {
  const nodes = await getAllNodes();
  return nodes.find((n) => n.frontmatter.node_id === nodeId) ?? null;
}

// ── Serialization helpers ──────────────────────────────────────────────────

/** Strip the repo root prefix for portable display */
export function relPath(filePath: string): string {
  return filePath.replace(REPO_PATH + '/', '');
}

/** Compact summary of a node for list views */
export function summarize(node: NodeRecord) {
  const fm = node.frontmatter;
  return {
    node_id: fm.node_id,
    node_type: fm.node_type,
    title: fm.title,
    status: fm.status,
    version: fm.version,
    field: fm.field ?? (fm.node_type === 'field' ? fm.title : undefined),
    created_by: fm.created_by,
    maintainer: fm.maintainer,
    created_at: fm.created_at ? String(fm.created_at) : undefined,
    tags: fm.tags ?? [],
    citation: fm.citation,
    path: node.relativePath,
  };
}

/** Resolve a list of node_ids to {node_id, title, status} stubs */
export function resolveIds(
  ids: string[],
  all: NodeRecord[]
): Array<{ node_id: string; title?: string; status?: string }> {
  return ids.map((id) => {
    const found = all.find((n) => n.frontmatter.node_id === id);
    return found
      ? { node_id: id, title: found.frontmatter.title, status: found.frontmatter.status }
      : { node_id: id };
  });
}
