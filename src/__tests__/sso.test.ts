import { describe, expect, it } from "vitest";
import { handleSsoExchange, handleSsoHandoff } from "../auth/sso";
import { KV_KEYS } from "../shared/kv-keys";
import { createMockEnv } from "./mock-env";

function setup() {
  const env = createMockEnv();
  const store = new Map<string, string>();
  env.REGISTRY.get.mockImplementation((key: string, type?: string) => {
    const v = store.get(key);
    if (v == null) return Promise.resolve(null);
    return Promise.resolve(type === "json" ? JSON.parse(v) : v);
  });
  env.REGISTRY.put.mockImplementation((key: string, value: string) => {
    store.set(key, value);
    return Promise.resolve();
  });
  env.REGISTRY.delete.mockImplementation((key: string) => {
    store.delete(key);
    return Promise.resolve();
  });
  store.set(
    KV_KEYS.session("sid-1"),
    JSON.stringify({
      name: "张三",
      open_id: "ou_test",
      avatar_url: "",
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + 3600_000,
    }),
  );
  return { env: env as unknown as Env, store };
}

const NEXT = "http://127.0.0.1:5173/robopedia?tab=suppliers";

describe("官网 ↔ Hub SSO 回跳兑换", () => {
  it("已登录 Hub 会话可签发回跳码，官网用同源码换取身份", async () => {
    const { env } = setup();
    const handoff = await handleSsoHandoff(
      new Request("https://hub.newenergycoder.club/api/sso/handoff", {
        method: "POST",
        headers: { cookie: "nec_session=sid-1", "content-type": "application/json" },
        body: JSON.stringify({ next: NEXT }),
      }),
      env,
    );
    expect(handoff.status).toBe(200);
    const { code, next } = (await handoff.json()) as { code: string; next: string };
    expect(code).toMatch(/^[0-9a-f]{32}$/);
    expect(next).toBe(NEXT);

    const exchange = await handleSsoExchange(
      new Request("https://hub.newenergycoder.club/api/sso/exchange", {
        method: "POST",
        headers: { origin: "http://127.0.0.1:5173", "content-type": "application/json" },
        body: JSON.stringify({ code }),
      }),
      env,
    );
    expect(exchange.status).toBe(200);
    expect(exchange.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:5173");
    expect(exchange.headers.get("access-control-allow-credentials")).toBe("true");
    const data = (await exchange.json()) as { authenticated: boolean; user: { name: string; open_id: string; role: string } };
    expect(data.authenticated).toBe(true);
    expect(data.user.name).toBe("张三");
    expect(data.user.open_id).toBe("ou_test");
    expect(data.user.role).toBe("队员");
  });

  it("兑换码一次性使用，重放被拒绝", async () => {
    const { env } = setup();
    const handoff = await handleSsoHandoff(
      new Request("https://hub.newenergycoder.club/api/sso/handoff", {
        method: "POST",
        headers: { cookie: "nec_session=sid-1", "content-type": "application/json" },
        body: JSON.stringify({ next: NEXT }),
      }),
      env,
    );
    const { code } = (await handoff.json()) as { code: string };
    const makeExchange = () =>
      handleSsoExchange(
        new Request("https://hub.newenergycoder.club/api/sso/exchange", {
          method: "POST",
          headers: { origin: "http://127.0.0.1:5173", "content-type": "application/json" },
          body: JSON.stringify({ code }),
        }),
        env,
      );
    expect((await makeExchange()).status).toBe(200);
    expect((await makeExchange()).status).toBe(401);
  });

  it("限制回跳地址与兑换来源", async () => {
    const { env } = setup();
    const badHandoff = await handleSsoHandoff(
      new Request("https://hub.newenergycoder.club/api/sso/handoff", {
        method: "POST",
        headers: { cookie: "nec_session=sid-1", "content-type": "application/json" },
        body: JSON.stringify({ next: "https://evil.example.com/steal" }),
      }),
      env,
    );
    expect(badHandoff.status).toBe(400);

    const handoff = await handleSsoHandoff(
      new Request("https://hub.newenergycoder.club/api/sso/handoff", {
        method: "POST",
        headers: { cookie: "nec_session=sid-1", "content-type": "application/json" },
        body: JSON.stringify({ next: NEXT }),
      }),
      env,
    );
    const { code } = (await handoff.json()) as { code: string };
    const badOrigin = await handleSsoExchange(
      new Request("https://hub.newenergycoder.club/api/sso/exchange", {
        method: "POST",
        headers: { origin: "https://evil.example.com", "content-type": "application/json" },
        body: JSON.stringify({ code }),
      }),
      env,
    );
    expect(badOrigin.status).toBe(403);

    const wrongOrigin = await handleSsoExchange(
      new Request("https://hub.newenergycoder.club/api/sso/exchange", {
        method: "POST",
        headers: { origin: "https://newenergycoder.club", "content-type": "application/json" },
        body: JSON.stringify({ code }),
      }),
      env,
    );
    expect(wrongOrigin.status).toBe(401);
  });

  it("未登录会话不能签发回跳码", async () => {
    const { env } = setup();
    const res = await handleSsoHandoff(
      new Request("https://hub.newenergycoder.club/api/sso/handoff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ next: NEXT }),
      }),
      env,
    );
    expect(res.status).toBe(401);
  });
});
