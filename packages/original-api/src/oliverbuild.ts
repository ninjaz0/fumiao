import { randomUUID } from "node:crypto";
import { one, type Sql } from "@fumiao/platform/db.js";
import {
  DomainError,
  hash,
  passwordRecord,
  requireValue,
  secret,
} from "@fumiao/platform/security.js";
import { OriginalIdentity, type OriginalActor } from "./identity.js";
import { invalidAssertion, OliverBuildOidc, type OliverBuildClaims } from "./oliverbuild-oidc.js";

const noPassword = "!oliverbuild";
const reconnect = () => new DomainError(401, "请重新连接 OliverBuild", "RECONNECT");
const notLinked = () =>
  new DomainError(
    409,
    "请先用原方式登录弗淼，再到「设置 → 个人资料」绑定 OliverBuild 账号。",
    "IDENTITY_NOT_LINKED",
  );

export function oliverBuildAccount(workspaceId: number, user: { name: string; nickname?: string }) {
  return { id: workspaceId, name: user.nickname || user.name };
}

function tokenPair(account: ReturnType<typeof oliverBuildAccount>, expiresIn = 3600) {
  return {
    access_token: "fmo_" + secret(),
    refresh_token: "fmr_" + secret(),
    expires_in: expiresIn,
    token_type: "Bearer",
    scope: "oliverbuild-app",
    account,
  };
}

export class OliverBuild {
  constructor(
    readonly identity: OriginalIdentity,
    readonly oidc: OliverBuildOidc,
  ) {}
  private get db() {
    return this.identity.p.db;
  }

  // Shared across replicas. Count IP attempts before any credential checks.
  private async limit(operation: string, key: string, maximum: number, sql: Sql = this.db) {
    const row = await one(
      sql,
      `INSERT INTO login_attempts(key, attempts, expires_at) VALUES($1, 1, now()+interval '1 minute')
       ON CONFLICT(key) DO UPDATE SET
       attempts=CASE WHEN login_attempts.expires_at<=now() THEN 1 ELSE login_attempts.attempts+1 END,
       expires_at=CASE WHEN login_attempts.expires_at<=now() THEN now()+interval '1 minute' ELSE login_attempts.expires_at END
       RETURNING attempts`,
      [hash("oliverbuild:" + operation + ":" + key)],
    );
    if (row.attempts > maximum)
      throw new DomainError(429, "请求过于频繁，请稍后再试", "RATE_LIMITED");
  }

  private async session(sql: Sql, tokenHash: string) {
    const user = await one(
      sql,
      `SELECT u.*, s.oliverbuild_identity_id FROM sessions s JOIN users u ON u.id=s.user_id
       WHERE s.token=$1 AND s.expires_at>now() AND u.active AND u.deleted_at IS NULL
       FOR UPDATE OF u FOR SHARE OF s`,
      [tokenHash],
    );
    if (!user) throw new DomainError(401, "请重新登录", "SESSION_CHANGED");
    return user;
  }

  // Serialize first sight of a subject and conflicting email hints. Neither a
  // claimed email nor a username can sign the caller into an existing account.
  private async resolve(sql: Sql, c: OliverBuildClaims, bindSession?: string) {
    await sql.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      JSON.stringify([c.iss, c.sub]),
    ]);
    const link = await one(
      sql,
      "SELECT * FROM oliverbuild_identities WHERE issuer=$1 AND subject=$2 FOR UPDATE",
      [c.iss, c.sub],
    );
    if (!bindSession && link) {
      if (!link.user_id) throw notLinked();
      const user = await one(sql, "SELECT * FROM users WHERE id=$1 FOR SHARE", [link.user_id]);
      if (!user?.active || user.deleted_at)
        throw new DomainError(403, "弗淼账号已停用", "ACCOUNT_DISABLED");
      return { id: link.id as string, user: user as OriginalActor };
    }

    const emailHint = c.email ? hash(c.email) : null;
    if (emailHint)
      await sql.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 1))", [emailHint]);
    let user;
    if (bindSession) {
      user = await this.session(sql, bindSession);
      if (link?.user_id === user.id) return { id: link.id as string, user: user as OriginalActor };
      if (link?.user_id)
        throw new DomainError(409, "该 OliverBuild 账号已绑定其他弗淼账号", "SUBJECT_LINKED");
      if (await one(sql, "SELECT id FROM oliverbuild_identities WHERE user_id=$1", [user.id]))
        throw new DomainError(409, "当前弗淼账号已绑定其他 OliverBuild 账号", "USER_LINKED");
    } else {
      if (
        c.email &&
        (await one(
          sql,
          `SELECT 1 FROM users WHERE lower(btrim(email))=$1
           OR translate(name,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')=$1
         UNION ALL SELECT 1 FROM oliverbuild_identities WHERE email_hint_hash=$2 LIMIT 1`,
          [c.email, emailHint],
        ))
      )
        throw notLinked();
      const username = "ob_" + randomUUID().replaceAll("-", "").slice(0, 20);
      const display = c.preferred_username?.replace(/\p{C}/gu, "").trim();
      const created = await this.identity.newUser(
        sql,
        username,
        display ? [...display].slice(0, 40).join("") : username,
        secret(),
      );
      // No usable local credential until a password is set (or reset by an admin).
      user = await one(sql, "UPDATE users SET password=$2 WHERE id=$1 RETURNING *", [
        created.id,
        noPassword,
      ]);
      // Initialize only the new personal workspace. Linking and later logins preserve its policy.
      const policy = this.oidc.config.defaultSpendPolicy;
      await sql.query(
        "INSERT INTO workspace_agent_policies(workspace_id, execution_policy) VALUES($1, $2)",
        [created.workspaceId, policy],
      );
      await this.identity.p.audit(
        sql,
        user as OriginalActor,
        `agent.policy.${policy}`,
        created.workspaceId,
      );
    }
    const id: string = link?.id ?? randomUUID();
    if (link) {
      await sql.query(
        "UPDATE oliverbuild_identities SET user_id=$2, email_hint_hash=$3, linked_at=now() WHERE id=$1",
        [id, user.id, emailHint],
      );
    } else {
      await sql.query(
        "INSERT INTO oliverbuild_identities(id, issuer, subject, user_id, email_hint_hash) VALUES($1,$2,$3,$4,$5)",
        [id, c.iss, c.sub, user.id, emailHint],
      );
    }
    await this.identity.p.audit(sql, user as OriginalActor, "oliverbuild.link", id);
    return { id, user: user as OriginalActor };
  }

  async exchange(raw: unknown, ip: string) {
    await this.limit("exchange-ip", ip, 90);
    const c = await this.oidc.assertion(raw);
    await this.limit("exchange-sub", c.iss + "/" + c.sub, 20);
    // Commit replay protection independently, including for disabled/conflicting users.
    await this.db.query("DELETE FROM oliverbuild_assertions WHERE expires_at<=now()");
    const fresh = await one(
      this.db,
      `INSERT INTO oliverbuild_assertions(replay_hash, expires_at)
       SELECT $1, to_timestamp($2) WHERE to_timestamp($2)>clock_timestamp()
       ON CONFLICT DO NOTHING RETURNING replay_hash`,
      [hash(JSON.stringify([c.iss, c.jti])), c.exp],
    );
    if (!fresh) throw invalidAssertion();
    return this.db.transaction(async (sql) => {
      const { id, user } = await this.resolve(sql, c);
      const workspace = await this.identity.activeWorkspace(sql, user);
      const pair = tokenPair(oliverBuildAccount(Number(workspace.public_id), user));
      const grant = randomUUID();
      await sql.query("DELETE FROM oliverbuild_grants WHERE expires_at<=now()");
      await sql.query(
        `INSERT INTO oliverbuild_grants(id,identity_id,audience,workspace_id,access_hash,access_expires_at,expires_at)
         VALUES($1,$2,$3,$4,$5,now()+interval '1 hour',now()+interval '30 days')`,
        [grant, id, c.aud, workspace.id, hash(pair.access_token)],
      );
      await sql.query("INSERT INTO oliverbuild_refresh_tokens(token_hash,grant_id) VALUES($1,$2)", [
        hash(pair.refresh_token),
        grant,
      ]);
      return pair;
    });
  }

  async refresh(raw: unknown, ip: string) {
    await this.limit("refresh-ip", ip, 90);
    if (typeof raw !== "string" || !/^fmr_[\w-]{43}$/.test(raw)) throw reconnect();
    const digest = hash(raw);
    const { issuer, audience } = this.oidc.config;
    const pair = await this.db.transaction(async (sql) => {
      const grant = await one(
        sql,
        `SELECT g.id, i.subject, w.public_id, u.name, u.nickname, u.active, u.deleted_at,
           floor(extract(epoch FROM (g.expires_at-now()))) AS remaining,
           (w.kind='personal' AND w.owner_id=u.id OR w.kind='team' AND
            (u.role='admin' OR EXISTS(SELECT 1 FROM members m WHERE m.user_id=u.id AND m.workspace_id=w.id))) AS allowed
         FROM oliverbuild_refresh_tokens r JOIN oliverbuild_grants g ON g.id=r.grant_id
         JOIN oliverbuild_identities i ON i.id=g.identity_id
         JOIN users u ON u.id=i.user_id JOIN workspaces w ON w.id=g.workspace_id
         WHERE r.token_hash=$1 AND i.issuer=$2 AND g.audience=$3 FOR UPDATE OF g`,
        [digest, issuer, audience],
      );
      if (!grant) return;
      // Always lock the grant before its children, as revoke and unlink do.
      const fresh = await one(
        sql,
        "UPDATE oliverbuild_refresh_tokens SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL RETURNING grant_id",
        [digest],
      );
      if (
        !fresh ||
        Number(grant.remaining) < 1 ||
        !grant.active ||
        grant.deleted_at ||
        !grant.allowed
      ) {
        // Never throw inside this transaction: the family deletion must commit.
        await sql.query("DELETE FROM oliverbuild_grants WHERE id=$1", [grant.id]);
        return;
      }
      // Throttling a fresh token rolls back consumption. Replaying a spent one
      // still revokes the family even after the subject has hit the limit.
      await this.limit("refresh-sub", issuer + "/" + grant.subject, 20, sql);
      const next = tokenPair(
        oliverBuildAccount(Number(grant.public_id), {
          name: grant.name,
          nickname: grant.nickname,
        }),
        Math.min(3600, Number(grant.remaining)),
      );
      await sql.query("INSERT INTO oliverbuild_refresh_tokens(token_hash,grant_id) VALUES($1,$2)", [
        hash(next.refresh_token),
        grant.id,
      ]);
      await sql.query(
        `UPDATE oliverbuild_grants SET access_hash=$2,access_expires_at=least(expires_at,now()+interval '1 hour')
         WHERE id=$1`,
        [grant.id, hash(next.access_token)],
      );
      return next;
    });
    if (!pair) throw reconnect();
    return pair;
  }

  async revoke(raw: unknown) {
    if (typeof raw === "string" && /^fmr_[\w-]{43}$/.test(raw))
      await this.db.query(
        `DELETE FROM oliverbuild_grants WHERE id=(
         SELECT grant_id FROM oliverbuild_refresh_tokens WHERE token_hash=$1)`,
        [hash(raw)],
      );
  }

  async status(session: string) {
    const row =
      session &&
      (await one(
        this.db,
        `SELECT i.id, u.password=$3 AS needs_password FROM sessions s JOIN users u ON s.user_id=u.id
       LEFT JOIN oliverbuild_identities i ON i.user_id=u.id AND i.issuer=$2
       WHERE s.token=$1 AND s.expires_at>now() AND u.active AND u.deleted_at IS NULL`,
        [hash(session), this.oidc.config.issuer, noPassword],
      ));
    return {
      web: !!this.oidc.config.web,
      linked: !!row && !!row.id,
      needs_password: !!row && row.needs_password,
    };
  }

  async start(bind: boolean, session: string, ip: string) {
    if (!this.oidc.config.web) throw new DomainError(404, "Not Found");
    await this.limit("web-ip", ip, 60);
    if (bind) await this.identity.actor(session);
    const state = secret(),
      nonce = secret(),
      verifier = secret();
    await this.db.query("DELETE FROM oliverbuild_flows WHERE expires_at<=now()");
    await this.db.query(
      `INSERT INTO oliverbuild_flows(state_hash, verifier_hash, nonce, session_hash, expires_at)
       VALUES($1,$2,$3,$4,now()+interval '10 minutes')`,
      [hash(state), hash(verifier), nonce, bind ? hash(session) : null],
    );
    return { verifier, url: this.oidc.authorize(state, nonce, verifier, bind) };
  }

  async complete(state: string, code: string, verifier: string, session: string) {
    if (!this.oidc.config.web) throw new DomainError(404, "Not Found");
    if (!state || !verifier) throw invalidAssertion();
    const flow = await one(
      this.db,
      `DELETE FROM oliverbuild_flows WHERE state_hash=$1 AND verifier_hash=$2 AND expires_at>now()
       RETURNING nonce, session_hash`,
      [hash(state), hash(verifier)],
    );
    if (!flow || !code || code.length > 2048) throw invalidAssertion();
    if (flow.session_hash && flow.session_hash !== hash(session))
      throw new DomainError(401, "登录状态已变化，请重新登录", "SESSION_CHANGED");
    const claims = await this.oidc.redeem(code, verifier, flow.nonce);
    return this.db.transaction(async (sql) => {
      const { id, user } = await this.resolve(sql, claims, flow.session_hash);
      if (flow.session_hash) return;
      const token = await this.identity.signIn(sql, user.id);
      await sql.query("UPDATE sessions SET oliverbuild_identity_id=$2 WHERE token=$1", [
        hash(token),
        id,
      ]);
      return token;
    });
  }

  async unlink(session: string, password: unknown) {
    const actor = await this.identity.actor(session);
    return this.db.transaction(async (sql) => {
      const link = await one(
        sql,
        "SELECT id FROM oliverbuild_identities WHERE user_id=$1 AND issuer=$2 FOR UPDATE",
        [actor.id, this.oidc.config.issuer],
      );
      const user = await this.session(sql, hash(session));
      if (!link) return { signed_out: false };
      if (user.password === noPassword) {
        requireValue(
          typeof password === "string" && [...password].length >= 10 && [...password].length <= 200,
          400,
          "解除绑定前请设置 10–200 位登录密码",
        );
        await sql.query("UPDATE users SET password=$2 WHERE id=$1", [
          actor.id,
          await passwordRecord(password),
        ]);
      }
      await sql.query("DELETE FROM oliverbuild_grants WHERE identity_id=$1", [link.id]);
      await sql.query("DELETE FROM sessions WHERE oliverbuild_identity_id=$1", [link.id]);
      await sql.query(
        "UPDATE oliverbuild_identities SET user_id=NULL,email_hint_hash=NULL WHERE id=$1",
        [link.id],
      );
      await this.identity.p.audit(sql, actor, "oliverbuild.unlink", link.id);
      return { signed_out: user.oliverbuild_identity_id === link.id };
    });
  }
}
