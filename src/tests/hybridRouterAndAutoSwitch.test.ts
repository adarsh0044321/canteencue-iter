import { describe, it, expect, vi, afterEach } from "vitest";

// Polyfill localStorage and window for node test runner
const storageMap = new Map<string, string>();
const mockLocalStorage = {
  getItem: (key: string) => storageMap.get(key) || null,
  setItem: (key: string, value: string) => storageMap.set(key, String(value)),
  removeItem: (key: string) => storageMap.delete(key),
  clear: () => storageMap.clear(),
};
(globalThis as any).localStorage = mockLocalStorage;
(globalThis as any).window = { location: { origin: "http://localhost:3000", href: "" } };

import {
  isFoodRelatedQuery,
  isOfflineEngineConfidentlyCatching,
  routeUserDecision,
} from "../services/hybridRouter";
import { processUserDecision } from "../engine";
import { INITIAL_PREFERENCE_STATE } from "../engine/conversationState";
import * as aiService from "../services/aiService";

describe("Hybrid Router & Auto-Switching to Online AI", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockLocalStorage.clear();
  });

  describe("1. isFoodRelatedQuery (Non-food guard for rate limiting)", () => {
    it("recognizes food, canteen, and dining queries as food-related", () => {
      expect(isFoodRelatedQuery("damnnnn dosa isn't light")).toBe(true);
      expect(isFoodRelatedQuery("okay maybe somethinh more lighter")).toBe(true);
      expect(isFoodRelatedQuery("pizza")).toBe(true);
      expect(isFoodRelatedQuery("burger")).toBe(true);
      expect(isFoodRelatedQuery("I want vegetarian food under ₹80")).toBe(true);
      expect(isFoodRelatedQuery("Can I get Veg Roll?")).toBe(true);
      expect(isFoodRelatedQuery("Something spicy and filling in 10 mins")).toBe(true);
      expect(isFoodRelatedQuery("Show Maggie Point menu")).toBe(true);
      expect(isFoodRelatedQuery("cold coffee from iter juice")).toBe(true);
    });

    it("identifies non-food queries (coding, homework, trivia, weather) as NOT food-related", () => {
      expect(isFoodRelatedQuery("write python code for binary search")).toBe(false);
      expect(isFoodRelatedQuery("who is the prime minister of India")).toBe(false);
      expect(isFoodRelatedQuery("what is the capital of France")).toBe(false);
      expect(isFoodRelatedQuery("tell me a joke about dogs")).toBe(false);
      expect(isFoodRelatedQuery("solve this math equation: x^2 + 5x = 0")).toBe(false);
      expect(isFoodRelatedQuery("how to build a react website")).toBe(false);
      expect(isFoodRelatedQuery("what is the weather in Delhi")).toBe(false);
    });

    it("allows standard commands and conversational follow-ups", () => {
      expect(isFoodRelatedQuery("hello")).toBe(true);
      expect(isFoodRelatedQuery("why did you choose this")).toBe(true);
      expect(isFoodRelatedQuery("anything better")).toBe(true);
      expect(isFoodRelatedQuery("not this", [{ id: "1", sender: "user", timestamp: 1, text: "dosa" }])).toBe(true);
      expect(isFoodRelatedQuery("nahh something else would be better")).toBe(true);
      expect(isFoodRelatedQuery("give me something else")).toBe(true);
      expect(isFoodRelatedQuery("what else do you have")).toBe(true);
      // Quick-order starter chips, time-only, intros, and memory queries
      expect(isFoodRelatedQuery("I have ₹50")).toBe(true);
      expect(isFoodRelatedQuery("I have ₹100")).toBe(true);
      expect(isFoodRelatedQuery("I have ₹150")).toBe(true);
      expect(isFoodRelatedQuery("I have 15 minutes")).toBe(true);
      expect(isFoodRelatedQuery("something quick in 5 minutes")).toBe(true);
      expect(isFoodRelatedQuery("my name is jai singh")).toBe(true);
      expect(isFoodRelatedQuery("do u remember what u recommended me last time I liked it")).toBe(true);
      expect(isFoodRelatedQuery("heyy ther suggest me somntng")).toBe(true);
      expect(isFoodRelatedQuery("heyy ther")).toBe(true);
    });

    it("avoids locking every broad budget/time query onto Korean Paneer Wrap", () => {
      const r100 = processUserDecision("I have ₹100", INITIAL_PREFERENCE_STATE);
      const r150 = processUserDecision("I have ₹150", INITIAL_PREFERENCE_STATE);
      const r15m = processUserDecision("I have 15 minutes", INITIAL_PREFERENCE_STATE);
      const picks = [
        r100.response.primaryItem?.item.name,
        r150.response.primaryItem?.item.name,
        r15m.response.primaryItem?.item.name,
      ];
      expect(picks.every(Boolean)).toBe(true);
      expect(picks.every((n) => n === "Korean Paneer Wrap")).toBe(false);
    });
  });

  describe("2. Rate Limiting: Intercepts Non-Food Queries Without Sending to LLM", () => {
    it("blocks non-food query offline with specialized redirection", async () => {
      const processAiSpy = vi.spyOn(aiService, "processAiDecision");

      const result = await routeUserDecision(
        "write me python code for binary search",
        [],
        INITIAL_PREFERENCE_STATE
      );

      expect(result.source).toBe("deterministic_engine");
      expect(result.response.type).toBe("redirect");
      expect(result.response.summaryText).toContain("I am CanteenCue");
      expect(result.response.summaryText).toContain("campus canteen food decision assistant");
      expect(processAiSpy).not.toHaveBeenCalled();
    });
  });

  describe("3. isOfflineEngineConfidentlyCatching & Auto-Switching", () => {
    it("confidently catches standard budget and dietary constraints offline to save API quota", () => {
      const offline1 = processUserDecision("I have ₹100");
      expect(isOfflineEngineConfidentlyCatching("I have ₹100", offline1)).toBe(true);

      const offline2 = processUserDecision("Vegetarian food under ₹80");
      expect(isOfflineEngineConfidentlyCatching("Vegetarian food under ₹80", offline2)).toBe(true);

      const offline3 = processUserDecision("Can I get Veg Roll?");
      expect(isOfflineEngineConfidentlyCatching("Can I get Veg Roll?", offline3)).toBe(true);
    });

    it("flags off-menu items, negation, and clarification as NOT caught by offline model", () => {
      const offlinePizza = processUserDecision("pizza");
      expect(isOfflineEngineConfidentlyCatching("pizza", offlinePizza)).toBe(true);

      const offlineShawarma = processUserDecision("shawarma");
      expect(isOfflineEngineConfidentlyCatching("shawarma", offlineShawarma)).toBe(false);

      const offlineDosaNegation = processUserDecision("damnnnn dosa isn't light");
      expect(isOfflineEngineConfidentlyCatching("damnnnn dosa isn't light", offlineDosaNegation)).toBe(false);

      const offlineLighter = processUserDecision("okay maybe somethinh more lighter");
      expect(isOfflineEngineConfidentlyCatching("okay maybe somethinh more lighter", offlineLighter)).toBe(false);
    });

    it("auto-switches to System AI (Adaption AI) with zero client API keys required", async () => {
      vi.spyOn(aiService, "getStoredAiConfig").mockReturnValue({
        provider: "system",
        apiKey: "",
        model: aiService.ADAPTION_DEFAULT_MODEL,
        enableMemory: true,
      });

      const mockAiResponse = {
        response: {
          type: "clarification" as const,
          summaryText: "We don't serve shawarma at the canteen, but I recommend checking out our Crispy Paneer Wrap or Paneer Pizza!",
          whyFitsList: ["Shawarma not on menu", "Campus wraps & pizza available"],
          alternatives: [],
          suggestedFollowUps: ["Show URBAN FLAVOURS menu", "What rolls do you have?"],
          activePreferences: INITIAL_PREFERENCE_STATE,
        },
        nextState: INITIAL_PREFERENCE_STATE,
      };

      const processAiSpy = vi.spyOn(aiService, "processAiDecision").mockResolvedValue(mockAiResponse);

      const result = await routeUserDecision("shawarma", [], INITIAL_PREFERENCE_STATE);

      expect(result.source).toBe("live_llm");
      expect(processAiSpy).toHaveBeenCalledWith("shawarma", [], INITIAL_PREFERENCE_STATE, undefined);
      expect(result.response.summaryText).toContain("We don't serve shawarma");
    });

    it("displays live AI clarification response without forcing food items", async () => {
      vi.spyOn(aiService, "getStoredAiConfig").mockReturnValue({
        provider: "system",
        apiKey: "",
        model: aiService.ADAPTION_DEFAULT_MODEL,
        enableMemory: true,
      });

      const mockAiUnsureResponse = {
        response: {
          type: "clarification" as const,
          summaryText: "I'm sorry, I don't quite understand what kind of food you're looking for. Tell me your budget or craving!",
          whyFitsList: [],
          alternatives: [],
          suggestedFollowUps: ["I have ₹100", "Vegetarian food under ₹80"],
          activePreferences: INITIAL_PREFERENCE_STATE,
        },
        nextState: INITIAL_PREFERENCE_STATE,
      };

      vi.spyOn(aiService, "processAiDecision").mockResolvedValue(mockAiUnsureResponse);

      const result = await routeUserDecision("what about zebra food with dragonfruit salsa", [], INITIAL_PREFERENCE_STATE);

      expect(result.source).toBe("live_llm");
      expect(result.response.type).toBe("clarification");
      expect(result.response.summaryText).toContain("I don't quite understand");
      expect(result.response.primaryItem).toBeUndefined();
    });
  });

  describe("4. Offline Engine Fallback When Live AI Not Configured", () => {
    it("handles on-menu items like 'pizza' directly and truly off-menu items like 'shawarma' gracefully", () => {
      const pizzaResult = processUserDecision("pizza");
      expect(pizzaResult.response.type).toBe("recommendation");
      expect(pizzaResult.response.primaryItem?.item.name).toBe("Paneer Pizza");
      expect(pizzaResult.response.primaryItem?.item.shop).toBe("URBAN FLAVOURS");

      const shawarmaResult = processUserDecision("shawarma");
      expect(shawarmaResult.response.type).toBe("recommendation");
      expect(shawarmaResult.response.summaryText).toContain("isn't served at the campus canteens");
      expect(shawarmaResult.response.summaryText).toContain("Maggi");
      expect(shawarmaResult.response.primaryItem).toBeDefined();
    });

    it("parses typo 'somethinh' and 'lighter' into light craving", () => {
      const result = processUserDecision("okay maybe somethinh more lighter");
      expect(result.nextState.craving).toContain("light");
      expect(result.response.type).toBe("recommendation");
    });

    it("excludes dosa when user negates 'damnnnn dosa isn't light'", () => {
      const result = processUserDecision("damnnnn dosa isn't light");
      expect(result.nextState.exclusions).toContain("dosa");
      if (result.response.primaryItem) {
        expect(result.response.primaryItem.item.name.toLowerCase()).not.toContain("dosa");
      }
    });

    it("switches to alternative and explicitly references previous item on 'nahh something else would be better'", () => {
      const initialDecision = processUserDecision("how about something from halka phulka");
      expect(initialDecision.response.primaryItem).toBeDefined();
      const lastPrimary = initialDecision.response.primaryItem!;

      const switchResult = processUserDecision("nahh something else would be better", initialDecision.nextState, lastPrimary);
      expect(switchResult.response.type).toBe("recommendation");
      expect(switchResult.response.summaryText).toContain(`Skipping ${lastPrimary.item.name}`);
      expect(switchResult.nextState.exclusions).toContain(lastPrimary.item.name);
      expect(switchResult.response.primaryItem?.item.name).not.toBe(lastPrimary.item.name);
    });
  });

  describe("5. Custom Google Gemini Key Mode & Legacy Config Migration", () => {
    it("validates only Google AI Studio keys and blocks OpenAI/Adaption/malformed keys", () => {
      expect(aiService.validateGeminiCustomApiKey("AIzaSyValidCustomKeyExample1234567890").isValid).toBe(true);
      expect(aiService.validateGeminiCustomApiKey("AQ.ExampleDummyGoogleAiKeyToken12345678").isValid).toBe(true);

      const adaptCheck = aiService.validateGeminiCustomApiKey("pt_live_exampledummykey1234567890abcdef123456");
      expect(adaptCheck.isValid).toBe(false);
      expect(adaptCheck.reason).toContain("System Settings");

      const openAiCheck = aiService.validateGeminiCustomApiKey("sk-proj-1234567890abcdefghijklmnopqrstuvwxyz");
      expect(openAiCheck.isValid).toBe(false);
      expect(openAiCheck.reason).toContain("OpenAI");
    });

    it("migrates legacy OpenAI and empty-key Gemini configs cleanly to System Adaption AI without trials", () => {
      mockLocalStorage.setItem(
        "canteencue_ai_config",
        JSON.stringify({ provider: "openai", apiKey: "sk-old-key", model: "gpt-4o", enableMemory: true })
      );
      const migratedOpenAi = aiService.getStoredAiConfig();
      expect(migratedOpenAi.provider).toBe("system");
      expect(migratedOpenAi.apiKey).toBe("");
      expect(migratedOpenAi.model).toBe("glm-5.3-flash");

      mockLocalStorage.setItem(
        "canteencue_ai_config",
        JSON.stringify({ provider: "gemini", apiKey: "", model: "gemini-2.5-flash", enableMemory: true })
      );
      const migratedEmptyGemini = aiService.getStoredAiConfig();
      expect(migratedEmptyGemini.provider).toBe("system");
      expect(migratedEmptyGemini.apiKey).toBe("");
      expect(migratedEmptyGemini.model).toBe("glm-5.3-flash");

      mockLocalStorage.setItem(
        "canteencue_ai_config",
        JSON.stringify({
          provider: "gemini",
          apiKey: "AIzaSyCustomUserKeyExample1234567890",
          model: "gemini-2.5-flash",
          enableMemory: true,
        })
      );
      const upgradedGemini = aiService.getStoredAiConfig();
      expect(upgradedGemini.provider).toBe("gemini");
      expect(upgradedGemini.model).toBe("gemini-3.5-flash-lite");
    });

    it("parses raw JSON, thinking tags, truncated JSON, and natural prose without error", () => {
      const fenced = "<think>reasoning step</think>\n```json\n{\"type\":\"recommendation\",\"primaryItemName\":\"Paneer Roll\",\"summaryText\":\"Try Paneer Roll\"}\n```";
      const parsed = aiService.parseLlmJsonSafely(fenced);
      expect(parsed.type).toBe("recommendation");
      expect(parsed.primaryItemName).toBe("Paneer Roll");

      const truncated = "{\"type\":\"recommendation\",\"primaryItemName\":\"Italiano Maggi\",\"summaryText\":\"Go for Italiano Maggi under ₹90!\"";
      const recoveredTruncated = aiService.parseLlmJsonSafely(truncated);
      expect(recoveredTruncated.type).toBe("recommendation");
      expect(recoveredTruncated.primaryItemName).toBe("Italiano Maggi");
      expect(recoveredTruncated.summaryText).toContain("Italiano Maggi");

      const plainProse = "I recommend grabbing a Paneer Roll from Anna's Restaurant since it takes only ~10 minutes!";
      const recoveredProse = aiService.parseLlmJsonSafely(plainProse);
      expect(recoveredProse.type).toBe("recommendation");
      expect(recoveredProse.primaryItemName).toBe("Paneer Roll");

      const dirtyText = "[Recommended: Chilly Veg Manchurian at ₹100] Got it — no more dry stuff! [MARK_UNAVAILABLE]";
      expect(aiService.cleanUserFacingSummaryText(dirtyText)).toBe("Got it — no more dry stuff!");
    });

    it("hides technical proxy/JSON errors from end users under System Settings via silent offline degradation", async () => {
      mockLocalStorage.setItem(
        "canteencue_ai_config",
        JSON.stringify({ provider: "system", apiKey: "", model: "glm-5.3-flash", enableMemory: true })
      );

      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "Upstream malformed output" } }), { status: 502 })
      );

      const res = await aiService.processAiDecision("what should i eat today bestie", [], INITIAL_PREFERENCE_STATE);
      expect(res.response.apiErrorDetails).toBeUndefined();
      expect(res.response.summaryText).not.toContain("Live AI Service Notice");
      expect(res.response.summaryText).not.toContain("JSON");
      expect(res.response.summaryText).not.toContain("502");
    });

    it("seamlessly fails over to System Adaption AI (/adaption) when personal Gemini key is invalid", async () => {
      mockLocalStorage.setItem(
        "canteencue_ai_config",
        JSON.stringify({
          provider: "gemini",
          apiKey: "AIzaSyDeletedUserKey123456789012345",
          model: "gemini-3.5-flash-lite",
          enableMemory: true,
        })
      );

      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any) => {
        const url = String(input);
        if (url === "/gemini") {
          return new Response(
            JSON.stringify({
              error: {
                code: 401,
                status: "CUSTOM_KEY_INVALID",
                message: "Your personal Google Gemini API key was deleted or revoked.",
              },
            }),
            { status: 401, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url === "/adaption") {
          return new Response(
            JSON.stringify({
              text: JSON.stringify({
                type: "recommendation",
                primaryItemName: "Italiano Maggi",
                selectedPortion: "standard",
                summaryText: "Italiano Maggi is a warm, quick Italian-inspired Maggi pick!",
                whyFitsList: ["Warm comfort snack"],
                combination: null,
                alternatives: [],
                suggestedFollowUps: ["Something spicy"],
                updatedState: { budget: null, dietary: null, cravings: ["cheesy"], availableTime: null, exclusions: [] },
              }),
              model: "glm-5.3-flash",
              provider: "adaption",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("Not Found", { status: 404 });
      });

      const result = await aiService.processAiDecision("pizza", [], INITIAL_PREFERENCE_STATE);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(result.response.primaryItem?.item.name).toBe("Italiano Maggi");
      expect(result.response.whyFitsList.some((w) => w.includes("System Settings"))).toBe(true);
      expect(result.response.summaryText).not.toContain("trial");
    });

    it("enforces consistent English tone rules in instructions within the 28k limit and keeps live sessions on live_llm", async () => {
      mockLocalStorage.setItem(
        "canteencue_ai_config",
        JSON.stringify({ provider: "system", apiKey: "", model: "glm-5.3-flash", enableMemory: true })
      );

      let capturedBody: { instructions?: string } | null = null;
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input: any, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body || "{}"));
        return new Response(
          JSON.stringify({
            text: JSON.stringify({
              type: "recommendation",
              primaryItemName: "Paneer Roll",
              selectedPortion: "standard",
              summaryText: "I recommend Paneer Roll from Anna's Restaurant & Catering at ₹69 for a fresh, light bite.",
              whyFitsList: ["Vegetarian", "Within ₹80 budget"],
              combination: null,
              alternatives: [],
              suggestedFollowUps: ["Something cheaper"],
              updatedState: { budget: 80, dietary: "vegetarian", cravings: ["light"], availableTime: null, exclusions: [] },
            }),
            model: "glm-5.3-flash",
            provider: "adaption",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      });

      // Empty history preserves 0-token offline fast-path
      const freshRoute = await routeUserDecision("Vegetarian food under ₹80", [], INITIAL_PREFERENCE_STATE);
      expect(freshRoute.source).toBe("deterministic_engine");
      expect(fetchSpy).not.toHaveBeenCalled();

      // Multi-turn session with prior conversational turn stays on live_llm for consistent tone
      const sessionHistory = [
        {
          id: "u1",
          sender: "user" as const,
          timestamp: 1,
          text: "omg aree u serios not that heavy something light i meant",
        },
        {
          id: "a1",
          sender: "assistant" as const,
          timestamp: 2,
          text: "Got it, let's switch to something light.",
        },
      ];

      const continuedRoute = await routeUserDecision("Vegetarian food under ₹80", sessionHistory, INITIAL_PREFERENCE_STATE);
      expect(continuedRoute.source).toBe("live_llm");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(continuedRoute.response.primaryItem?.item.name).toBe("Paneer Roll");
      expect(capturedBody?.instructions).toContain("TONE & VOICE");
      expect(capturedBody?.instructions).toContain("CONFIRMATIONS");
      expect(capturedBody?.instructions?.length || 0).toBeLessThan(28000);
    });

    it("locks confirmation phrases on the prior recommended dish when offline or failing over", async () => {
      mockLocalStorage.setItem(
        "canteencue_ai_config",
        JSON.stringify({ provider: "builtin", apiKey: "", model: "builtin", enableMemory: true })
      );

      const spicyTurn = await routeUserDecision("₹100, vegetarian, spicy", [], INITIAL_PREFERENCE_STATE);
      const rollTurn = await routeUserDecision("Can I get Paneer Roll?", [], spicyTurn.nextState, spicyTurn.response.primaryItem);
      expect(rollTurn.response.primaryItem?.item.name).toBe("Paneer Roll");

      const confirmRoute = await routeUserDecision(
        "yeah ig its final now",
        [
          { id: "u1", sender: "user", timestamp: 1, text: "Can I get Paneer Roll?" },
          { id: "a1", sender: "assistant", timestamp: 2, text: "How about Paneer Roll?" },
        ],
        rollTurn.nextState,
        rollTurn.response.primaryItem
      );

      expect(confirmRoute.response.primaryItem?.item.name).toBe("Paneer Roll");
      expect(confirmRoute.response.alternatives).toEqual([]);
      expect(confirmRoute.response.combination).toBeUndefined();
    });

    it("detects mid-sentence truncation, avoids substring prose false matches like tea-in-steam, and never recycles stale cards on ungrounded replies", async () => {
      const cutJson = '{"type":"recommendation","summaryText":"Let\'s add some heat before your Chocobar Mini: Chilli Garlic';
      const cutParsed = aiService.parseLlmJsonSafely(cutJson);
      expect(cutParsed._wasTruncated).toBe(true);

      // "steam" must NOT match menu item "Tea"
      const steamProse = aiService.parseLlmJsonSafely("Enjoy a warm steam snack platter instead of heavy food.");
      expect(steamProse.primaryItemName).toBeNull();

      // If /adaption returns truncated text, processAiDecision degrades cleanly to spicy offline recommendation (never Chocobar Mini!)
      mockLocalStorage.setItem(
        "canteencue_ai_config",
        JSON.stringify({ provider: "system", apiKey: "", model: "glm-5.3-flash", enableMemory: true })
      );
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            text: cutJson,
            incomplete: true,
            model: "glm-5.3-flash",
            provider: "adaption",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

      const chocobarPrev = processUserDecision("Can I get Chocobar Mini (40 ml) from Store-1?").response.primaryItem;
      const spicyTurn = await aiService.processAiDecision(
        "anyways lets go with somethigns picy along with it",
        [],
        INITIAL_PREFERENCE_STATE,
        chocobarPrev
      );
      expect(spicyTurn.response.summaryText).not.toContain("Chilli Garlic");
      if (spicyTurn.response.primaryItem) {
        expect(spicyTurn.response.primaryItem.item.name).not.toBe("Chocobar Mini (40 ml)");
      }
    });

    it("does not trigger over-budget failure when no budget is set and respects veg diet on budget fallback", () => {
      // No budget active -> chicken biryani should match normally
      const unbudgeted = processUserDecision("I want chicken biriyani", INITIAL_PREFERENCE_STATE);
      expect(unbudgeted.response.type).toBe("recommendation");
      expect(unbudgeted.response.failureCase).toBeUndefined();

      // Vegetarian state + pricey specific item under low budget -> never recommend Chicken Kasa fallback
      const vegState = { ...INITIAL_PREFERENCE_STATE, dietary: "vegetarian" as const, budget: 50, maxBudget: true };
      const overBudgetSpecific = processUserDecision("Can I get Paneer Pizza?", vegState);
      expect(overBudgetSpecific.response.type).toBe("alternative_only");
      expect(overBudgetSpecific.response.alternatives[0].item.dietary).toBe("vegetarian");
    });

    it("detects and auto-completes closed-JSON mid-phrase cutoffs like 'With 100 rupees you can get' after retry", async () => {
      const closedCutJson = JSON.stringify({
        type: "recommendation",
        primaryItemName: "Veg Thali",
        summaryText: "With 100 rupees you can get",
        whyFitsList: ["Affordable meal under ₹100"],
        alternatives: [],
      });

      expect(aiService.isSummaryLikelyTruncated("With 100 rupees you can get")).toBe(true);
      expect(aiService.isSummaryLikelyTruncated("Try Veg Thali from SAI KHANA KHAZANA (2nd Floor) for ₹70.")).toBe(false);

      const parsedCut = aiService.parseLlmJsonSafely(closedCutJson);
      expect(parsedCut._summaryCutOff).toBe(true);
      expect(parsedCut._wasTruncated).toBeUndefined();

      // If both initial & retry models return valid closed JSON whose summaryText stopped mid-phrase,
      // processAiDecision must auto-complete the summary instead of leaving a broken sentence
      mockLocalStorage.setItem(
        "canteencue_ai_config",
        JSON.stringify({ provider: "system", apiKey: "", model: "glm-5.3-flash", enableMemory: true })
      );
      const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        new Response(
          JSON.stringify({
            text: closedCutJson,
            incomplete: false,
            model: "gemma-4-31b-it",
            provider: "adaption",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

      const res = await aiService.processAiDecision(
        "Hyaku rupi ika de nani ga kaemasu ka?",
        [],
        INITIAL_PREFERENCE_STATE
      );
      expect(fetchMock).toHaveBeenCalledTimes(2); // Initial attempt + automatic retry on _summaryCutOff
      expect(res.response.primaryItem?.item.name).toBe("Veg Thali");
      expect(res.response.summaryText).toContain("Veg Thali");
      expect(res.response.summaryText).toContain("SAI KHANA KHAZANA (2nd Floor)");
      expect(res.response.summaryText).toMatch(/₹70\.$/);
    });

    it("skips duplicate parallel saveChatSession writes when App.tsx passes skipSessionPersist: true", async () => {
      mockLocalStorage.clear();
      await routeUserDecision(
        "maggie",
        [],
        INITIAL_PREFERENCE_STATE,
        undefined,
        {
          sessionId: "session_app_authoritative",
          userId: "adarsh@gmail.com",
          skipSessionPersist: true,
        }
      );
      expect(mockLocalStorage.getItem("canteencue_chat_sessions")).toBeNull();
    });

    it("locks 'fine lets go with that' to the prior item even if AI switches dishes, and honors single-option requests in AI mode", async () => {
      mockLocalStorage.setItem(
        "canteencue_ai_config",
        JSON.stringify({ provider: "system", apiKey: "", model: "glm-5.3-flash", enableMemory: true })
      );

      const samosaTurn = processUserDecision("Samosa Chat");
      expect(samosaTurn.response.primaryItem?.item.name).toBe("Samosa Chat");

      // Simulate LLM mistakenly returning Puri Savji and alternatives when user confirms
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            text: JSON.stringify({
              type: "recommendation",
              primaryItemName: "Puri Savji",
              summaryText: "Great choice, Puri Savji from HALKA PHULKA (Ground Floor) it is for ₹40.",
              whyFitsList: ["Costs ₹40"],
              alternatives: [{ itemName: "Plain Dosa", reason: "Another pick" }],
            }),
            incomplete: false,
            model: "glm-5.3-flash",
            provider: "adaption",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

      const confirmRes = await aiService.processAiDecision(
        "fine lets go with that",
        [],
        { ...INITIAL_PREFERENCE_STATE, budget: 50 },
        samosaTurn.response.primaryItem
      );

      expect(confirmRes.response.primaryItem?.item.name).toBe("Samosa Chat");
      expect(confirmRes.response.alternatives).toEqual([]);
      expect(confirmRes.response.summaryText).toContain("Samosa Chat");

      // Simulate LLM suggesting 1 item + alternatives when user asked for "just one output"
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            text: JSON.stringify({
              type: "recommendation",
              primaryItemName: "Samosa Chat",
              summaryText: "I suggest Samosa Chat from HALKA PHULKA (Ground Floor) for ₹45.",
              whyFitsList: ["Within ₹50"],
              alternatives: [
                { itemName: "Plain Dosa", reason: "Also under ₹50" },
                { itemName: "Alu Tiki Chat", reason: "Another snack" },
              ],
            }),
            incomplete: false,
            model: "glm-5.3-flash",
            provider: "adaption",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

      const singleAiRes = await aiService.processAiDecision(
        "give just one output one random recommendaton",
        [],
        { ...INITIAL_PREFERENCE_STATE, budget: 50 }
      );
      expect(singleAiRes.response.primaryItem?.item.name).toBe("Samosa Chat");
      expect(singleAiRes.response.alternatives).toEqual([]);
      expect(singleAiRes.response.requestedOptionCount).toBe(1);
    });
  });
});
