/**
 * NodeRail Trust Engine
 *
 * The core insight: MCP asks what AI *can* access.
 * NodeRail asks what AI *should trust*.
 *
 * This module is the provenance gate — it synthesises a node's status,
 * lineage, canonical registration, and evidence basis into an actionable
 * trust report that AI agents can use before citing or reasoning from a node.
 */

import type { NodeRecord } from './reader.js';

// ── Evidence levels (ordered) ──────────────────────────────────────────────

export type EvidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW' | 'CONTESTED' | 'DEPRECATED';

const LEVEL_RANK: Record<EvidenceLevel, number> = {
  HIGH: 4,
  MEDIUM: 3,
  LOW: 2,
  CONTESTED: 1,
  DEPRECATED: 0,
};

// ── Output types ───────────────────────────────────────────────────────────

export interface CanonicalStatus {
  is_canonical: boolean;
  registered_in_field: string | null;
  canonical_category: 'field' | 'framework' | 'measurement' | 'project' | 'construct' | null;
}

export interface PermittedUse {
  license: string | null;
  /** Declared intended_use from measurement nodes; empty for others */
  declared_intended_use: string[];
  citation_required: boolean;
  /** Human-readable use guidance derived from license */
  use_note: string;
}

export interface ProvenanceSummary {
  has_doi: boolean;
  has_lineage: boolean;
  has_maintainer: boolean;
  /** validation_status from measurement.validation_status, null for non-measurement nodes */
  measurement_validation: string | null;
  lineage_depth: number;
}

export interface TrustReport {
  node_id: string;
  title: string;
  node_type: string | null;
  evidence_level: EvidenceLevel;
  evidence_rationale: string;
  canonical_status: CanonicalStatus;
  permitted_use: PermittedUse;
  warnings: string[];
  recommendation: string;
  provenance: ProvenanceSummary;
}

// ── Evidence level derivation ──────────────────────────────────────────────

function deriveEvidenceLevel(node: NodeRecord): { level: EvidenceLevel; rationale: string } {
  const status = node.frontmatter.status?.toLowerCase() ?? 'unknown';
  const mvs = node.frontmatter.measurement?.validation_status?.toLowerCase();

  if (status === 'deprecated') {
    return { level: 'DEPRECATED', rationale: 'Node status is deprecated.' };
  }
  if (status === 'contested') {
    return {
      level: 'CONTESTED',
      rationale: 'Node status is contested — the community has unresolved disagreements about this node.',
    };
  }

  // For measurement nodes, the validation_status adds nuance
  if (node.frontmatter.node_type === 'measurement' && mvs) {
    if (status === 'validated' && mvs === 'validated') {
      return {
        level: 'HIGH',
        rationale: 'Node status validated; measurement validation_status validated.',
      };
    }
    if (status === 'validated' || mvs === 'validated') {
      return {
        level: 'MEDIUM',
        rationale: `Node status: ${status}; measurement validation_status: ${mvs}. At least one dimension is not fully validated.`,
      };
    }
    if (status === 'pilot' || mvs === 'pilot') {
      return {
        level: 'MEDIUM',
        rationale: `Pilot-stage measurement. Node status: ${status}; measurement validation_status: ${mvs}.`,
      };
    }
    return {
      level: 'LOW',
      rationale: `Concept/draft-stage measurement. Node status: ${status}; measurement validation_status: ${mvs}.`,
    };
  }

  if (status === 'validated') {
    return { level: 'HIGH', rationale: 'Node status is validated.' };
  }
  if (status === 'pilot') {
    return { level: 'MEDIUM', rationale: 'Node status is pilot — real-world testing underway.' };
  }
  return {
    level: 'LOW',
    rationale: `Node status is "${status}" — treat as a working document.`,
  };
}

// ── Canonical status ───────────────────────────────────────────────────────

function deriveCanonicalStatus(node: NodeRecord, all: NodeRecord[]): CanonicalStatus {
  const fm = node.frontmatter;

  // Field nodes are inherently canonical (they ARE the registry)
  if (fm.node_type === 'field') {
    return {
      is_canonical: true,
      registered_in_field: fm.title ?? null,
      canonical_category: 'field',
    };
  }

  const nodeId = fm.node_id;
  const fieldName = fm.field;

  // Find the parent field node
  const fieldNode = all.find(
    (n) =>
      n.frontmatter.node_type === 'field' &&
      (n.frontmatter.title === fieldName || n.frontmatter.field === fieldName)
  );

  if (!fieldNode?.frontmatter.canonical || !nodeId) {
    return {
      is_canonical: false,
      registered_in_field: fieldName ?? null,
      canonical_category: null,
    };
  }

  const { constructs = [], frameworks = [], measurements = [], projects = [] } =
    fieldNode.frontmatter.canonical;

  if (frameworks.includes(nodeId)) {
    return { is_canonical: true, registered_in_field: fieldName ?? null, canonical_category: 'framework' };
  }
  if (measurements.includes(nodeId)) {
    return { is_canonical: true, registered_in_field: fieldName ?? null, canonical_category: 'measurement' };
  }
  if (projects.includes(nodeId)) {
    return { is_canonical: true, registered_in_field: fieldName ?? null, canonical_category: 'project' };
  }
  if (constructs.includes(nodeId)) {
    return { is_canonical: true, registered_in_field: fieldName ?? null, canonical_category: 'construct' };
  }

  return {
    is_canonical: false,
    registered_in_field: fieldName ?? null,
    canonical_category: null,
  };
}

// ── Permitted use ──────────────────────────────────────────────────────────

function derivePermittedUse(node: NodeRecord): PermittedUse {
  const fm = node.frontmatter;
  const license = fm.license ?? null;

  let use_note = 'No license specified — contact the maintainer before use.';
  if (license === 'CC-BY-4.0') {
    use_note =
      'CC-BY-4.0: Free to use, share, and adapt with attribution. Cite as specified in the node\'s citation block.';
  } else if (license?.startsWith('CC-BY-SA')) {
    use_note = `${license}: Use and adapt with attribution; derivative works must share alike.`;
  } else if (license?.startsWith('CC-BY-NC')) {
    use_note = `${license}: Non-commercial use only with attribution.`;
  } else if (license === 'CC0' || license === 'CC0-1.0') {
    use_note = 'CC0: Public domain dedication — no attribution required.';
  } else if (license) {
    use_note = `License: ${license}. Review license terms before use.`;
  }

  return {
    license,
    declared_intended_use: fm.measurement?.intended_use ?? [],
    citation_required: Boolean(fm.citation?.cite_as) && license !== 'CC0' && license !== 'CC0-1.0',
    use_note,
  };
}

// ── Warnings ───────────────────────────────────────────────────────────────

function buildWarnings(
  node: NodeRecord,
  level: EvidenceLevel,
  canonical: CanonicalStatus,
  provenance: ProvenanceSummary
): string[] {
  const warnings: string[] = [];
  const fm = node.frontmatter;

  if (level === 'DEPRECATED') {
    warnings.push(
      'DEPRECATED: This node should not be used. Search for a superseding node before referencing.'
    );
  }
  if (level === 'CONTESTED') {
    warnings.push(
      'CONTESTED: Multiple positions exist. Do not present this node as authoritative or settled knowledge.'
    );
  }
  if (level === 'LOW') {
    warnings.push(
      'DRAFT: Working document only. Do not cite as established knowledge in authoritative contexts.'
    );
  }
  if (!provenance.has_doi) {
    warnings.push('No DOI: Citation permanence is not guaranteed. URL may change.');
  }
  if (!provenance.has_lineage && fm.node_type !== 'field') {
    warnings.push(
      'No lineage declared: Intellectual ancestry and derivation are unverifiable.'
    );
  }
  if (!provenance.has_maintainer) {
    warnings.push('No named maintainer: Stewardship and future updates are unclear.');
  }
  if (!canonical.is_canonical && fm.node_type !== 'field') {
    warnings.push(
      `Not in canonical registry: This node has not been formally registered in the "${canonical.registered_in_field ?? 'parent'}" field's canonical list.`
    );
  }
  if (fm.node_type === 'measurement' && !provenance.measurement_validation) {
    warnings.push('Measurement node has no validation_status declared.');
  }

  return warnings;
}

// ── Recommendation ─────────────────────────────────────────────────────────

function buildRecommendation(
  level: EvidenceLevel,
  canonical: CanonicalStatus,
  warnings: string[]
): string {
  const rank = LEVEL_RANK[level];

  if (level === 'DEPRECATED') {
    return (
      'DO NOT USE. This node is deprecated. Locate a successor or replacement node before ' +
      'referencing. Citing deprecated nodes may propagate outdated knowledge.'
    );
  }
  if (level === 'CONTESTED') {
    return (
      'USE WITH CAUTION. This node has contested status — present both views rather than ' +
      'citing it as authoritative. Disclose the contested status to end users.'
    );
  }
  if (rank >= LEVEL_RANK.HIGH && canonical.is_canonical && warnings.length <= 1) {
    return (
      'SUITABLE FOR CITATION. High-evidence, canonically registered node with full provenance. ' +
      'Safe to use in AI reasoning and authoritative documents with standard attribution.'
    );
  }
  if (rank >= LEVEL_RANK.HIGH && canonical.is_canonical) {
    return (
      'GENERALLY SUITABLE. High evidence and canonical registration, but review warnings ' +
      'before use in authoritative contexts. Address outstanding concerns.'
    );
  }
  if (rank >= LEVEL_RANK.HIGH) {
    return (
      'USE WITH DISCLOSURE. High-evidence node not yet in the field canonical registry. ' +
      'Suitable for citation with explicit disclosure that canonical registration is pending.'
    );
  }
  if (rank >= LEVEL_RANK.MEDIUM) {
    return (
      'PILOT USE ONLY. Pilot-stage knowledge. Use with disclosure of pilot status. ' +
      'Verify key claims against primary sources before citing in authoritative documents.'
    );
  }
  return (
    'INTERNAL EXPLORATION ONLY. Draft-stage working document. ' +
    'Do not present as established knowledge. If cited, label explicitly as preliminary or in-progress.'
  );
}

// ── Provenance summary ─────────────────────────────────────────────────────

function buildProvenance(node: NodeRecord): ProvenanceSummary {
  const fm = node.frontmatter;
  const lineage = fm.lineage;
  const parentCount = lineage?.parents?.length ?? 0;
  const adoptedCount = lineage?.adopted_from?.length ?? 0;
  // forked_from may be a string ID or an empty array in YAML (treat [] as absent)
  const forkedFrom =
    lineage?.forked_from &&
    !Array.isArray(lineage.forked_from) &&
    lineage.forked_from !== ''
      ? 1
      : 0;

  return {
    has_doi: Boolean(fm.citation?.doi),
    has_lineage: parentCount + adoptedCount + forkedFrom > 0,
    has_maintainer: Boolean(fm.maintainer),
    measurement_validation: fm.measurement?.validation_status ?? null,
    lineage_depth: parentCount + adoptedCount + forkedFrom,
  };
}

// ── Public API ─────────────────────────────────────────────────────────────

export function buildTrustReport(node: NodeRecord, all: NodeRecord[]): TrustReport {
  const fm = node.frontmatter;

  const { level, rationale } = deriveEvidenceLevel(node);
  const canonical = deriveCanonicalStatus(node, all);
  const permitted_use = derivePermittedUse(node);
  const provenance = buildProvenance(node);
  const warnings = buildWarnings(node, level, canonical, provenance);
  const recommendation = buildRecommendation(level, canonical, warnings);

  return {
    node_id: fm.node_id ?? 'unknown',
    title: fm.title ?? 'Untitled',
    node_type: fm.node_type ?? null,
    evidence_level: level,
    evidence_rationale: rationale,
    canonical_status: canonical,
    permitted_use,
    warnings,
    recommendation,
    provenance,
  };
}
