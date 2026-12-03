## claw-graph v0.17.0

### Added
- **`storage: "json"` — zero-dependency file backend.** New `JsonFileGraphStore` wraps `InMemoryGraphStore` and persists a versioned snapshot (`{format:"claw-graph-json", version:1, nodes, edges}`) at `<workspaceDir>/.claw-graph/graph.json`, overridable via `jsonPath`. No third-party storage dependency and no native build step (#5).
- **Commit ordering makes disk the gate.** `commit()` writes `tmp` → `rename` → then `inner.commit()`. A failed write rolls the transaction back and throws, so memory can never claim a write the disk did not keep (#5).
- **Corrupt and future snapshots are quarantined, not overwritten.** An unreadable file, unknown `format`, or unsupported `version` is moved to `<path>.corrupt-<timestamp>`, reported through the plugin logger, and the store starts empty (#5).

### Fixed
- **`storage` parsing no longer silently degrades.** The previous ternary (`sqlite ? sqlite : memory`) turned any other value — including `"json"` — into `memory`, so a durability request silently lost data on restart. Storage is now an explicit allow-list (#5).

### Known limits
- The JSON backend persists the **graph only**; the audit store remains in-memory in that mode. Use `sqlite` when durable audit is required.
- Whole-file snapshot per commit: sized for the low thousands of nodes.
