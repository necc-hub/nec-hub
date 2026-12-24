/**
 * 官网 ↔ Hub 一次性 SSO 回跳兑换。
 *
 * 流程：官网打开 hub/?next=<回跳地址> → 飞书 OAuth → Hub 会话建立后 POST /api/sso/handoff
 * 签发 2 分钟一次性码 → 浏览器回跳 <next>?team_session=<code> → 官网 POST /api/sso/exchange
 * 换取当前用户身份（不依赖跨站 Cookie，本地开发也能工作）。
 */
import { json } from "../shared/http";
import { hubCorsHeaders, isAllowedHubOrigin, withHubCors } from "../shared/cors";
import { KV_KEYS } from "../shared/kv-keys";
import { resolveSession } from "../shared/session";
import { resolveUserRole } from "./role";

const SSO_CODE_TTL_SEC = 120;

export interface SsoUser {
  name: string;
  open_id: string;
  avatar_url?: string;
  role: string;
  group: string;
}

interface SsoCodeRecord {
  user: SsoUser;
  origin: string;
  createdAt: number;
}

function jsonWithCors(request: Request, data: unknown, status = 200): Response {
  return withHubCors(
    request,
    new Response(JSON.stringify(data, null, 2), {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    }),
  );
}

function validateNextUrl(raw: unknown, hubOrigin: string): string | null {
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    if (url.origin === hubOrigin) return null;
    if (!isAllowedHubOrigin(url.origin)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export async function handleSsoHandoff(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: hubCorsHeaders(request) });
  if (request.method !== "POST") return jsonWithCors(request, { error: "method not allowed" }, 405);

  const session = await resolveSession(env, request, ctx);
  if (!session) return jsonWithCors(request, { error: "请先登录" }, 401);

  let body: { next?: unknown };
  try {
    body = (await request.json()) as { next?: unknown };
  } catch {
    return jsonWithCors(request, { error: "请求体必须是 JSON" }, 400);
  }
  const next = validateNextUrl(body.next, new URL(request.url).origin);
  if (!next) return jsonWithCors(request, { error: "next 必须是允许的官网地址" }, 400);

  const role = await resolveUserRole(env, session.user, ctx);
  const code = crypto.randomUUID().replace(/-/g, "");
  const record: SsoCodeRecord = {
    user: {
      name: session.user.name,
      open_id: session.user.open_id,
      ...(session.user.avatar_url ? { avatar_url: session.user.avatar_url } : {}),
      role: role.role,
      group: role.group,
    },
    origin: new URL(next).origin,
    createdAt: Date.now(),
  };
  await env.REGISTRY.put(KV_KEYS.ssoCode(code), JSON.stringify(record), { expirationTtl: SSO_CODE_TTL_SEC });
  return jsonWithCors(request, { code, next, expiresIn: SSO_CODE_TTL_SEC });
}

export async function handleSsoExchange(request: Request, env: Env): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: hubCorsHeaders(request) });
  if (request.method !== "POST") return jsonWithCors(request, { error: "method not allowed" }, 405);

  const origin = request.headers.get("origin") ?? "";
  if (!isAllowedHubOrigin(origin)) {
    return jsonWithCors(request, { error: "origin not allowed" }, 403);
  }

  let body: { code?: unknown };
  try {
    body = (await request.json()) as { code?: unknown };
  } catch {
    return jsonWithCors(request, { error: "请求体必须是 JSON" }, 400);
  }
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!code) return jsonWithCors(request, { error: "缺少兑换码" }, 400);

  const key = KV_KEYS.ssoCode(code);
  const raw = await env.REGISTRY.get(key);
  if (!raw) return jsonWithCors(request, { error: "兑换码无效或已过期" }, 401);
  await env.REGISTRY.delete(key);

  let record: SsoCodeRecord;
  try {
    record = JSON.parse(raw) as SsoCodeRecord;
  } catch {
    return jsonWithCors(request, { error: "兑换码无效" }, 401);
  }
  if (!record.user || record.origin !== origin) {
    return jsonWithCors(request, { error: "兑换码与来源不匹配" }, 401);
  }
  return jsonWithCors(request, { authenticated: true, user: record.user });
}
