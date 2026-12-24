/** 跨域会话接口（/api/whoami、/auth/logout）的 CORS 白名单。
 *
 * 站点与 Hub 同属 newenergycoder.club（同站不同源），浏览器会在 credentials: "include"
 * 请求里带上 Hub 的 host-only nec_session Cookie；响应必须回显具体 Origin 并允许凭据。
 */
const VERCEL_PREVIEW_HOST_RE = /^newenergycoder-club-[a-z0-9-]+-necc\.vercel\.app$/;

export function isAllowedHubOrigin(origin: string): boolean {
  if (!origin) return false;
  try {
    const u = new URL(origin);
    if (
      u.protocol === "https:" &&
      (u.hostname === "newenergycoder.club" ||
        u.hostname.endsWith(".newenergycoder.club") ||
        VERCEL_PREVIEW_HOST_RE.test(u.hostname))
    ) {
      return true;
    }
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

export function hubCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin") ?? "";
  if (!isAllowedHubOrigin(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

export function withHubCors(request: Request, response: Response): Response {
  const headers = hubCorsHeaders(request);
  if (Object.keys(headers).length === 0) return response;
  const merged = new Headers(response.headers);
  for (const [key, value] of Object.entries(headers)) merged.set(key, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: merged,
  });
}
