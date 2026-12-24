import { describe, expect, it } from "vitest";
import { handleLogout, handleWhoami } from "../auth/handlers";
import { createMockEnv } from "./mock-env";

function env() {
  return createMockEnv() as unknown as Env;
}

describe("/api/whoami CORS 凭据会话", () => {
  it("允许官网来源携带 Hub 会话 Cookie 读取登录态", async () => {
    const req = new Request("https://hub.newenergycoder.club/api/whoami", {
      headers: { origin: "https://www.newenergycoder.club" },
    });
    const res = await handleWhoami(req, env());
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://www.newenergycoder.club");
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
    expect(res.headers.get("vary")).toBe("origin");
    expect(await res.json()).toEqual({ authenticated: false, user: null });
  });

  it("预检请求返回 204 并回显白名单来源", async () => {
    const req = new Request("https://hub.newenergycoder.club/api/whoami", {
      method: "OPTIONS",
      headers: { origin: "http://127.0.0.1:5205" },
    });
    const res = await handleWhoami(req, env());
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:5205");
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("允许官网 Vercel Preview 来源，但拒绝其他 vercel.app", async () => {
    const preview = new Request("https://hub.newenergycoder.club/api/whoami", {
      headers: { origin: "https://newenergycoder-club-abc123-necc.vercel.app" },
    });
    const res = await handleWhoami(preview, env());
    expect(res.headers.get("access-control-allow-origin")).toBe("https://newenergycoder-club-abc123-necc.vercel.app");
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");

    const other = new Request("https://hub.newenergycoder.club/api/whoami", {
      headers: { origin: "https://evil.vercel.app" },
    });
    const otherRes = await handleWhoami(other, env());
    expect(otherRes.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("非白名单来源不返回 CORS 放行头", async () => {
    const req = new Request("https://hub.newenergycoder.club/api/whoami", {
      headers: { origin: "https://evil.example.com" },
    });
    const res = await handleWhoami(req, env());
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("登出接口同样允许官网跨域调用", async () => {
    const req = new Request("https://hub.newenergycoder.club/auth/logout", {
      method: "POST",
      headers: { origin: "https://newenergycoder.club" },
    });
    const res = await handleLogout(req, env());
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://newenergycoder.club");
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
  });
});
