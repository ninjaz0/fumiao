import { useEffect, useState } from "react";
import { api } from "../studio/api";

export const oliverBuildPath = "/api/v1/auth/oliverbuild";

type Connection = {
  web: boolean;
  linked: boolean;
  needs_password: boolean;
};

const messages = new Map([
  ["LINKED", "已绑定 OliverBuild 账号。"],
  ["UNLINKED", "已解除绑定，请用弗淼用户名和密码登录。"],
  ["IDENTITY_NOT_LINKED", "请先用原方式登录弗淼，再到「设置 → 个人资料」绑定 OliverBuild 账号。"],
  ["SUBJECT_LINKED", "该 OliverBuild 账号已绑定其他弗淼账号。请先在原账号中解除绑定。"],
  ["USER_LINKED", "当前弗淼账号已绑定其他 OliverBuild 账号。请先解除绑定。"],
  ["SESSION_CHANGED", "登录状态已变化，请重新登录后再绑定。"],
  ["ACCOUNT_DISABLED", "弗淼账号已停用，请联系管理员。"],
  ["INVALID_ASSERTION", "OliverBuild 授权已取消或过期，请重新授权。"],
  ["FAILED", "连接 OliverBuild 失败，请稍后再试。"],
]);

export function useOliverBuild() {
  const [connection, setConnection] = useState<Connection>();
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void api<Connection>(null, oliverBuildPath + "/status", undefined, "GET", controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setConnection(result);
        const url = new URL(location.href);
        const code = url.searchParams.get("oliverbuild");
        if (code) {
          setMessage(messages.get(code) ?? "");
          url.searchParams.delete("oliverbuild");
          history.replaceState(history.state, "", url);
        }
      })
      .catch(() => {
        /* Disabled installations have no OliverBuild routes. */
      });
    return () => controller.abort();
  }, []);
  return { connection, message, setMessage };
}

export async function startOliverBuild(intent: "login" | "bind") {
  const { url } = await api<{ url: string }>(null, oliverBuildPath + "/start", { intent });
  location.assign(url);
}
