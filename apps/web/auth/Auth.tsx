"use client";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type SyntheticEvent,
} from "react";
import { useAppearance } from "../home/controls";
import { AuthPasswordField } from "./AuthPasswordField";
import { startOliverBuild, useOliverBuild } from "./oliverbuild";
import { studioLoginDestination } from "./return-path";
import { usernamePattern } from "./username";
import "./auth.css";
import styles from "./Auth.module.css";

type Mode = "login" | "register";
const moon = "M20 14.4A8.4 8.4 0 019.6 4a8.5 8.5 0 1010.4 10.4z";
const sun =
  "M12 8a4 4 0 100 8 4 4 0 000-8z M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19";
function Icon({ path }: { path: string }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}
function Appearance() {
  const dark = useAppearance();
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    const update = (event: Event) => {
      if (
        event instanceof StorageEvent &&
        event.key !== "fumiao-appearance" &&
        event.key !== null
      )
        return;
      setChanged(true);
    };
    window.addEventListener("storage", update);
    window.addEventListener("fumiao-theme", update);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener("fumiao-theme", update);
    };
  }, []);
  return (
    <button
      className="appearance icon-button"
      data-act="theme"
      aria-label="切换外观"
      aria-pressed={dark}
      title={
        changed
          ? dark
            ? "切换到浅色"
            : "切换到深色"
          : dark
            ? "浅色模式"
            : "深色模式"
      }
      onClick={() => window.setFumiaoTheme?.(dark ? "light" : "dark")}
    >
      <span className="light-icon">
        <Icon path={moon} />
      </span>
      <span className="dark-icon">
        <Icon path={sun} />
      </span>
    </button>
  );
}
async function request(
  path: string,
  body?: Record<string, string>,
  workspace?: string | null,
  signal?: AbortSignal,
) {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    signal,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(workspace ? { "X-Workspace-Id": workspace } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data: { detail?: unknown } = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      typeof data.detail === "string"
        ? data.detail
        : "请求未完成，请检查输入后重试",
    );
  return data;
}
/** Login/register replace only the anonymous entry, using the authoritative session API. */
export default function Auth({ loadingLogo, expired = false }: { loadingLogo: string; expired?: boolean }) {
  const [locationState, setLocationState] = useState({
    mode: "login" as Mode,
    retired: false,
    revision: 0,
  });
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState("");
  const [nickname, setNickname] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [usernameError, setUsernameError] = useState(false);
  const [note, setNote] = useState("");
  const revision = useRef(0);
  const lastHash = useRef<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const focusNext = useRef(false);
  const registering = locationState.mode === "register";
  const oliverBuild = useOliverBuild();
  const statusNote = note || (!registering && oliverBuild.message) ||
    (expired && !registering ? "登录已过期，请重新登录。" : "");
  async function signInWithOliverBuild() {
    if (busy) return;
    setBusy(true);
    setNote("");
    try {
      await startOliverBuild("login");
    } catch (error) {
      setNote((error as Error).message);
      setBusy(false);
    }
  }
  useEffect(() => {
    try {
      sessionStorage.removeItem("fm-invite");
    } catch {}
    const read = () => {
      const retired = new URLSearchParams(location.hash.slice(1)).has("invite");
      if (lastHash.current === location.hash && !retired) return;
      const mode = location.hash === "#register" ? "register" : "login";
      if (retired)
        history.replaceState(null, "", location.pathname + location.search);
      lastHash.current = location.hash;
      setLocationState({ mode, retired, revision: ++revision.current });
      setUsernameError(false);
      setNote(retired ? "邀请链接已停用，请向管理员获取邀请码后注册。" : "");
      pending.current?.abort();
      pending.current = null;
      setBusy(false);
      setReady(true);
    };
    read();
    window.addEventListener("hashchange", read);
    window.addEventListener("popstate", read);
    return () => {
      pending.current?.abort();
      pending.current = null;
      window.removeEventListener("hashchange", read);
      window.removeEventListener("popstate", read);
    };
  }, []);
  useEffect(() => {
    if (focusNext.current) {
      form.current?.querySelector<HTMLInputElement>('[name="user"]')?.focus();
      focusNext.current = false;
    }
  }, [locationState.revision]);
  const switchMode = (event: React.MouseEvent) => {
    event.preventDefault();
    const mode = registering ? "login" : "register";
    const nextHash = "#" + mode;
    history.pushState(null, "", nextHash);
    lastHash.current = nextHash;
    focusNext.current = true;
    setLocationState({ mode, retired: false, revision: ++revision.current });
    setUsernameError(false);
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setNote("");
  };
  const checkUsername = (event: SyntheticEvent<HTMLInputElement>) =>
    setUsernameError(event.currentTarget.validity.patternMismatch);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current || busy) return;
    const attempt = new AbortController();
    pending.current = attempt;
    setBusy(true);
    setNote("");
    const fields = new FormData(event.currentTarget);
    const value = (key: string) => String(fields.get(key) ?? "");
    const search = new URLSearchParams(location.search);
    const username = value("user").trim();
    let redirecting = false;
    try {
      await request(
        registering ? "/api/register" : "/api/login",
        {
          name: username,
          password: value("pw"),
          ...(registering
            ? { nickname: value("nickname").trim() || username, code: value("code").trim() }
            : {}),
        },
        search.get("workspace"),
        attempt.signal,
      );
      if (attempt.signal.aborted) return;
      location.replace(studioLoginDestination(search));
      redirecting = true;
    } catch (error) {
      if (!attempt.signal.aborted) setNote((error as Error).message);
    } finally {
      if (!redirecting && pending.current === attempt) {
        pending.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <>
      <div id="app">
        <noscript>
          <main className="loading-screen auth-noscript">
            <h1>登录工作台</h1>
            <p>请启用 JavaScript 后重新加载页面，以登录或注册弗淼 AIGC 工作台。</p>
            <a href="/">返回首页</a>
          </main>
        </noscript>
        {!ready ? (
          <div
            className="loading-screen"
            role="status"
            aria-label="弗淼 AIGC 正在加载"
            aria-busy="true"
          >
            <div className="loading-brand">
              <img src={loadingLogo} width="48" height="48" alt="" />
              <span>
                弗淼 <b>AIGC</b>
              </span>
            </div>
            <div className="loading-track" aria-hidden="true">
              <span />
            </div>
          </div>
        ) : (
          <div className="auth">
            <header className="auth-top">
              <Appearance />
            </header>
            {"\n    "}
            <main className="auth-body">
              <section className="auth-wrap">
                {"\n      "}
                <div className="auth-art">
                  <a
                    className="auth-home"
                    href="/"
                    title="网站首页"
                    aria-label="弗淼 AIGC 网站首页"
                  >
                    <span className="brand">
                      <img src="/static/mark.svg" alt="" />
                      <span>
                        弗淼 <b>AIGC</b>
                      </span>
                    </span>
                  </a>
                  {"\n        "}
                  <svg
                    className="ribbon"
                    viewBox="0 0 480 450"
                    preserveAspectRatio="xMidYMid slice"
                    aria-hidden="true"
                  >
                    {"\n          "}
                    <defs>
                      <linearGradient id="auth-thread">
                        <stop className="ribbon-start" />
                        <stop offset=".46" className="ribbon-middle" />
                        <stop offset="1" className="ribbon-end" />
                      </linearGradient>
                    </defs>
                    {"\n          "}
                    <g stroke="url(#auth-thread)" strokeWidth="1.7" fill="none">
                      {Array.from({ length: 54 }, (_, i) => (
                        <path
                          key={i}
                          d={`M-80 ${255 + i * 3.6} C 80 ${166 + i * 4.7}, 130 ${390 - i * 3.2}, 246 ${230 - i * 2.1} S 410 ${70 + i * 3.5}, 565 ${90 + i * 3.7}`}
                        />
                      ))}
                    </g>
                    {"\n        "}
                  </svg>
                  {"\n      "}
                </div>
                {"\n      "}
                <form
                  ref={form}
                  key={locationState.revision}
                  className={`auth-form ${registering ? "auth-register" : ""}`}
                  onSubmit={submit}
                >
                  {"\n      "}
                  <h1>{registering ? "注册账户" : "登录工作台"}</h1>
                  {"\n      "}
                  <label className="formlabel">
                    用户名
                    <input
                      required
                      name="user"
                      autoComplete="username"
                      minLength={registering ? undefined : 1}
                      maxLength={32}
                      pattern={
                        registering ? usernamePattern : undefined
                      }
                      aria-invalid={
                        registering && usernameError ? true : undefined
                      }
                      aria-describedby={
                        registering && usernameError
                          ? "register-username-error"
                          : undefined
                      }
                      value={username}
                      onChange={(event) => {
                        setUsername(event.target.value);
                        if (usernameError) checkUsername(event);
                      }}
                      onBlur={registering ? checkUsername : undefined}
                      onInvalid={registering ? checkUsername : undefined}
                      {...(registering
                        ? { placeholder: "2–32 位中英文、数字或 _ . -" }
                        : {})}
                    />
                  </label>
                  {registering && (
                    <div
                      className="authnote"
                      id="register-username-error"
                      role="alert"
                    >
                      {usernameError &&
                        "用户名仅支持 2–32 位中英文、数字或 _ . -，不能含空格"}
                    </div>
                  )}
                  {"\n      "}
                  {registering && (
                    <label className="formlabel fm-state-change">
                      昵称
                      <input
                        name="nickname"
                        autoComplete="nickname"
                        value={nickname}
                        onChange={(event) => setNickname(event.currentTarget.value)}
                        maxLength={40}
                        placeholder="选填，默认与用户名相同"
                      />
                    </label>
                  )}
                  {"\n      "}
                  <AuthPasswordField registering={registering} />
                  {"\n      "}
                  {registering && (
                    <label className="formlabel fm-state-change">
                      邀请码
                      <input
                        required
                        name="code"
                        autoComplete="off"
                        value={inviteCode}
                        onChange={(event) => setInviteCode(event.currentTarget.value)}
                        autoCapitalize="characters"
                        spellCheck={false}
                        maxLength={64}
                        placeholder="请填写邀请码"
                      />
                    </label>
                  )}
                  {"\n      "}
                  <div className="authnote" role="alert">
                    {statusNote && <span key={statusNote} className="fm-state-change">{statusNote}</span>}
                  </div>
                  {"\n      "}
                  <button className="primary" type="submit" disabled={busy}>
                    {busy
                      ? registering
                        ? "正在注册…"
                        : "正在登录…"
                      : registering
                        ? "注册并登录"
                        : "登录"}
                  </button>
                  {!registering && oliverBuild.connection?.web && (
                    <>
                      <button
                        type="button"
                        className={styles.oliverBuild}
                        onClick={signInWithOliverBuild}
                        disabled={busy}
                      >
                        用 OliverBuild 账号登录
                      </button>
                      <p className={styles.linkHint}>
                        已有弗淼账号？请先用密码登录，在个人资料中绑定，以保留原有余额和作品。
                      </p>
                    </>
                  )}
                  {"\n      "}
                  <p className={`auth-switch ${styles.switchRow}`}>
                    {registering ? "已有账户？" : "还没有账户？"}
                    <a
                      href={registering ? "#login" : "#register"}
                      id="auth-switch"
                      className={styles.switchLink}
                      onClick={switchMode}
                    >
                      {registering ? "登录" : "注册"}
                    </a>
                  </p>
                  {"\n    "}
                </form>
              </section>
            </main>
          </div>
        )}
      </div>
      <dialog id="modal">
        <div id="dialog-body" />
        <button id="close-modal" type="button" aria-label="关闭对话框">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="icon">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </dialog>
      <div id="popover" hidden />
    </>
  );
}
