import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { api } from "./api";
import { Icon } from "./Icon";
import { openDialogFor } from "./AssetDialog";
import type { AdminConfirm, AdminOpen, AdminRequest } from "./settings-admin";
import type { ActionResult } from "@fumiao/plugin-sdk/contributions";
import type { PluginPageClient } from "./PluginPage";
import type { StudioState } from "./state";

type Form = {
  label: string;
  nameLabel: string;
  group: string;
  namePath: string;
  path: string;
  nameField: string;
  optionsField: string;
  button: string;
  options: {
    value: string;
    label: string;
    detail: string;
    selected: boolean;
  }[];
  resultLabel: string;
  instructions: string;
};
type Panel = {
  title: string;
  notice?: string;
  empty: string;
  icon: "gpu";
  add: Form;
  rows: {
    id: number;
    title: string;
    status: string;
    metadata: string[];
    detail: string;
    actions: { op: string; label: string; summary: string; path: string }[];
  }[];
};
const missingModels = "请至少选择一个安装模型";

// Imported descriptions can only invoke the broker operations granted to this slot.
function allowedPath(path: string) {
  if (
    !/^\/api\/(pairs(?:\/default-name)?|nodes\/\d+\/(drain|stop|resume|remove))$/.test(
      path,
    )
  )
    throw Error("插件操作未授权");
  return path;
}
function PanelForm({
  form,
  workspace,
  name,
  suggestionError,
  pair,
  notify,
}: {
  form: Form;
  workspace: string;
  name: string;
  suggestionError?: string;
  pair?: (name: string, models: FormDataEntryValue[]) => Promise<ActionResult>;
  notify: (s: string) => void;
}) {
  const [result, setResult] = useState<{
      heading: string;
      command: string;
      label?: string;
      instructions: string;
    }>(),
    [busy, setBusy] = useState(false);
  const pending = useRef(false),
    command = useRef<HTMLTextAreaElement>(null);
  const firstModel = useRef<HTMLInputElement>(null);
  const modelsHint = useId();
  const [hasModels, setHasModels] = useState(() =>
    form.options.some((option) => option.selected),
  );
  useLayoutEffect(() => {
    firstModel.current?.setCustomValidity(hasModels ? "" : missingModels);
  }, [hasModels]);
  useLayoutEffect(() => {
    const dialog = command.current && openDialogFor(command.current);
    if (!dialog) return;
    const clear = () => setResult(undefined);
    dialog.addEventListener("close", clear);
    return () => dialog.removeEventListener("close", clear);
  }, [result]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending.current) return;
    const element = e.currentTarget,
      data = new FormData(element),
      value = String(data.get("node") || "").trim(),
      models = data.getAll("models");
    if (!models.length) {
      setHasModels(false);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      if (pair) {
        const { result } = await pair(value === name ? "" : value, models);
        if (!result) throw Error("插件未返回接入命令");
        if (openDialogFor(element))
          setResult({
            heading: result.title,
            label: result.label,
            command: result.value,
            instructions: result.instructions ?? form.instructions,
          });
        return;
      }
      const reply = await api<{ name: string; command: string }>(
        workspace,
        allowedPath(form.path),
        {
          [form.nameField]: value === name ? "" : value,
          [form.optionsField]: models,
        },
      );
      if (openDialogFor(element))
        setResult({
          heading: form.resultLabel + " · " + reply.name,
          command: reply.command,
          instructions: form.instructions,
        });
    } catch (error) {
      notify((error as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  if (result)
    return (
      <>
        <h2 id="modal-heading">{result.heading}</h2>
        <p>{result.instructions}</p>
        <label className="formlabel">
          <textarea
            className="mono"
            aria-label={result.label}
            ref={command}
            rows={4}
            readOnly
            value={result.command}
          />
        </label>
        <button
          className="primary"
          id="copy"
          onClick={() =>
            void navigator.clipboard.writeText(result.command).then(
              () => notify("已复制"),
              () => notify("请选中内容后手动复制"),
            )
          }
        >
          复制
        </button>
      </>
    );
  return (
    <>
      <h2 id="modal-heading">{form.label}</h2>
      <form id="pair" onSubmit={submit}>
        <label className="formlabel">
          {form.nameLabel}
          <input
            name="node"
            defaultValue={name}
            required
            maxLength={45}
            placeholder={suggestionError ? "请手动填写实例名称" : undefined}
          />
        </label>
        {suggestionError && (
          <p className="form-message" role="status">
            {suggestionError}
          </p>
        )}
        <fieldset
          className="install-models"
          aria-describedby={hasModels ? undefined : modelsHint}
          onChange={(event) =>
            setHasModels(!!event.currentTarget.querySelector("input:checked"))
          }
        >
          <legend>{form.group}</legend>
          {form.options.map((o, index) => (
            <label className="check" key={o.value}>
              <input
                type="checkbox"
                ref={index === 0 ? firstModel : undefined}
                name="models"
                value={o.value}
                defaultChecked={o.selected}
              />
              {o.label}
              <small>{o.detail}</small>
            </label>
          ))}
          {!hasModels && (
            <p id={modelsHint} className="form-message" role="status">
              {missingModels}
            </p>
          )}
        </fieldset>
        <button className="primary" disabled={busy || !hasModels}>
          {form.button}
        </button>
      </form>
    </>
  );
}

export function PluginPanel({
  state,
  open,
  confirm,
  client,
  refresh,
  manage,
  notify,
}: {
  state: StudioState;
  open: AdminOpen;
  confirm: AdminConfirm;
  client?: PluginPageClient;
  refresh?: () => Promise<void>;
  manage: AdminRequest;
  notify: (s: string) => void;
}) {
  const [view, setView] = useState<Panel>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [readVersion, setReadVersion] = useState(0);
  const workspace = String(state.workspace_id),
    extension = state.gpu_node_settings;
  const input = JSON.stringify({
    enabled: extension?.enabled,
    pending: extension?.pending,
    nodes: state.nodes,
    models: state.gpu_models,
    jobs: state.jobs.map(({ id, status, node }) => ({ id, status, node })),
  });
  useEffect(() => {
    let active = true;
    const read = client
      ? client.view<Panel>()
      : api<Panel>(
          workspace,
          "/api/admin/plugins/" + extension!.id + "/panel",
          JSON.parse(input),
        );
    void read.then(
      (v) => {
        if (active) {
          setError("");
          setView(v);
        }
      },
      (e) => {
        if (active) setError(e.message);
      },
    );
    return () => {
      active = false;
    };
  }, [
    workspace,
    extension?.id,
    extension?.version,
    input,
    client,
    readVersion,
  ]);
  if (error) return <p role="alert">{error}</p>;
  if (!view) return null;
  async function suggestedName(form: Form) {
    if (!client)
      return (
        await api<{ name: string }>(workspace, allowedPath(form.namePath))
      ).name;
    const reply = await client.action("suggest-name", { payload: {} });
    if (typeof reply.value !== "string") throw Error("插件未返回实例名称");
    if (reply.refresh) void refresh?.();
    return reply.value;
  }
  async function add(button: HTMLButtonElement, form: Form) {
    setBusy(true);
    try {
      let name = "";
      let suggestionError = "";
      try {
        name = await suggestedName(form);
      } catch (e) {
        const detail = e instanceof Error ? e.message.trim() : "";
        suggestionError = detail
          ? `未能获取默认名称（${detail}），可手动填写实例名称`
          : "未能获取默认名称，可手动填写实例名称";
      }
      if (button.isConnected)
        open(
          <PanelForm
            form={form}
            name={name}
            suggestionError={suggestionError}
            pair={
              client &&
              (async (name, models) => {
                const reply = await client.action("pair", {
                  payload: { name, models },
                });
                setReadVersion((version) => version + 1);
                if (reply.refresh) void refresh?.();
                return reply;
              })
            }
            workspace={workspace}
            notify={notify}
          />,
          button,
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="management-view">
      <div className="page-heading">
        <h2>{view.title}</h2>
        <button
          className="primary"
          data-act="pair"
          disabled={busy}
          onClick={(e) => void add(e.currentTarget, view.add)}
        >
          <Icon name="plus" />
          {view.add.label}
        </button>
      </div>
      <dl className="console-stats">
        <div><dt>已配对节点</dt><dd>{state.nodes.length}</dd></div>
        <div><dt>就绪</dt><dd>{state.nodes.filter(node => node.stage === "ready").length}</dd></div>
        <div><dt>运行中</dt><dd>{state.nodes.filter(node => node.stage === "busy").length}</dd></div>
      </dl>
      {view.notice && <p role="status">{view.notice}</p>}
      <div className="list-surface">
        {view.rows.length ? (
          view.rows.map((r) => (
            <article className="node-row" key={r.id}>
              <div className="node-heading">
                <span className="node-icon">
                  <Icon name="gpu" />
                </span>
                <h2>{r.title}</h2>
                <span className="node-state">{r.status}</span>
              </div>
              <div className="metadata">
                {r.metadata.map((m, i) => (
                  <span key={i}>{m}</span>
                ))}
              </div>
              {r.detail && <p className="install-detail">{r.detail}</p>}
              <div className="node-actions">
                {r.actions.map((a) => (
                  <button
                    key={a.op}
                    className="quiet-button"
                    data-act="node"
                    data-id={r.id}
                    data-op={a.op}
                    onClick={(e) =>
                      confirm(
                        a.label + "？",
                        a.summary,
                        async () => {
                          if (client) {
                            if (
                              !["drain", "stop", "resume", "remove"].includes(
                                a.op,
                              )
                            )
                              throw Error("插件操作未授权");
                            await client.action(a.op, {
                              target: r.id,
                              payload: {},
                            });
                            setReadVersion((version) => version + 1);
                          } else await manage(allowedPath(a.path), {});
                        },
                        e.currentTarget,
                        {
                          confirmLabel: a.label,
                          tone: ["stop", "remove", "drain"].includes(a.op)
                            ? "danger"
                            : undefined,
                        },
                      )
                    }
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            </article>
          ))
        ) : (
          <div className="empty-state">{view.empty}</div>
        )}
      </div>
    </div>
  );
}
