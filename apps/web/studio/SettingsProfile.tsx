import {
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import type { AdminRequest } from "./settings-admin";
import { api } from "./api";
import {
  oliverBuildPath,
  startOliverBuild,
  useOliverBuild,
} from "../auth/oliverbuild";
import { openDialogFor } from "./AssetDialog";
import { SavingLabel, useSettingsDialogSave } from "./SettingsDialogSave";

import { Icon } from "./Icon";
import { Avatar } from "./Navigation";
import { displayName, type Member, type StudioState } from "./state";

const imageAccept =
  "image/jpeg,image/png,image/webp,image/heic,image/heif,image/heic-sequence,image/heif-sequence,image/avif,image/tiff,image/bmp,image/gif,.jpg,.jpeg,.png,.webp,.heic,.heif,.avif,.tif,.tiff,.bmp,.gif";

type Notify = (message: string) => void;
type ProfileWrite = (member: Member) => Promise<void>;

export function Profile({
  state,
  draft,
  avatar,
  password,
  saved,
  notify,
}: {
  state: StudioState;
  draft: RefObject<string | null>;
  avatar: (button: HTMLButtonElement) => void;
  password: (button: HTMLButtonElement) => void;
  saved: ProfileWrite;
  notify: Notify;
}) {
  const [name, setName] = useState(() => draft.current ?? displayName(state.me));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const oliverBuild = useOliverBuild();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setBusy(true);
    setMessage("");
    try {
      const member = await api<Member>(
        String(state.workspace_id),
        "/api/me",
        { nickname: name.trim() },
        "PATCH",
      );
      if (draft.current === name) {
        draft.current = null;
        setName(displayName(member));
        setMessage("已保存");
      }
      await saved(member);
    } catch (error) {
      const report = form.isConnected && draft.current === name ? setMessage : notify;
      report((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-section profile-section">
      <h2>个人资料</h2>
      <p className="console-description">管理你的显示名称、头像与登录凭证。</p>
      <div className="ledger-card">
        <h3>基础信息</h3>
        <div className="ledger-profile-identity">
          <Avatar member={state.me} />
          <div>
            <strong>{displayName(state.me)}</strong>
            <small>{state.me.role === "admin" ? "管理员" : "成员"}</small>
          </div>
          <button
            className="profile-secondary"
            data-act="avatar-picker"
            onClick={(event) => avatar(event.currentTarget)}
          >
            更改头像
          </button>
        </div>
        <form id="profile-form" onSubmit={submit}>
          <div className="profile-name-row">
            <label htmlFor="nickname" className="profile-field-label">
              昵称
            </label>
            <small className="profile-count">{name.length} / 40</small>
            <div className="profile-input-action">
              <input
                id="nickname"
                name="nickname"
                value={name}
                maxLength={40}
                required
                autoComplete="nickname"
                onChange={(event) => {
                  draft.current = event.currentTarget.value;
                  setName(draft.current);
                  setMessage("");
                }}
              />
              <button
                className="profile-save"
                type="submit"
                aria-busy={busy}
                disabled={
                  busy || !name.trim() || name.trim() === displayName(state.me)
                }
              >
                <SavingLabel saving={busy} label="保存更改" />
              </button>
            </div>
          </div>
          <div className="profile-save-status">
            <span className="form-message" role="status">
              {message}
            </span>
          </div>
        </form>
        <div className="profile-field-row">
          <span className="profile-field-label">
            用户名 <small>只读</small>
          </span>
          <span className="profile-readonly">{state.me.name}</span>
        </div>
      </div>
      <div className="ledger-card">
        <h3>账户安全</h3>
        <div className="profile-field-row profile-password-row">
          <span className="profile-field-label">
            登录密码
            <small>
              {oliverBuild.connection?.needs_password
                ? "解除绑定时可设置登录密码"
                : "新密码至少 10 位"}
            </small>
          </span>
          {!oliverBuild.connection?.needs_password && (
            <div>
              <button
                className="profile-secondary"
                data-act="own-password"
                onClick={(event) => password(event.currentTarget)}
              >
                更改密码
              </button>
            </div>
          )}
        </div>
        <OliverBuildBinding username={state.me.name} {...oliverBuild} />
      </div>
    </div>
  );
}

function OliverBuildBinding({
  username,
  connection,
  message,
  setMessage,
}: ReturnType<typeof useOliverBuild> & { username: string }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!connection?.web && !connection?.linked) return null;

  async function connect() {
    setMessage("");
    if (connection?.linked) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    try {
      await startOliverBuild("bind");
    } catch (error) {
      setMessage((error as Error).message);
      setBusy(false);
    }
  }

  async function unlink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (data.get("password") !== data.get("confirm")) {
      setMessage("两次输入的密码不一致");
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ signed_out: boolean }>(
        null,
        oliverBuildPath + "/unlink",
        {
          password: data.get("password"),
        },
      );
      location.replace(
        result.signed_out
          ? "/studio?oliverbuild=UNLINKED"
          : "/studio?settings=profile",
      );
    } catch (error) {
      setMessage((error as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <div className="profile-field-row">
        <span className="profile-field-label">
          OliverBuild<small>{connection.linked ? "已绑定" : "未绑定"}</small>
        </span>
        {!confirming && (
          <button
            className="profile-secondary"
            type="button"
            disabled={busy}
            onClick={connect}
          >
            {connection.linked ? "解除绑定" : "绑定 OliverBuild 账号"}
          </button>
        )}
      </div>
      {confirming && (
        <form onSubmit={unlink}>
          <p className="console-description">
            解除后，创作台将断开连接，用 OliverBuild 登录的设备会退出。
            请记住弗淼用户名 <strong>{username}</strong>。
          </p>
          {connection.needs_password && (
            <>
              <label className="formlabel">
                设置弗淼登录密码（至少 10 位）
                <input
                  type="password"
                  name="password"
                  autoComplete="new-password"
                  required
                  minLength={10}
                  maxLength={200}
                />
              </label>
              <label className="formlabel">
                再次输入密码
                <input
                  type="password"
                  name="confirm"
                  autoComplete="new-password"
                  required
                  minLength={10}
                  maxLength={200}
                />
              </label>
            </>
          )}
          <div className="profile-input-action">
            <button
              className="profile-secondary"
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirming(false);
                setMessage("");
              }}
            >
              取消
            </button>
            <button className="profile-save" disabled={busy} type="submit">
              确认解除绑定
            </button>
          </div>
        </form>
      )}
      {message && (
        <p className="form-message" role="status">
          {message}
        </p>
      )}
    </>
  );
}

export function AvatarPicker({
  state,
  saved,
  notify,
}: {
  state: StudioState;
  saved: ProfileWrite;
  notify: Notify;
}) {
  const file = useRef<HTMLInputElement>(null);
  const { saving, begin, finish } = useSettingsDialogSave();
  const [error, setError] = useState("");

  async function change(element: HTMLElement, avatar: string | File) {
    if (!begin()) return;
    const raw = avatar instanceof File;
    setError("");
    try {
      const member = await api<Member>(
        String(state.workspace_id),
        raw ? "/api/me/avatar" : "/api/me",
        raw ? avatar : { avatar },
        raw ? "PUT" : "PATCH",
      );
      openDialogFor(element)?.close();
      notify("头像已更新");
      await saved(member);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      finish();
    }
  }

  return (
    <>
      <h2 id="modal-heading">更改头像</h2>
      <div className="avatar-library" role="group" aria-label="头像库">
        {state.avatars.map((avatar) => (
          <button
            key={avatar.id}
            type="button"
            data-act="choose-avatar"
            data-key={avatar.id}
            aria-label={avatar.label}
            aria-pressed={state.me.avatar === avatar.id}
            disabled={saving}
            onClick={(event) => void change(event.currentTarget, avatar.id)}
          >
            <img src={avatar.url} alt="" />
          </button>
        ))}
      </div>
      <div className="avatar-upload-row">
        <button
          className="quiet-button"
          id="avatar-upload"
          disabled={saving}
          onClick={() => file.current?.click()}
        >
          <Icon name="picture" />
          <SavingLabel saving={saving} label="上传头像" />
        </button>
        <span className="muted">支持 HEIC 等常见图片，最大 5 MB</span>
        <input
          ref={file}
          className="hide"
          id="avatar-file"
          type="file"
          accept={imageAccept}
          disabled={saving}
          onChange={(event) => {
            const input = event.currentTarget;
            if (input.files?.[0]) void change(input, input.files[0]);
            input.value = "";
          }}
        />
      </div>
      {error && <p className="form-message" role="alert">{error}</p>}
    </>
  );
}

export function PasswordDialog({
  member,
  request,
  notify,
}: {
  member?: Member;
  request: AdminRequest;
  notify: Notify;
}) {
  const { saving, begin, finish } = useSettingsDialogSave();
  const [error, setError] = useState("");
  const mismatch = error === "两次输入的密码不一致";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (fields.get("password") !== fields.get("confirm")) {
      setError("两次输入的密码不一致");
      form.querySelector<HTMLInputElement>('[name="confirm"]')?.focus();
      return;
    }
    if (!begin()) return;
    setError("");
    try {
      await request(
        member ? `/api/users/${member.id}/password` : "/api/me/password",
        {
          ...(!member && { current_password: fields.get("current") }),
          password: fields.get("password"),
        },
      );
      openDialogFor(form)?.close();
      notify(member ? "密码已修改，原登录会话已退出" : "密码已更新");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      finish();
    }
  }
  return (
    <>
      <h2 id="modal-heading">{member ? "修改密码" : "更改密码"}</h2>
      {member && <p>{displayName(member)}</p>}
      <form id="password-form" onSubmit={submit} onChange={() => setError("")}>
        {!member && (
          <label className="formlabel">
            当前密码
            <input
              type="password"
              name="current"
              disabled={saving}
              autoComplete="current-password"
              required
              maxLength={200}
            />
          </label>
        )}
        <label className="formlabel">
          新密码
          <input
            type="password"
            name="password"
            disabled={saving}
            minLength={10}
            maxLength={200}
            placeholder="至少 10 位"
            autoComplete="new-password"
            required
          />
        </label>
        <label className="formlabel">
          确认新密码
          <input
            type="password"
            name="confirm"
            disabled={saving}
            aria-invalid={mismatch || undefined}
            aria-describedby={mismatch ? "password-error" : undefined}
            minLength={10}
            maxLength={200}
            autoComplete="new-password"
            required
          />
        </label>
        {error && <p id="password-error" className="form-message" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={saving} aria-busy={saving}>
          <SavingLabel saving={saving} label="保存" />
        </button>
      </form>
    </>
  );
}
