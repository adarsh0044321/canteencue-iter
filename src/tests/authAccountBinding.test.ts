import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getSupabaseClient,
  saveSupabaseConfig,
  syncCustomAiConfigToProfile,
  syncAvatarPreferenceToProfile,
  syncChatMessageToSupabase,
} from "../services/supabaseClient";

const projectUrl = "http://localhost:54321";
const storageKey = "sb-localhost-auth-token";
const config = { provider: "gemini", apiKey: "synthetic-key", model: "test-model", enableMemory: true };

function sessionFor(id: string) {
  return {
    user: { id, aud: "authenticated" },
    access_token: `token-for-${id}`,
    refresh_token: `refresh-for-${id}`,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    expires_in: 3600,
    token_type: "bearer",
  };
}

describe("Auth account binding", () => {
  const storage = new Map<string, string>();
  const location = { href: "http://localhost:3000/" };
  const replaceState = vi.fn();
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    storage.clear();
    location.href = "http://localhost:3000/";
    replaceState.mockClear();
    fetchMock.mockReset();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    vi.stubGlobal("window", {
      location,
      history: { replaceState },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("document", { visibilityState: "hidden" });
    vi.stubGlobal("fetch", fetchMock);
    saveSupabaseConfig({ url: projectUrl, anonKey: "public-test-key" });
  });

  afterEach(async () => {
    await getSupabaseClient()?.auth.dispose();
    vi.unstubAllGlobals();
  });

  it("ignores a callback code when the browser has no verifier", async () => {
    location.href += "?code=unused-test-code";
    const { data } = await getSupabaseClient()!.auth.getSession();
    expect(data.session).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("exchanges a browser-initiated OAuth code using the verifier retained across navigation", async () => {
    const client = getSupabaseClient()!;
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: location.href, skipBrowserRedirect: true },
    });
    expect(error).toBeNull();
    const challenge = new URL(data.url).searchParams.get("code_challenge");
    expect(challenge).toBeTruthy();
    await client.auth.dispose();

    location.href += "?code=mock-issued-code";
    fetchMock.mockResolvedValueOnce(Response.json(sessionFor("owner")));
    saveSupabaseConfig({ url: projectUrl, anonKey: "public-test-key" });
    const { data: { session } } = await getSupabaseClient()!.auth.getSession();
    expect(session?.user.id).toBe("owner");
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(projectUrl + "/auth/v1/token?grant_type=pkce");
    const body = JSON.parse(String(init?.body));
    expect(body.auth_code).toBe("mock-issued-code");
    expect(body.code_verifier).toEqual(expect.any(String));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.code_verifier));
    expect(Buffer.from(digest).toString("base64url")).toBe(challenge);
    expect(replaceState).toHaveBeenCalledWith(undefined, "", "http://localhost:3000/");
  });

  it("retains the password recovery event through a same-browser PKCE callback", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({}));
    const client = getSupabaseClient()!;
    const { error } = await client.auth.resetPasswordForEmail("student@example.test", {
      redirectTo: location.href,
    });
    expect(error).toBeNull();
    expect(String(fetchMock.mock.calls[0][0])).toContain("/auth/v1/recover?");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).code_challenge).toBeTruthy();
    await client.auth.dispose();

    location.href += "?code=mock-recovery-code";
    fetchMock.mockResolvedValueOnce(Response.json(sessionFor("owner")));
    saveSupabaseConfig({ url: projectUrl, anonKey: "public-test-key" });
    const listener = vi.fn();
    getSupabaseClient()!.auth.onAuthStateChange(listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(
      "PASSWORD_RECOVERY",
      expect.objectContaining({ user: expect.objectContaining({ id: "owner" }) }),
    ));
  });

  it("does not write a draft owned by a different account", async () => {
    storage.set(storageKey, JSON.stringify(sessionFor("other")));
    expect(await syncCustomAiConfigToProfile(config, "owner")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the verified owner's bearer token even when shared storage changes during verification", async () => {
    const owner = sessionFor("owner");
    storage.set(storageKey, JSON.stringify(owner));
    fetchMock.mockImplementationOnce(async () => {
      storage.set(storageKey, JSON.stringify(sessionFor("other")));
      return Response.json(owner.user);
    }).mockResolvedValueOnce(Response.json(owner.user));

    expect(await syncCustomAiConfigToProfile(config, "owner")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchMock.mock.calls) {
      expect(String(url)).toBe(projectUrl + "/auth/v1/user");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer " + owner.access_token);
    }
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: "PUT",
      body: JSON.stringify({
        data: {
          custom_ai_config: {
            provider: config.provider,
            apiKey: "",
            hasStoredSecret: true,
            model: config.model,
            enableMemory: config.enableMemory,
          },
        },
      }),
    });
  });

  it("refuses to write when the server identifies a different token owner", async () => {
    storage.set(storageKey, JSON.stringify(sessionFor("owner")));
    fetchMock.mockResolvedValueOnce(Response.json(sessionFor("other").user));

    expect(await syncCustomAiConfigToProfile(config, "owner")).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.method).toBe("GET");
  });

  it("refuses cross-account avatar preference and chat sync writes when active session changes", async () => {
    storage.set(storageKey, JSON.stringify(sessionFor("other")));

    expect(await syncAvatarPreferenceToProfile("boba_kitty", true, "owner")).toBe(false);
    await syncChatMessageToSupabase(
      "session_owner_1",
      { id: "msg_1", sender: "user", text: "Veg Thali", timestamp: Date.now() },
      "owner@gmail.com",
      "Veg Thali",
      "owner"
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
