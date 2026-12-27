# E · Proposed implementation roadmap

**Proposal only. Await approval before changing behavior.** Preserve the current plans, role checks, connection types, test case versions, import paths and release evidence. A registry entry must never grant permission to execute.

## Decision

| Approach | Benefit | Main risk | Recommendation |
|---|---|---|---|
| Collapse everything into one grammar | Central parser surface | Replacing ordered matching, chat analysis and provider checks together changes saved cases and loses nuanced behavior | Defer |
| Keep separate registries and manually reconcile | Small initial code change | The same comparator, alias or adapter can diverge again | Use the audit as a temporary baseline only |
| Shared capability definitions with composed, versioned recognizers and adapter policies | Preserves specialist parsers while centralizing meaning, validation, documentation and tests | Needs explicit ownership, ordering, versioning and drift checks | **Recommended** |

A business channel describes where the user journey occurs. It can supply context and narrow a provider-specific interpretation. The operation, target, evidence and validation policy should decide what actually runs. Keep existing strict, explicit, legacy and chat recognizers as compatibility frontends. Require a visible decision on disagreement. Do not silently broaden permissions or reinterpret old tests.

### Proposed record and lifecycle

* Record a stable ID, schema version, authoring surface, canonical examples and negative examples, parameter types, aliases, matcher priority, input domain, intended operation, comparison mode, evidence kind, adapter requirements, connection predicates, allowed targets, preconditions, side effects, retry policy and lifecycle state. Include structured-only and runtime-only records. Label deprecated input separately from unsupported semantics.
* Example definition in words — browser.text.contains takes a locator and nonempty literal, needs rendered text, records a substring comparison and requires a browser origin. The old explicit exact mapping remains in its historical version until reviewed. mail.reply.contains needs an observed mailbox reply. It cannot share the browser comparator without explicitly preserving its normalization and subject rules.
* Pipeline — retain original cells and channel, resolve environment references without exposing secrets, recognize typed candidate actions and outcomes, detect conflicts, choose adapters, compute dependencies, validate prerequisites, freeze a versioned plan and evidence contract, then recheck authorization and dynamic state before execution. Record rule ID, version, source span, transformations, comparator, rejected alternatives and repair instructions.
* Keep provider endpoints, account routing, supported evidence, selector strategies and business policy in modules with validated configuration. A new provider supplies capabilities through that contract. No tenant-specific parser branches, embedded credentials, production IDs or client fixture tables.
* Errors should distinguish missing facts, ambiguous semantics, unsupported operation, unavailable connection, missing evidence, invalid variable and authorization failure. Example — “Expected Output line 2 asks for a checked state. This version only checks visibility and text. Choose an observable result or request checked-state support.” Do not silently substitute text.

## Package 0 · Freeze the baseline

**Objective and components.** Capture current behavior in conversion tests, workbook import, library preparation, auth detection, plan serialization and adapter preflight.

**Changes and dependencies.** After audit approval, turn the synthetic examples and negative probes into deterministic fixtures with explicit mode, expected operation, locator, comparator, profile, connections, disposition and diagnostic. Test the source and built entry points. No production dependency or routing changes.

**Compatibility and risks.** Preserve current output, including known defects as explicitly marked observations rather than approved behavior. Do not snapshot credentials, IDs, deadlines or developer environments.

**Acceptance and verification.** Reproduce all fixture classifications in isolated test environments. Record changes in an exception manifest. Prove zero AI/network use, no mutations and no silent differences in handler registration. Include G34, G38, T42, E6, C13, S22 and D4 as mandatory negative or boundary controls.

## Package 1 · Define capabilities and authoring metadata

**Objective and components.** Create shared types for conversion schemas, strict/explicit/legacy patterns, matching, chat contracts, optional API rules and the existing shared workspace.

**Changes and dependencies.** Depends on 0. Add immutable capability records and recognizer references. Preserve current algorithms and parser ordering. Represent “accepted input”, “preparable”, “executable” and “observable” separately. Give each alias a version, scope and examples.

**Compatibility and risks.** Never include worker-only dependencies or secrets in the client-facing manifest. Regex overlap and dual definitions can produce duplicate matches.

**Acceptance and verification.** Each union variant and documented command has one owner or explicit internal-only marking. Validate uniqueness, references, precedence, launch conditions and negative examples. Compare generated metadata against the 56 original rows and all 21 categories.

## Package 2 · Resolve operations independently of labels

**Objective and components.** Align H, S, D, X, C and assertion compilation without losing the original source or channel.

**Changes and dependencies.** Depends on 1. Run a read-only parallel comparison of current and proposed interpretation in controlled tests. Prefer exact declared operations. Use channel as supporting evidence for ambiguous intent. Preserve message family, locator strategy, exactness, option value semantics, dependency ordering and timestamps. Treat unknown or lossy mappings as review decisions. Do not invoke AI to repair missing authorization, unsupported capabilities or absent facts.

**Compatibility and risks.** Pin existing case versions to their original grammar. Do not reinterpret URL contains, checked, click, labelled fill, social DM or mail recipient intent silently. Provide a versioned opt-in with a human-readable preview of differences.

**Acceptance and verification.** Canonical browser inputs with only a business label change retain meaning or produce an explicit conflict. No false checked-state success. No mode-dependent comparator change without an approved migration. Diff plans for M, N, F controls and every high-risk finding in D. No AI invocation for a complete deterministic case.

## Package 3 · Align preparation, adapters and connections

**Objective and components.** Align V, P, A, R, project environment, browser account, mail, optional Zendesk validation and conversation readiness.

**Changes and dependencies.** Depends on 1–2. Compute required and alternative connections from resolved operations. Keep all seven current connection IDs. Distinguish browser state, OAuth, SMTP/IMAP, native metadata and evaluation services. Model reply retrieval, ticket correlation, source dependencies and separate optional evidence. Validate capability availability before readiness and again at execution. Keep authorization independent and fail closed.

**Compatibility and risks.** Preserve exported plan v4 and current restrictions with an additive dependency summary until consumers can negotiate versions. Do not automatically allow external assertions or WebRTC. Guard against sending real messages twice, overprompting for Gmail and silently dropping optional checks.

**Acceptance and verification.** Every runnable operation has a handler, declared evidence and validated prerequisites. E6 reports the missing wait. T42 identifies unsupported library handling precisely. S22 identifies the unavailable metadata source. Mixed Gmail and SMTP cases report actual dependencies. Test disconnected, expired, forbidden, wrong origin and missing prior case with local fakes. Verify no side effect during prepare.

## Package 4 · Publish synchronized QA documentation and editor guidance

**Objective and components.** Align Golden workbook, upload preview, case library, chat editor, validation controls, frontend reference and clarification messages.

**Changes and dependencies.** Depends on 1 and approved route metadata from 2–3. Generate the frontend reference and workbook registry from the same versioned manifest. Include filters for operation, provider, execution method and authoring surface, copyable examples, missing connections and quick fixes. Keep Chat Builder configurations distinct from Excel text. Include the registry version in exported evidence.

**Compatibility and risks.** Preserve existing worksheets, exclusions, header aliases, edits and structured metadata. Never add new required columns implicitly. Avoid templates that upload their own reference rows.

**Acceptance and verification.** Generated docs and examples pass the real importer and deterministic preparation. Compare all documented examples with actual plans, including negative examples. CI rejects stale documentation, missing handlers and unsupported verbs described as runnable. Test workbook reimport, accessibility and data masking.

## Package 5 · Controlled rollout and provider extensions

**Objective and components.** Validate the compatible resolver across direct workbench, queue, CLI, reports and future adapters.

**Changes and dependencies.** Depends on 0–4 plus explicit rollout authorization. Pilot only approved test projects. Report readiness deltas, false-ready rates, connection mismatches, clarification rates, preparation latency and AI usage by version. Require adapter conformance before a provider becomes selectable. Keep evaluation opt-in and budgeted.

**Compatibility and risks.** Retain old reads and rollback by version. Invalidate incompatible cached plans. Never replay a side-effecting action to compare two engines. Treat mismatched outcomes and exposure of sensitive data as release blockers.

**Acceptance and verification.** Run synthetic local browser, mail-sink, fake API and chat scenarios under separate execution authorization. Confirm evidence parity, masking, denial paths, replay protection and rollback. Require zero unexplained differences on preserved cases, explicit approval for semantic changes, and signed QA review before promotion.
