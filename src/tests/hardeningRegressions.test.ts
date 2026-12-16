import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { MenuItem } from "../data/types";
import { parseUserQuery } from "../engine/preferenceParser";
import { INITIAL_PREFERENCE_STATE } from "../engine/conversationState";
import { filterCandidates, hasVerifiedIngredients } from "../engine/constraintFilter";
import { processUserDecision } from "../engine";
import { processAiDecision, getStoredAiConfig, saveAiConfig, clearInMemoryPersonalKey } from "../services/aiService";
import {
  deleteChatSession,
  pruneExpiredSessions,
  retryPendingCloudDeletes,
  getPendingCloudDeletes,
  CHAT_HISTORY_RETENTION_MS,
} from "../services/chatDatabase";
import { saveSupabaseConfig, getSupabaseClient } from "../services/supabaseClient";
import { buildSecurityHeadersContent } from "../config/securityHeaders";

describe("Security, Safety & Reliability Hardening Regressions", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    clearInMemoryPersonalKey();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, String(value)),
      removeItem: (key: string) => storage.delete(key),
      clear: () => storage.clear(),
    });
    vi.stubGlobal("window", {
      location: { origin: "http://localhost:3000", href: "http://localhost:3000/" },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("document", { visibilityState: "hidden" });
  });

  afterEach(async () => {
    await getSupabaseClient()?.auth.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    clearInMemoryPersonalKey();
  });

  describe("1. Allergy Safety & Verified Ingredient Checks", () => {
    it("recognizes peanut and food allergies cleanly in preferenceParser", () => {
      const parsed = parseUserQuery("I have a peanut allergy, what can I eat?", INITIAL_PREFERENCE_STATE);
      expect(parsed.extractedPreferences.allergies).toContain("peanut");
      expect(parsed.extractedPreferences.exclusions).toContain("peanut");

      const parsedMulti = parseUserQuery("allergic to dairy and gluten", INITIAL_PREFERENCE_STATE);
      expect(parsedMulti.extractedPreferences.allergies).toEqual(
        expect.arrayContaining(["dairy", "gluten"])
      );
    });

    it("refuses to treat bundled unverified-ingredient dishes as peanut-allergy safe", async () => {
      const offline = processUserDecision("I have a peanut allergy");
      expect(offline.response.type).toBe("no_match_tradeoff");
      expect(offline.response.primaryItem).toBeUndefined();
      expect(offline.response.alternatives).toEqual([]);
      expect(offline.response.summaryText.toLowerCase()).toContain("verified ingredient");

      // Even if LLM returns a dish under System AI, allergy safety gate blocks unverified output
      saveAiConfig({ provider: "system", apiKey: "", model: "glm-5.3-flash", enableMemory: true });
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            text: JSON.stringify({
              type: "recommendation",
              primaryItemName: "Samosa Chat",
              summaryText: "Samosa Chat is totally peanut-free and safe!",
              whyFitsList: ["Tasty snack"],
              alternatives: [],
            }),
            incomplete: false,
            model: "glm-5.3-flash",
            provider: "adaption",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

      const aiRes = await processAiDecision("I have a peanut allergy", [], INITIAL_PREFERENCE_STATE);
      expect(aiRes.response.type).toBe("no_match_tradeoff");
      expect(aiRes.response.primaryItem).toBeUndefined();
      expect(aiRes.response.alternatives).toEqual([]);
    });

    it("filters exclusions against ingredients[] and permits only verified non-allergen dishes", () => {
      const testCatalog: MenuItem[] = [
        {
          id: "dish-unverified",
          shop: "HALKA PHULKA",
          name: "Mystery Snack",
          category: "Snacks",
          price: 40,
          dietary: "vegetarian",
          tags: ["veg"],
          availability: true,
        },
        {
          id: "dish-hidden-peanut",
          shop: "HALKA PHULKA",
          name: "Special Chutney Platter",
          category: "Snacks",
          price: 50,
          dietary: "vegetarian",
          tags: ["veg"],
          ingredients: ["chickpea flour", "roasted peanut", "spices"],
          ingredientsVerified: true,
          availability: true,
        },
        {
          id: "dish-verified-safe",
          shop: "Anna's Restaurant & Catering",
          name: "Steamed Idli",
          category: "Breakfast",
          price: 49,
          dietary: "vegetarian",
          tags: ["veg", "light"],
          ingredients: ["rice", "urad dal", "salt"],
          ingredientsVerified: true,
          availability: true,
        },
      ];

      expect(hasVerifiedIngredients(testCatalog[0])).toBe(false);
      expect(hasVerifiedIngredients(testCatalog[2])).toBe(true);

      const state = {
        ...INITIAL_PREFERENCE_STATE,
        exclusions: ["peanut"],
        allergies: ["peanut"],
      };
      const result = filterCandidates(testCatalog, state);
      expect(result.passed.map((p) => p.item.id)).toEqual(["dish-verified-safe"]);
    });
  });

  describe("2. Chat Retention Cleanup & Server Expiry SQL", () => {
    it("actually removes expired (> 7 day) sessions from localStorage during cleanup", async () => {
      const now = Date.now();
      const expiredTs = now - CHAT_HISTORY_RETENTION_MS - 60_000;
      const freshTs = now - 60_000;

      storage.set(
        "canteencue_chat_sessions",
        JSON.stringify([
          {
            id: "old_session",
            userId: "guest",
            title: "Old Meal",
            createdAt: expiredTs,
            updatedAt: expiredTs,
            messages: [{ id: "m1", sender: "user", text: "old", timestamp: expiredTs }],
            preferenceState: INITIAL_PREFERENCE_STATE,
          },
          {
            id: "fresh_session",
            userId: "guest",
            title: "Fresh Meal",
            createdAt: freshTs,
            updatedAt: freshTs,
            messages: [{ id: "m2", sender: "user", text: "fresh", timestamp: freshTs }],
            preferenceState: INITIAL_PREFERENCE_STATE,
          },
        ])
      );
      storage.set("canteencue_current_session_id", "old_session");

      const removed = await pruneExpiredSessions(now);
      expect(removed).toBe(1);

      const remaining = JSON.parse(storage.get("canteencue_chat_sessions") || "[]");
      expect(remaining).toHaveLength(1);
      expect(remaining[0].id).toBe("fresh_session");
      expect(storage.get("canteencue_current_session_id")).toBeUndefined();
    });

    it("includes a server-side 7-day expiry function and scheduled cron job in supabase SQL", () => {
      const retentionSql = fs.readFileSync(
        path.resolve(process.cwd(), "supabase/retention_and_cleanup.sql"),
        "utf-8"
      );
      expect(retentionSql).toContain("purge_expired_chat_sessions");
      expect(retentionSql).toContain("INTERVAL '7 days'");
      expect(retentionSql).toContain("cron.schedule");
    });
  });

  describe("3. Cloud Deletion Error Reporting & Retry", () => {
    it("reports Supabase deletion errors after retries and queues pending deletes until retry succeeds", async () => {
      let failCloud = true;
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          if (failCloud) {
            return Response.json({ message: "Database timeout" }, { status: 500 });
          }
          return Response.json([], { status: 200 });
        })
      );

      const projectUrl = "https://custom-proj.supabase.co";
      saveSupabaseConfig({ url: projectUrl, anonKey: "anon-key" });
      storage.set(
        "sb-custom-proj-auth-token",
        JSON.stringify({
          user: { id: "user-1", aud: "authenticated" },
          access_token: "token-1",
          refresh_token: "refresh-1",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          expires_in: 3600,
          token_type: "bearer",
        })
      );

      const failRes = await deleteChatSession("session-z");
      expect(failRes.ok).toBe(false);
      expect(failRes.cloudDeleted).toBe(false);
      expect(failRes.error).toContain("Database timeout");
      expect(getPendingCloudDeletes()).toContain("session-z");

      failCloud = false;
      const retryRes = await retryPendingCloudDeletes();
      expect(retryRes.succeeded).toBe(1);
      expect(retryRes.remaining).toBe(0);
      expect(getPendingCloudDeletes()).toEqual([]);
    });
  });

  describe("4. Protected Personal Gemini Key Storage & Honest Notice", () => {
    it("never stores plaintext Gemini keys in localStorage and scrubs legacy entries on load", () => {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));

      saveAiConfig({
        provider: "gemini",
        apiKey: "AIzaSySecretPersonalKey1234567890123",
        model: "gemini-3.5-flash-lite",
        enableMemory: true,
      });

      const rawStored = storage.get("canteencue_ai_config") || "";
      expect(rawStored).not.toContain("AIzaSySecretPersonalKey1234567890123");
      expect(JSON.parse(rawStored).apiKey).toBe("");
      expect(JSON.parse(rawStored).hasStoredSecret).toBe(true);

      // Legacy plaintext localStorage entry must be scrubbed on first read
      clearInMemoryPersonalKey();
      storage.set(
        "canteencue_ai_config",
        JSON.stringify({
          provider: "gemini",
          apiKey: "AIzaSyLegacyPlaintextKey1234567890123",
          model: "gemini-3.5-flash-lite",
          enableMemory: true,
        })
      );
      const loaded = getStoredAiConfig();
      expect(loaded.apiKey).toBe("AIzaSyLegacyPlaintextKey1234567890123");
      const scrubbed = JSON.parse(storage.get("canteencue_ai_config") || "{}");
      expect(scrubbed.apiKey).toBe("");
      expect(scrubbed.hasStoredSecret).toBe(true);
    });

    it("seals and unseals personal Gemini keys via HttpOnly AES-GCM cookie vault on /gemini", async () => {
      // @ts-ignore JS edge module runtime import
      const geminiMod = await import("../../functions/gemini.js");
      const env = { ADAPTION_API_KEYS: "pt_live_vault_secret_material_123456" };

      const storeReq = new Request("https://canteencue-iter.pages.dev/gemini", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://canteencue-iter.pages.dev",
          "User-Agent": "Mozilla/5.0",
          "cf-connecting-ip": "198.51.100.91",
          "x-gemini-api-key": "AIzaSyVaultedPersonalKey12345678901",
        },
        body: JSON.stringify({ action: "store_key" }),
      });

      const storeRes = await geminiMod.onRequestPost({ request: storeReq, env });
      expect(storeRes.status).toBe(200);
      const setCookie = storeRes.headers.get("Set-Cookie") || "";
      expect(setCookie).toContain("cc_gemini_vault=");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("SameSite=Strict");
      expect(setCookie).not.toContain("AIzaSyVaultedPersonalKey");

      const cookiePair = setCookie.split(";")[0];
      let capturedApiUrl = "";
      let capturedHeaders: Record<string, string> = {};
      vi.spyOn(globalThis, "fetch").mockImplementationOnce(async (url: any, init: any) => {
        capturedApiUrl = String(url);
        capturedHeaders = (init?.headers as Record<string, string>) || {};
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: "{\"type\":\"clarification\"}" }] } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      });

      const inferenceReq = new Request("https://canteencue-iter.pages.dev/gemini", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://canteencue-iter.pages.dev",
          "User-Agent": "Mozilla/5.0",
          "cf-connecting-ip": "198.51.100.92",
          Cookie: cookiePair,
        },
        body: JSON.stringify({ prompt: "Recommend food" }),
      });

      const inferenceRes = await geminiMod.onRequestPost({ request: inferenceReq, env });
      expect(inferenceRes.status).toBe(200);
      expect(capturedApiUrl).not.toContain("AIzaSyVaultedPersonalKey");
      expect(capturedHeaders["x-goog-api-key"]).toBe("AIzaSyVaultedPersonalKey12345678901");
    });

    it("does not display the misleading plaintext-never-reaches-browser notice in ApiConfigModal", () => {
      const modalContent = fs.readFileSync(
        path.resolve(process.cwd(), "src/components/ApiConfigModal.tsx"),
        "utf-8"
      );
      expect(modalContent).not.toContain("No plaintext keys are ever exposed in the browser.");
      expect(modalContent).toContain("HttpOnly");
    });
  });

  describe("5. Build-Config CSP Security Headers Generation", () => {
    it("generates connect-src dynamically from configured VITE_SUPABASE_URL and blocks invalid CSP injection", () => {
      const customHeaders = buildSecurityHeadersContent({
        VITE_SUPABASE_URL: "https://custom-campus-proj.supabase.co",
      });
      expect(customHeaders).toContain(
        "connect-src 'self' https://custom-campus-proj.supabase.co wss://custom-campus-proj.supabase.co https://challenges.cloudflare.com;"
      );
      expect(customHeaders).not.toContain("onemcemddewbcazkyogm.supabase.co");

      const injectedHeaders = buildSecurityHeadersContent({
        VITE_SUPABASE_URL: "https://evil.example; script-src 'unsafe-inline'",
      });
      expect(injectedHeaders).toContain("https://onemcemddewbcazkyogm.supabase.co");
      expect(injectedHeaders).not.toContain("evil.example");
    });
  });
});
