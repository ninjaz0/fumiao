import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ApiError } from "../workspace-api";
import { api } from "./api";
import { SkillEditorCard } from "./SkillEditorCard";
import type { Member } from "./state";

type ApiToken = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  rate_limit_rpm: number;
  expires_at: number | null;
  revoked_at: number | null;
  last_used_at: number | null;
  created_at: number;
  creator: string;
};

type AgentPolicy = "plan_only" | "propose_and_confirm" | "auto_within_budget";

const SCOPE_LABELS: Record<string, string> = {
  "canvas:read": "读取画布",
  "canvas:propose": "历史提案权限",
  "canvas:write": "修改画布/导出",
  "job:submit": "提交扣费生成任务",
  "job:read": "查询任务状态",
  "asset:read": "读取资产",
  "asset:write": "上传资产",
  "pack:read": "读取历史素材包",
  "skill:read": "读取工作区技能",
  "skill:write": "编辑工作区技能",
  "mcp:use": "连接 MCP Server",
};

const cardStyle = {
  minWidth: 0,
  maxWidth: "100%",
  boxSizing: "border-box" as const,
  overflow: "hidden" as const,
};

const codeBlockStyle = {
  maxWidth: "100%",
  boxSizing: "border-box" as const,
  overflowX: "auto" as const,
  whiteSpace: "pre-wrap" as const,
  wordBreak: "break-all" as const,
  fontSize: 12,
  padding: 10,
  borderRadius: 8,
  background: "rgba(128,128,128,0.12)",
  margin: "6px 0",
  // One tap selects the whole value, for copying by hand.
  userSelect: "all" as const,
  WebkitUserSelect: "all" as const,
};

/**
 * A value with its copy button. Success is reported only once the clipboard
 * has taken the text. Plain-HTTP pages have no clipboard API and a browser may
 * refuse the write, so the value is then selected for copying by hand.
 */
function CopyableCode({
  text,
  label,
  copied,
  notify,
}: {
  text: string;
  label: string;
  copied: string;
  notify: (msg: string) => void;
}) {
  const code = useRef<HTMLPreElement>(null);
  const [manual, setManual] = useState(false);
  const copy = async () => {
    setManual(false);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(text);
      notify(copied);
    } catch {
      const selection = getSelection();
      if (code.current && selection) {
        const range = document.createRange();
        range.selectNodeContents(code.current);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setManual(true);
    }
  };
  return (
    <>
      <pre ref={code} style={codeBlockStyle}>
        {text}
      </pre>
      <button type="button" className="secondary" onClick={() => void copy()}>
        {label}
      </button>
      {manual && (
        <p
          className="console-description"
          role="status"
          style={{ marginTop: 6, fontSize: 12, overflowWrap: "anywhere" }}
        >
          浏览器未允许自动复制，已选中上方内容，请按 Ctrl+C（Mac 为 ⌘C）或长按手动复制。
        </p>
      )}
    </>
  );
}

export function SettingsApiTokens({
  workspace,
  viewer,
  canEditPolicy,
  notify,
}: {
  workspace: number;
  viewer: Pick<Member, "name" | "role">;
  canEditPolicy: boolean;
  notify: (msg: string) => void;
}) {
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [availableScopes, setAvailableScopes] = useState<string[]>(
    Object.keys(SCOPE_LABELS),
  );
  const [policy, setPolicy] = useState<AgentPolicy>("plan_only");
  const [hasActiveCapBudget, setHasActiveCapBudget] = useState(false);
  const [name, setName] = useState("Claude Code / Cursor MCP");
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    "canvas:read",
    "pack:read",
    "job:read",
    "mcp:use",
  ]);
  const [rpm, setRpm] = useState(120);
  const [createdSecret, setCreatedSecret] = useState<{ id: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The token whose revocation is being confirmed in its own row.
  const [revoking, setRevoking] = useState<{
    id: string;
    pending: boolean;
    error: string;
  } | null>(null);
  const revokeIds = useId();
  const rows = useRef(new Map<string, HTMLDivElement>());
  const revokeButtons = useRef(new Map<string, HTMLButtonElement>());
  const refocus = useRef<{ id: string; on: "row" | "button" } | null>(null);
  const mounted = useRef(false);
  const loadRevision = useRef(0);

  const load = useCallback(async () => {
    const version = ++loadRevision.current;
    setError("");
    try {
      const [tRes, pRes] = (await Promise.all([
        api(String(workspace), "/api/tokens"),
        api(String(workspace), "/api/workspace/agent-policy"),
      ])) as [
        { tokens?: ApiToken[]; available_scopes?: string[] },
        { execution_policy?: AgentPolicy; has_active_cap_budget?: boolean },
      ];
      if (loadRevision.current !== version) return;
      const list = tRes.tokens || [];
      setTokens(list);
      setCreatedSecret((secret) =>
        secret && list.some((t) => t.id === secret.id && t.revoked_at) ? null : secret,
      );
      if (Array.isArray(tRes.available_scopes)) {
        setAvailableScopes(tRes.available_scopes);
      }
      if (pRes.execution_policy) setPolicy(pRes.execution_policy);
      setHasActiveCapBudget(Boolean(pRes.has_active_cap_budget));
    } catch (e) {
      if (loadRevision.current === version) setError((e as Error).message);
    }
  }, [workspace]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      ++loadRevision.current;
    };
  }, [load]);

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const createToken = async () => {
    setBusy(true);
    setError("");
    try {
      const res = (await api(String(workspace), "/api/tokens", {
        name: name.trim(),
        scopes: selectedScopes,
        rate_limit_rpm: rpm,
      })) as { id: string; token: string };
      if (!mounted.current) return;
      setCreatedSecret({ id: res.id, token: res.token });
      notify("已签发工作区 Scoped API Token（请立即复制保存）");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Closing the confirmation hands focus back to its 吊销 button; a finished
  // revocation moves it to the row, which now reads 已吊销.
  useLayoutEffect(() => {
    const target = refocus.current;
    if (!target) return;
    refocus.current = null;
    (target.on === "row"
      ? rows.current.get(target.id)
      : revokeButtons.current.get(target.id)
    )?.focus();
  }, [revoking, tokens]);

  const cancelRevoke = () => {
    if (!revoking || revoking.pending) return;
    refocus.current = { id: revoking.id, on: "button" };
    setRevoking(null);
  };

  // Revoking twice is harmless (the server keeps the first time), so a failed
  // attempt can simply be retried from the same row.
  const revokeToken = async (id: string) => {
    if (revoking?.pending) return;
    setRevoking({ id, pending: true, error: "" });
    try {
      await api(String(workspace), `/api/tokens/${id}`, undefined, "DELETE");
    } catch (e) {
      setRevoking({
        id,
        pending: false,
        error:
          e instanceof ApiError
            ? `未能吊销：${e.message}`
            : "网络异常，未能确认吊销结果，请重试",
      });
      return;
    }
    if (!mounted.current) return;
    const now = Math.floor(Date.now() / 1000);
    if (rows.current.get(id)?.contains(document.activeElement))
      refocus.current = { id, on: "row" };
    setCreatedSecret((secret) => secret?.id === id ? null : secret);
    setTokens((list) =>
      list.map((t) => (t.id === id ? { ...t, revoked_at: t.revoked_at ?? now } : t)),
    );
    setRevoking(null);
    notify("已吊销该 API 令牌");
    await load();
  };

  const savePolicy = async (next: AgentPolicy) => {
    setBusy(true);
    setError("");
    try {
      const res = (await api(
        String(workspace),
        "/api/workspace/agent-policy",
        { execution_policy: next },
        "PUT",
      )) as { execution_policy: AgentPolicy };
      if (!mounted.current) return;
      setPolicy(res.execution_policy);
      notify("已更新工作区 Agent 安全执行策略");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const origin =
    typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        fumiao: {
          type: "http",
          url: `${origin}/api/mcp`,
          headers: {
            Authorization: `Bearer ${createdSecret?.token || "<YOUR_FMK_TOKEN>"}`,
          },
        },
      },
    },
    null,
    2,
  );

  return (
    <div
      className="settings-section"
      style={{ minWidth: 0, maxWidth: "100%", boxSizing: "border-box" }}
    >
      <h2>API 与 MCP 接入</h2>
      <p
        className="console-description"
        style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
      >
        签发工作区隔离的 Scoped API Token，将弗淼接入 Claude Code、Cursor 或自研自动化流水线。
        {" "}
        <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer">
          查看 OpenAPI 3.1 规范
        </a>
      </p>

      {error && (
        <p className="error" role="alert" style={{ overflowWrap: "anywhere" }}>
          {error}
        </p>
      )}

      <div className="ledger-card" style={cardStyle}>
        <h3>Agent 安全执行开关（防误烧费）</h3>
        <p className="console-description">
          这项策略控制外部工具提交付费生成任务的权限。使用画布 AI 创作助手时，视频报价会显示在对话中，由发起人确认生成。
        </p>
        <select
          aria-label="Agent 执行安全策略"
          disabled={busy || !canEditPolicy}
          value={policy}
          style={{ width: "100%", maxWidth: "100%", boxSizing: "border-box" }}
          onChange={(e) => void savePolicy(e.target.value as AgentPolicy)}
        >
          <option value="plan_only">只建图不烧费（推荐）</option>
          <option value="propose_and_confirm">仅执行历史已批准的提案</option>
          <option value="auto_within_budget">预算硬上限内自动执行</option>
        </select>
        {!hasActiveCapBudget && (
          <p className="console-description" style={{ marginTop: 6, fontSize: 12 }}>
            提示：如需切换为「预算硬上限内自动执行」，请先在「预算控制」中启用工作区硬上限预算策略。
          </p>
        )}
      </div>

      <div className="ledger-card" style={cardStyle}>
        <h3>签发工作区 API Token</h3>
        <div
          className="form-grid"
          style={{ display: "grid", gap: 10, minWidth: 0, maxWidth: "100%" }}
        >
          <label style={{ display: "grid", gap: 4, minWidth: 0 }}>
            名称
            <input
              value={name}
              maxLength={80}
              style={{ width: "100%", maxWidth: "100%", boxSizing: "border-box" }}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label style={{ display: "grid", gap: 4, minWidth: 0 }}>
            每分钟速率限制 (RPM)
            <input
              type="number"
              min={1}
              max={6000}
              value={rpm}
              style={{ width: "100%", maxWidth: "100%", boxSizing: "border-box" }}
              onChange={(e) => setRpm(Number(e.target.value) || 120)}
            />
          </label>
          <div style={{ minWidth: 0 }}>
            <strong>权限范围 (Scopes)</strong>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                marginTop: 6,
                maxWidth: "100%",
              }}
            >
              {availableScopes.map((s) => (
                <label
                  key={s}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    fontSize: 12,
                    maxWidth: "100%",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selectedScopes.includes(s)}
                    onChange={() => toggleScope(s)}
                  />
                  <span>{SCOPE_LABELS[s] || s}</span>
                </label>
              ))}
            </div>
          </div>
          <button
            type="button"
            className="primary"
            disabled={busy || !name.trim() || !selectedScopes.length}
            style={{ width: "100%", maxWidth: "100%", boxSizing: "border-box" }}
            onClick={() => void createToken()}
          >
            {busy ? "签发中…" : "生成 Scoped API Token"}
          </button>
        </div>

        {createdSecret && (
          <div
            style={{
              marginTop: 12,
              padding: 10,
              borderRadius: 8,
              background: "rgba(34,197,94,0.12)",
              maxWidth: "100%",
              boxSizing: "border-box",
              overflow: "hidden",
            }}
          >
            <strong>新 Token（仅显示一次，请妥善保管）：</strong>
            <CopyableCode
              key={createdSecret.id}
              text={createdSecret.token}
              label="复制 Token"
              copied="已复制 Token"
              notify={notify}
            />
          </div>
        )}
      </div>

      <div className="ledger-card" style={cardStyle}>
        <h3>MCP Server 连接配置（Claude Code / Cursor）</h3>
        <CopyableCode
          key={mcpSnippet}
          text={mcpSnippet}
          label="一键复制 MCP JSON"
          copied="已复制 MCP 配置 JSON"
          notify={notify}
        />
      </div>

      <div className="ledger-card" style={cardStyle}>
        <h3>已签发 Token ({tokens.length})</h3>
        {tokens.length === 0 ? (
          <p className="console-description">当前工作区暂无 API Token。</p>
        ) : (
          <div style={{ display: "grid", gap: 8, minWidth: 0 }}>
            {tokens.map((t) => (
              <div
                key={t.id}
                ref={(row) => {
                  if (row) rows.current.set(t.id, row);
                  else rows.current.delete(t.id);
                }}
                tabIndex={-1}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid rgba(128,128,128,0.22)",
                  minWidth: 0,
                  maxWidth: "100%",
                  boxSizing: "border-box",
                }}
              >
                <div style={{ flex: "1 1 200px", minWidth: 0, overflowWrap: "anywhere" }}>
                  <strong style={{ wordBreak: "break-word" }}>
                    {t.name} <code>{t.prefix}…</code>
                  </strong>
                  <div
                    style={{
                      fontSize: 12,
                      opacity: 0.75,
                      overflowWrap: "anywhere",
                      wordBreak: "break-word",
                    }}
                  >
                    {t.scopes.join(", ")} · {t.rate_limit_rpm} RPM
                    {t.revoked_at ? " · 已吊销" : ""}
                  </div>
                </div>
                {revoking?.id === t.id ? (
                  <div
                    role="group"
                    aria-labelledby={`${revokeIds}-${t.id}-title`}
                    aria-describedby={`${revokeIds}-${t.id}-impact`}
                    onKeyDown={(event) => {
                      if (event.key !== "Escape") return;
                      event.preventDefault();
                      event.stopPropagation();
                      cancelRevoke();
                    }}
                    style={{
                      flex: "1 1 100%",
                      display: "grid",
                      gap: 6,
                      minWidth: 0,
                      padding: 10,
                      borderRadius: 8,
                      border: "1px solid var(--danger)",
                      boxSizing: "border-box",
                      overflowWrap: "anywhere",
                    }}
                  >
                    <strong id={`${revokeIds}-${t.id}-title`} style={{ fontSize: 13 }}>
                      吊销「{t.name}」（<code>{t.prefix}…</code>）？
                    </strong>
                    <p
                      id={`${revokeIds}-${t.id}-impact`}
                      className="console-description"
                      style={{ margin: 0, fontSize: 12 }}
                    >
                      使用这个令牌的外部工具（如 Claude Code、Cursor、自动化流水线）会立即失去访问权限。吊销后无法恢复，需要继续接入时请重新生成令牌并更新配置。
                      {t.last_used_at
                        ? `最近使用于 ${new Date(t.last_used_at * 1000).toLocaleString()}。`
                        : "这个令牌尚未被使用过。"}
                    </p>
                    {revoking.error && (
                      <p role="alert" className="error" style={{ margin: 0, fontSize: 12 }}>
                        {revoking.error}
                      </p>
                    )}
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      {/* A destructive choice starts on 取消, so Enter alone cannot revoke. */}
                      <button
                        type="button"
                        className="secondary"
                        autoFocus
                        aria-disabled={revoking.pending || undefined}
                        onClick={cancelRevoke}
                      >
                        取消
                      </button>
                      {/* Stays enabled while busy so keyboard focus is not dropped. */}
                      <button
                        type="button"
                        className="secondary danger"
                        aria-disabled={revoking.pending || undefined}
                        style={{ cursor: revoking.pending ? "progress" : undefined }}
                        onClick={() => void revokeToken(t.id)}
                      >
                        {revoking.pending
                          ? "正在吊销…"
                          : revoking.error
                            ? "重试吊销"
                            : "确认吊销"}
                      </button>
                    </div>
                  </div>
                ) : (
                  !t.revoked_at && (viewer.role === "admin" || t.creator === viewer.name) && (
                    <button
                      type="button"
                      className="secondary"
                      aria-label={`吊销 ${t.name}（${t.prefix}…）`}
                      disabled={busy || revoking?.pending}
                      ref={(button) => {
                        if (button) revokeButtons.current.set(t.id, button);
                        else revokeButtons.current.delete(t.id);
                      }}
                      style={{ flexShrink: 0 }}
                      onClick={() => setRevoking({ id: t.id, pending: false, error: "" })}
                    >
                      吊销
                    </button>
                  )
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <SkillEditorCard workspace={Number(workspace)} />
    </div>
  );
}
