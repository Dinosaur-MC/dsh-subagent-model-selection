# Changelog

All notable changes to this project are documented here.

## [0.2.0] - 2026-12-29

### Changed

- Renamed the project, package, plugin id and route prefix from
  `dsh-agent-team-model-selection` / `/dsh-teammate-model` to
  `dsh-subagent-model-selection` / `/dsh-subagent-model`.
- Upgraded to DSH 0.4 (`engines.dsh: >=0.4.0-rc.1 <0.5.0-0`): host selection of
  continuable subagents now uses `ctx.subagents.selectModel` with user authority,
  session inspection uses `ctx.sessionQuery.observeSession`, projections use
  `sessionProjections.getProjections`, and the allowlist reads
  `subagentModelSelection.allowedRoutes()` (`undefined` when disabled).
- Removed the obsolete agentTeams membership probing and local preference store.
  Durable `model/selection` events written by `subagents.selectModel` are the
  source of truth; dormant continuable children are supported natively.
- Replaced the copied official client bundle with a minimal independent
  right-slot picker that reuses the official `modelDirectories` catalog store.
  It only mounts for non-continuable live subagents, because the official DSH
  0.4 `conversation.input.model` picker now handles root and continuable
  subagent sessions.
- Localized the picker labels (Chinese and English).

### Tests

- Reworked host and client tests around the DSH 0.4 service contracts.

## [0.1.1] - 2026-11-14

### Fixed

- Restore the right-slot teammate model picker on DSH 0.2.2-rc.3. rc3 removed
  `useAnchoredPosition` from the client primitives; the adapted selector now
  measures its trigger and menu locally when that hook is unavailable.
- Keep the seat in `conversation.input.right`; the official
  `conversation.input.model` picker and main-session behavior are unchanged.

### Tests

- 13 tests passing, including the anchoring fallback and right-slot
  registration regression checks.

## [0.1.0] - 2026-11-08

### Added

- Host API for validating and applying a model route to an addressed
  subagent/teammate session.
- Per-session durable preference, replayed when a dormant teammate activates.
- Right-slot UI using the official `ModelSelect` catalog and styling.
