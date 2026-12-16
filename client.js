window.__ModuleLoader__.load({
  id: "@lks347/dsh-oauth",
  factory(require) {
    const React = require("react");
    const h = React.createElement;

    /** Two-word copy switch that does not depend on a locale service. */
    function t(zh, en) {
      const lang = (document.documentElement.lang || navigator.language || "").toLowerCase();
      return lang.startsWith("zh") ? zh : en;
    }

    function request(path, body) {
      return fetch("/oauth/api/" + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body || {}),
      }).then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || ("HTTP " + response.status));
        return data;
      });
    }

    const number = (value) => typeof value === "number" ? value.toLocaleString() : (value === undefined || value === null ? "—" : String(value));

    function describe(change) {
      if (change.field === "contextWindow") return [t("上下文", "Context"), number(change.before), number(change.after)];
      if (change.field === "maxTokens") return [t("输出上限", "Max output"), number(change.before), number(change.after)];
      if (change.field === "input") return [t("输入类型", "Input"), change.before || "—", (change.after || []).join(" + ")];
      if (change.field === "reasoningEfforts") {
        const levels = change.after && typeof change.after === "object" ? Object.keys(change.after) : [];
        return [t("思考档位", "Thinking"), change.before || "—", levels.join(" / ") || "—"];
      }
      if (change.field === "name") return [t("名称", "Name"), change.before, change.after];
      return [change.field, change.before, change.after];
    }

    function sourceLabel(kind) {
      if (kind === "endpoint") return t("接口目录", "Endpoint");
      if (kind === "catalog") return t("已装目录", "Installed catalog");
      if (kind === "models.dev") return t("公共目录", "Public directory");
      if (kind === "guess") return t("推测", "Inferred");
      return t("来源未知", "Unknown");
    }

    const styles = ".dsh-oauth-cap{display:flex;flex-direction:column;gap:8px;margin:10px 0;padding:10px 12px;border:1px solid var(--dsh-border,rgba(127,127,127,.25));border-radius:10px;background:var(--dsh-surface-2,rgba(127,127,127,.06));font-size:13px;line-height:1.5}"
      + ".dsh-oauth-cap-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}"
      + ".dsh-oauth-cap-title{font-weight:600}"
      + ".dsh-oauth-cap-badge{font-size:12px;opacity:.75}"
      + ".dsh-oauth-cap-spacer{flex:1}"
      + ".dsh-oauth-cap button{cursor:pointer;font:inherit;font-size:12px;padding:3px 10px;border-radius:8px;border:1px solid var(--dsh-border,rgba(127,127,127,.35));background:transparent;color:inherit}"
      + ".dsh-oauth-cap button[disabled]{opacity:.5;cursor:default}"
      + ".dsh-oauth-cap button.primary{background:var(--dsh-accent,#3b82f6);border-color:transparent;color:#fff}"
      + ".dsh-oauth-cap-model{border-top:1px dashed var(--dsh-border,rgba(127,127,127,.25));padding-top:6px;margin-top:2px}"
      + ".dsh-oauth-cap-model-id{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;opacity:.9}"
      + ".dsh-oauth-cap-change{display:flex;gap:6px;font-size:12px;opacity:.9}"
      + ".dsh-oauth-cap-change b{font-weight:600;opacity:.75}"
      + ".dsh-oauth-cap-src{font-size:11px;opacity:.6}"
      + ".dsh-oauth-cap-note{font-size:12px;opacity:.7}"
      + ".dsh-oauth-cap-err{font-size:12px;color:#e5484d}";

    /** One settings-models provider card extension: pull and fill model parameters. */
    function CapabilityPull(props) {
      const route = props && props.provider ? props.provider : {};
      const id = typeof route.provider === "string" ? route.provider : "";
      const [state, setState] = React.useState({ status: "idle" });
      const [plan, setPlan] = React.useState(null);

      // A draft card ("添加模型提供商") is not a saved route yet; pulling there
      // would write a profile the user never created.
      if (!id || props.configured !== true) return null;

      const run = async (mode) => {
        setState({ status: "loading", mode });
        try {
          const body = { provider: id, mode: "fill", includeThirdParty: true, includeGuesses: true };
          const result = mode === "apply" ? await request("capabilities/apply", body) : await request("capabilities/plan", body);
          setPlan(result);
          setState({ status: "ready", applied: mode === "apply" ? (result.written || 0) : 0 });
        } catch (error) {
          setState({ status: "error", message: error && error.message ? error.message : String(error) });
        }
      };

      const changes = plan && Array.isArray(plan.changes) ? plan.changes : [];
      const grouped = [];
      for (const change of changes) {
        let group = grouped.find((entry) => entry.id === change.id);
        if (!group) { group = { id: change.id, changes: [] }; grouped.push(group); }
        group.changes.push(change);
      }
      const warnings = plan && Array.isArray(plan.warnings) ? plan.warnings : [];
      const sources = plan && plan.bySource ? Object.entries(plan.bySource) : [];

      return h("div", { className: "dsh-oauth-cap" },
        h("div", { className: "dsh-oauth-cap-head" },
          h("span", { className: "dsh-oauth-cap-title" }, t("模型参数", "Model parameters")),
          h("span", { className: "dsh-oauth-cap-badge" },
            state.status === "loading" ? t("读取中…", "Reading…")
              : plan ? t("可补全 " + changes.length + " 项", changes.length + " fillable")
                : t("从接口、目录与公共目录补全", "Fill from endpoint, catalog and public directory")),
          h("span", { className: "dsh-oauth-cap-spacer" }),
          h("button", {
            type: "button",
            disabled: state.status === "loading",
            onClick: () => run("plan"),
          }, t("预览", "Preview")),
          h("button", {
            type: "button",
            className: "primary",
            disabled: state.status === "loading" || (plan !== null && changes.length === 0),
            onClick: () => run("apply"),
          }, t("补全", "Fill")),
        ),
        state.status === "error"
          ? h("div", { className: "dsh-oauth-cap-err" }, state.message)
          : null,
        state.status === "ready" && state.applied > 0
          ? h("div", { className: "dsh-oauth-cap-note" }, t("已写入 " + state.applied + " 项，模型页会自动刷新。", "Wrote " + state.applied + " values; the page refreshes itself."))
          : null,
        plan !== null && changes.length === 0 && state.status === "ready"
          ? h("div", { className: "dsh-oauth-cap-note" }, t("当前配置已是最新，没有可补全的字段。", "Nothing to fill: this route already declares everything found."))
          : null,
        grouped.length > 0 && state.applied !== undefined && state.applied > 0
          ? null
          : grouped.map((group) => h("div", { key: group.id, className: "dsh-oauth-cap-model" },
            h("div", { className: "dsh-oauth-cap-model-id" }, group.id),
            group.changes.map((change, index) => {
              const parts = describe(change);
              return h("div", { key: index, className: "dsh-oauth-cap-change" },
                h("b", null, parts[0]),
                h("span", null, (parts[1] === undefined ? "—" : String(parts[1])) + " → " + String(parts[2])),
                h("span", { className: "dsh-oauth-cap-src" }, sourceLabel(change.source)),
              );
            }),
          )),
        sources.length > 0
          ? h("div", { className: "dsh-oauth-cap-note" },
            sources.map((entry) => sourceLabel(entry[0]) + " " + entry[1]).join(" · "))
          : null,
        warnings.length > 0
          ? h("div", { className: "dsh-oauth-cap-note" }, warnings.join("；"))
          : null,
      );
    }

    /** Settings-models footer entry: fill every declared route at once. */
    function CapabilityFooter() {
      const [state, setState] = React.useState({ status: "idle" });
      const run = async () => {
        setState({ status: "loading" });
        try {
          const result = await request("capabilities/fill-all", { includeThirdParty: true });
          setState({ status: "done", written: result.written || 0, routes: Array.isArray(result.routes) ? result.routes.length : 0 });
        } catch (error) {
          setState({ status: "error", message: error && error.message ? error.message : String(error) });
        }
      };
      return h("div", { className: "dsh-oauth-cap" },
        h("div", { className: "dsh-oauth-cap-head" },
          h("span", { className: "dsh-oauth-cap-title" }, "dsh-oauth"),
          h("span", { className: "dsh-oauth-cap-badge" },
            state.status === "done" ? t("已补全 " + state.written + " 项 / " + state.routes + " 个路由", "Filled " + state.written + " values across " + state.routes + " routes")
              : t("统一补全所有已声明路由的模型参数", "Fill model parameters for every declared route")),
          h("span", { className: "dsh-oauth-cap-spacer" }),
          h("button", { type: "button", disabled: state.status === "loading", onClick: run }, t("全部补全", "Fill all")),
          h("a", { href: "/oauth/", target: "_blank", rel: "noreferrer", className: "dsh-oauth-cap-src" }, t("打开 OAuth 面板", "Open OAuth panel")),
        ),
        state.status === "error" ? h("div", { className: "dsh-oauth-cap-err" }, state.message) : null,
      );
    }

    function OAuthSection() {
      return h("iframe", {
        src: "/oauth/",
        title: "OAuth",
        style: {
          width: "100%",
          height: "calc(100vh - 120px)",
          minHeight: "640px",
          border: 0,
          background: "#151517",
          borderRadius: "12px",
        },
      });
    }

    /** Inject the card styles once per page. */
    function installStyles() {
      if (typeof document === "undefined" || !document.head) return;
      if (document.getElementById("dsh-oauth-cap-styles")) return;
      const style = document.createElement("style");
      style.id = "dsh-oauth-cap-styles";
      style.textContent = styles;
      document.head.appendChild(style);
    }

    return {
      inject: ["slots"],
      apply(ctx) {
        ctx.slots.inject("settings.section", () => ctx.slots.register({
          name: "settings.section",
          id: "oauth",
          order: 40,
          label: "OAuth",
        }, OAuthSection));

        // The Models page seats are optional: a harness that does not declare
        // them keeps the panel and simply never calls these callbacks.
        try {
          try { installStyles(); } catch (error) { console.warn("[dsh-oauth] styles unavailable:", error); }
          ctx.slots.inject("settings.models.provider-card", () => {
            try {
              return ctx.slots.register({
                name: "settings.models.provider-card",
                key: "llm-pi-ai",
              }, CapabilityPull);
            } catch (error) {
              console.warn("[dsh-oauth] provider-card seat unavailable:", error);
              return () => {};
            }
          });
          ctx.slots.inject("settings.models.footer", () => {
            try {
              return ctx.slots.register({
                name: "settings.models.footer",
                id: "dsh-oauth-capabilities",
                order: 100,
              }, CapabilityFooter);
            } catch (error) {
              console.warn("[dsh-oauth] models footer seat unavailable:", error);
              return () => {};
            }
          });
        } catch (error) {
          console.warn("[dsh-oauth] models page seats unavailable:", error);
        }
      },
    };
  },
});
