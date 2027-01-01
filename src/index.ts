// claw-graph v0.1.0 — Library entry: umbrella system-graph storage/runtime
//
// One underlying graph; three projection views (task / coordination / state)
// as predicate-family query facets. Exports the core API surface:
// model + schema validation, governed write gate, subgraph serialization,
// and lineage primitives. Plugin entry lives in ./plugin.js (openclaw kit),
// pi adapter scaffold in pi_plugin/ (package exports).
//
// Licensed under the Apache License, Version 2.0

// ── Model (ADT + predicate registry + TypeBox schema) ───────────────────
export {
  EDGE_PREDICATES,
  GATE_VERDICTS,
  NODE_TYPES,
  NodeTypeSchemas,
  PREDICATE_DEFS,
  VIEWS,
  edgeKey,
  validateEdge,
  validateNode,
  viewOf,
} from "./model";
export type {
  Edge,
  EdgePredicate,
  EdgeStatus,
  EdgeValidationContext,
  GateVerdict,
  GateVerdictSource,
  Node,
  NodeId,
  NodeType,
  PredicateDef,
  Provenance,
  TaskAcceptanceCost,
  TaskLifecycleStats,
  ValidationResult,
  ViewName,
} from "./model";

// ── Store (in-memory, undo-log transactions) ────────────────────────────
export { DuplicateWriteError, InMemoryGraphStore } from "./store";
// v0.17.0: zero-dependency file backend
export { JsonFileGraphStore, JSON_STORE_FORMAT, JSON_STORE_VERSION } from "./json_file_store";
export type { JsonFileGraphStoreOptions } from "./json_file_store";
// v0.18.0: zero-dependency append-log backend — graph ops and audit entries
// share one log record and one fsync (atomic). LogAuditStore must be paired
// with LogGraphStore (design §2.2 pairing contract).
export {
  LogAuditStore,
  LogGraphStore,
  LogStoreError,
  LOG_STORE_FORMAT,
  LOG_STORE_VERSION,
} from "./log_store";
export type { LogFsLike, LogGraphStoreOptions } from "./log_store";
export type { EdgePatch, GraphReader, GraphStore, GraphTransaction, NodePatch } from "./store";

// ── Governed write gate (schema → permission → invariant → conflict) ────
export {
  DEFAULT_INVARIANTS,
  DefaultPermissionChecker,
  GovernedWriteGate,
  GraphWriteError,
  globToRegExp,
  subjectOf,
} from "./gate";
export type {
  GateStage,
  GraphAction,
  GraphInvariant,
  GuardedWrite,
  PermissionChecker,
  PermissionRule,
  Violation,
  WriteContext,
  WriteOp,
} from "./gate";

// ── Queries ─────────────────────────────────────────────────────────────
export { serializeSubgraph, querySubgraphs } from "./query";
export type {
  PerCenterSubgraph,
  SubgraphQuery,
  SubgraphResult,
  SubgraphSetQuery,
  SubgraphSetResult,
  Triple,
} from "./query";
export { DEFAULT_LINEAGE_PREDICATES, queryLineage } from "./lineage";
export type { LineageDirection, LineageEdge, LineageQuery, LineageResult } from "./lineage";

// ── v0.5: community (active-edge connected components) ──────────────────
export { findCommunities } from "./community";
export type { CommunityQuery, GraphCommunity } from "./community";

// ── v0.5: evolution propositions (lite; own channel, never applies) ─────
export { InMemoryEvolutionStore, SqliteEvolutionStore, matchesEvolution, parseEvolutionId } from "./evolution";
export type {
  EvolutionAssessment,
  EvolutionEvidenceRef,
  EvolutionFilter,
  EvolutionHistoryAction,
  EvolutionHistoryEntry,
  EvolutionProposal,
  EvolutionProposalInput,
  EvolutionStatus,
  EvolutionStore,
} from "./evolution";

// ── v0.2: audit trail (in-memory + sqlite audit store share no runtime native) ─
export { InMemoryAuditStore, SqliteAuditStore, matchesFilter } from "./audit";
export type { AuditEntry, AuditFilter, AuditSnapshot, AuditStore } from "./audit";

// ── v0.2: import/export primitives (sqlite store itself lives under ./sqlite) ─
export { dumpGraph, loadGraph } from "./dump";
export type { GraphDump, LoadGraphOptions } from "./dump";

// ── v0.7: role-map adapter (devclaw snapshot contract + governed import) ──
export { ROLE_MAP_PRINCIPAL, generateRoleMapWrites, roleMapPermissionRules } from "./role_map/role-map";
export type { RoleMapEntry, RoleMapSnapshot, StageRoleEntry } from "./role_map/role-map";
export { DEVCLAW_ROLE_MAP_SNAPSHOT } from "./role_map/devclaw-snapshot";

// ── v0.7: gov adapter (structural, duck-typed — zero claw-gov import) ────
export { govPermissionChecker } from "./gov_adapter";
export type { GovCheckerOptions, GovMatrixLike } from "./gov_adapter";

// ── v0.8: evidence trace (single-entity provenance + audit history) ──────
export { serializeEvidenceText, traceEvidence } from "./evidence";
export type { EntityEvidence, EvidenceRenderInput, EvidenceTarget, TraceOptions } from "./evidence";

// ── v0.9: devclaw run-record import adapter (tolerant parse → governed task graph) ─
export { DEVCLAW_RUN_FIXTURES, RUN_IMPORT_PRINCIPAL, generateRunWrites, parseDevclawRun, runImportPermissionRules } from "./run_import";
export type { RunEvent, RunParseResult, RunShape } from "./run_import";

// ── v0.11: audit evidence package (bundle assembly + crossCheck + render) ─
export { collectPipelineEvidence } from "./evidence_bundle";
export type {
  CollectEvidenceOptions,
  CrossState,
  EventEvidence,
  EvidenceBundle,
  EvidenceRole,
  EvidenceSummary,
  EvidenceSummaryRow,
  GatherEvidenceOptions,
  GraphEventEvidence,
  ReleaseEvidence,
  RunGraphEvidence,
} from "./evidence_bundle";
export { serializeEvidenceJson, serializeEvidenceMarkdown } from "./evidence_render";

// ── v0.11: GitHub anchor adapter (injected seam + REST http impl) ──────────
export { GithubUnavailableError, githubHttpAnchors } from "./github_anchors";
export type {
  GithubAnchors,
  GithubHttpConfig,
  GithubReleaseAnchor,
  GithubTagAnchor,
  GithubWorkflowRunAnchor,
} from "./github_anchors";

// ── v0.12: regression propagation view (suspect-chain walk + first divergence) ──
// R3: suspicionScore is RISK-flavored (higher = more suspicious) — do NOT feed
// into quality-score consumers (claw-rl OutcomePrecisionFace.contractRisk)
// without inversion. See src/regression.ts header.
export { locateFirstDivergence, traceRegressionPropagation } from "./regression";
export type {
  ChainLink,
  DivergenceFinding,
  DivergenceOptions,
  DivergenceReport,
  PropagationChain,
  SuspectBasis,
  SuspectContext,
  SuspectCriterion,
  SuspectVerdict,
  TracePropagationOptions,
} from "./regression";
export type { RegressionEvidence } from "./evidence_bundle";

// ── v0.13: batch ledger import + multi-run namespaces ────────────────────
export {
  GATE_DOC_KIND,
  GATE_DOC_SLUG_MAX,
  GATE_EVENT_KIND,
  LEDGER_NAMESPACE_PREFIX,
  RAW_KEYS_LIMIT,
  SUPPORTED_SCAN_PATTERN,
  TAG_PATTERN,
  importRunLedger,
  importRunLedgerFromDir,
  listLedgerNamespaces,
  namespaceRunWrites,
  scanLedgerDir,
} from "./ledger_import";
export type {
  EntryReport,
  EntryStatus,
  GateDocNodeKind,
  ImportRunLedgerOptions,
  LedgerEntry,
  LedgerGateDoc,
  LedgerImportReport,
  LedgerNamespaceInfo,
  ScannedLedgerEntry,
} from "./ledger_import";

// ── v0.15: devclaw pipeline directory composition (ADR-004) ──────────────
export {
  GATE_DOC_PATTERN,
  GATE_EVENT_RELPATH,
  importDevclawPipeline,
  normalizeVerdict,
  normalizeVerdictText,
  parseGateDocText,
  scanDevclawPipeline,
} from "./devclaw_pipeline_import";
export type {
  DevclawAttributionReport,
  DevclawPipelineImportReport,
  DevclawPipelineScan,
  DevclawPipelineScanOptions,
  GateEventV1,
} from "./devclaw_pipeline_import";
