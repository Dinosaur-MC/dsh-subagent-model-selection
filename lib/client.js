window.__ModuleLoader__.load({
  id: "dsh-subagent-model-selection",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const NS = "subagentModelSelection";
    const ROUTE_PREFIX = "/dsh-subagent-model";
    const zh = {
      label: "子代理模型",
      placeholder: "选择模型",
      effort: "推理强度",
      defaultEffort: "默认",
      loading: "加载模型目录…",
      empty: "没有可用模型",
      error: "模型切换失败",
    };
    const en = {
      label: "Subagent model",
      placeholder: "Select model",
      effort: "Reasoning effort",
      defaultEffort: "Default",
      loading: "Loading model catalog…",
      empty: "No models available",
      error: "Model switch failed",
    };
    const inject = ["locale", "sessions", "slots", "modelDirectories"];

    function optionValue(provider, model) {
      return JSON.stringify([provider, model]);
    }

    function parseOptionValue(value) {
      try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed) && typeof parsed[0] === "string" && typeof parsed[1] === "string") return { provider: parsed[0], model: parsed[1] };
      } catch { /* invalid option */ }
      return undefined;
    }

    const selectStyle = {
      height: 28,
      maxWidth: 190,
      borderRadius: 6,
      border: "1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,.3))",
      background: "transparent",
      color: "var(--dsw-alias-label-primary, inherit)",
      fontSize: 13,
      padding: "0 6px",
      outline: "none",
    };

    function SubagentModelSeat(props) {
      const { sessionId, address, catalogState, readCatalog, t } = props;
      const translate = (key, fallback) => {
        try {
          const value = typeof t === "function" ? t(key) : undefined;
          return typeof value === "string" && value !== "" && value !== NS + "." + key ? value : fallback;
        } catch {
          return fallback;
        }
      };
      const [state, setState] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      const [error, setError] = React.useState(null);
      const catalog = React.useSyncExternalStore(
        (listener) => catalogState.subscribe(listener),
        () => catalogState.getSnapshot(),
      );
      React.useEffect(() => {
        let alive = true;
        if (typeof readCatalog === "function") {
          try { Promise.resolve(readCatalog()).catch(() => {}); } catch { /* catalog refresh failed */ }
        }
        fetch(ROUTE_PREFIX + "/state?sessionId=" + encodeURIComponent(String(sessionId)))
          .then((response) => response.json())
          .then((value) => { if (alive) setState(value); })
          .catch(() => { if (alive) setState(null); });
        return () => { alive = false; };
      }, [sessionId, readCatalog]);
      if (address === undefined || address.mode === "continuable") return null;
      if (state === null || state.ok !== true || state.subagent !== true || state.live !== true) return null;
      const groups = Array.isArray(catalog?.value?.groups) ? catalog.value.groups : [];
      const current = state.current ?? null;
      const currentKey = current === null ? "" : optionValue(current.provider, current.model);
      let currentModel;
      for (const group of groups) {
        for (const model of group.models ?? []) {
          if (group.id === current?.provider && model.id === current?.model) currentModel = model;
        }
      }
      const efforts = Array.isArray(currentModel?.reasoning?.efforts) ? currentModel.reasoning.efforts : [];
      const effectiveEffort = current?.reasoningEffort ?? currentModel?.reasoning?.defaultEffort ?? "";
      const submit = async (selection) => {
        setBusy(true);
        setError(null);
        try {
          const response = await fetch(ROUTE_PREFIX + "/select", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              sessionId: String(sessionId),
              provider: selection.provider,
              model: selection.model,
              ...selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort },
            }),
          });
          let payload = null;
          try { payload = await response.json(); } catch { payload = null; }
          if (!response.ok || payload === null || payload.ok !== true) {
            throw new Error((payload && payload.error) || ("HTTP " + response.status));
          }
          setState((previous) => ({ ...(previous ?? {}), current: payload.current ?? selection }));
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure));
        } finally {
          setBusy(false);
        }
      };
      const onSelectModel = (event) => {
        const parsed = parseOptionValue(event.target.value);
        if (parsed === undefined) return;
        let model;
        for (const group of groups) {
          for (const candidate of group.models ?? []) {
            if (group.id === parsed.provider && candidate.id === parsed.model) model = candidate;
          }
        }
        const reasoningEffort = model?.reasoning?.defaultEffort;
        void submit({
          provider: parsed.provider,
          model: parsed.model,
          ...reasoningEffort === undefined ? {} : { reasoningEffort },
        });
      };
      const onSelectEffort = (event) => {
        if (current === null) return;
        const effort = event.target.value;
        void submit({
          provider: current.provider,
          model: current.model,
          ...effort === "" ? {} : { reasoningEffort: effort },
        });
      };
      if (groups.length === 0) {
        const status = catalog?.status === "error" ? error ?? translate("error", "Model switch failed") : translate("loading", "Loading model catalog…");
        return h("span", { style: { fontSize: 12, color: "var(--dsw-alias-label-tertiary, inherit)" } }, status);
      }
      return h("div", { style: { display: "flex", alignItems: "center", gap: 4, minWidth: 0 } },
        h("select", {
          "aria-label": translate("label", "Subagent model"),
          title: translate("label", "Subagent model"),
          value: currentKey,
          disabled: busy,
          onChange: onSelectModel,
          style: selectStyle,
        }, [
          h("option", { key: "__placeholder", value: "", disabled: true }, translate("placeholder", "Select model")),
          ...groups.flatMap((group) => h("optgroup", {
            key: "group:" + group.id,
            label: group.id === "deepseek-account" ? translate("provider.account", "DeepSeek Account") : group.name,
          }, (group.models ?? []).map((model) => h("option", {
            key: group.id + "/" + model.id,
            value: optionValue(group.id, model.id),
          }, model.name)))),
        ]),
        current !== null && efforts.length > 0 ? h("select", {
          "aria-label": translate("effort", "Reasoning effort"),
          title: translate("effort", "Reasoning effort"),
          value: effectiveEffort,
          disabled: busy,
          onChange: onSelectEffort,
          style: { ...selectStyle, maxWidth: 110 },
        }, [
          currentModel?.reasoning?.defaultEffort === undefined ? h("option", { key: "__default", value: "" }, translate("defaultEffort", "Default")) : null,
          ...efforts.map((effort) => h("option", { key: effort.id, value: effort.id }, effort.name ?? effort.id)),
        ]) : null,
        error === null ? null : h("span", {
          role: "alert",
          title: error,
          style: { fontSize: 12, color: "var(--dsw-alias-label-danger, #d33)", maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
        }, translate("error", "Model switch failed")),
      );
    }

    function apply(ctx) {
      if (typeof ctx.effect === "function" && ctx.locale !== undefined) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-subagent-model-selection: dictionaries");
      } else if (ctx.locale !== undefined) {
        ctx.locale.register(NS, { zh, en });
      }
      ctx.inject(["slots", "modelDirectories", "sessions", "locale"], (scope) => {
        const models = scope.modelDirectories;
        const sessions = scope.sessions;
        const catalogState = models.catalogState;
        if (catalogState === undefined) return;
        const readCatalog = typeof models.readCatalog === "function"
          ? () => models.readCatalog()
          : typeof models.refreshCatalog === "function"
            ? () => models.refreshCatalog()
            : undefined;
        scope.slots.inject("conversation.input.right", () => scope.slots.register({
          name: "conversation.input.right",
          id: "subagent-model-selection",
          order: 100,
          locale: NS,
          inject: (sessionId) => {
            const address = sessions.subagentAddress?.(sessionId);
            if (address === undefined || address.mode === "continuable") return {};
            return { sessionId, address, catalogState, readCatalog };
          },
        }, SubagentModelSeat));
      });
    }

    return { inject, apply };
  },
});
