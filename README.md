# dsh-subagent-model-selection

Model selection for **DSH addressed subagent sessions** on DSH 0.4 and later.

DSH 0.4's official model picker already handles the root session and continuable subagents
(Agent Teams teammates and other continuable children), including dormant children. This
plugin fills the remaining subagent surface and exposes a small loopback API:

- **Host API** (`/dsh-subagent-model/*`): validates a route against the live LLM registry and the
  profile's `subagent-model-selection-settings` allowlist, then records the model choice.
  Continuable children are written through `ctx.subagents.selectModel` (works for both live and
  dormant children). Live non-continuable subagent sessions fall back to the Agent model facade.
- **UI**: a minimal independent right-slot picker (`conversation.input.right`) that only mounts
  for addressed subagent sessions the official `conversation.input.model` seat does not cover
  (non-continuable, live subagents). It reuses the official `modelDirectories` catalog store and
  talks to the host route for the selection. It does not copy, replace, hide or re-position the
  official picker, and it never registers the `conversation.input.model` single slot.

## Why this shape

DSH 0.4 moved model selection into shared model directories and added
`subagents.selectModel` / `subagents.selectModelByUser` for continuable children. Continuable
subagents therefore use the official picker directly. Only non-continuable live subagents
(one-shot/unknown) do not get an official picker, so the plugin provides a compact one.

## Compatibility

- DSH `>=0.4.0-rc.1 <0.5.0-0` (verified against 0.4.0-rc.1; compatible with 0.4.0-rc.2).
- Requires the `subagents` host service for durable selection. When it is unavailable, live
  children still fall back to the Agent model facade.
- `@deepseek-ai/dsh-client-ui-model-selection` (the official picker plugin) supplies the
  `modelDirectories` client service and the catalog store used by the right-slot picker.

## Host API

    GET  /dsh-subagent-model/health
    GET  /dsh-subagent-model/state?sessionId=<id>&parentSessionId=<parent>
    POST /dsh-subagent-model/select   { sessionId, parentSessionId?, provider, model, reasoningEffort? }

All routes are loopback-only.

`state` returns:

    { ok, sessionId, subagent, teammate, mode, live, name, parentSessionId, current, pending, source }

`select` returns:

    { ok, sessionId, applied: "live" | "recorded", via, current }

Selection is validated against the registered LLM providers/models and, when
`subagentModelSelection.allowedRoutes()` is enabled, the profile's delegation allowlist.
Continuable dormant children are selected durably through `subagents.selectModel` without
waking a turn. Non-continuable cold children are refused with `subagent-not-live`.

## Install

```shell
dsh plugin --profile web add dsh-subagent-model-selection
```

## Boundaries

- Target must be an addressed subagent session (`header.origin === "subagent"`); top-level
  sessions are refused.
- Route must be registered and, when the allowlist is enabled, present in it.
- The official `conversation.input.model` single slot is never registered or hidden.
- `applied: "recorded"` means the durable `model/selection` event was written for a dormant
  continuable child; it is not woken by this call.
