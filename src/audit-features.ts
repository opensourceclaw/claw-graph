// claw-graph v0.18.0 — shared feature marker for tx-staged audit stores.
//
// gate.ts and LogAuditStore reference the SAME symbol (design-review S-1):
// a string literal written in two places would drift silently, and silent
// drift here means audit entries stop riding the graph transaction — exactly
// the atomicity guarantee this feature exists for.
//
// Leaf module: both gate.ts (core) and log_store.ts (backend) may import it
// without creating a backend→core coupling. Symbol.for was rejected because
// its key string would still be a duplicated literal (design §2.2).
//
// Licensed under the Apache License, Version 2.0

export const TX_STAGED_AUDIT = "txStaged";