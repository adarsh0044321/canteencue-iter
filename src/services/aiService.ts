import {
  DecisionResponse,
  UserPreferenceState,
  ChatMessage,
  RecommendationCandidate,
  AlternativeCandidate,
  MealCombination,
} from "../data/types";
import { ALL_MENU_ITEMS, getItemPriceForPortion, formatShopWithFloor } from "../data/menuService";
import { processUserDecision } from "../engine";
import { syncCustomAiConfigToProfile } from "./authService";

export type AiProvider = "system" | "gemini" | "builtin";

export interface AiConfig {
  provider: AiProvider;
  apiKey: string;
  model: string;
  enableMemory: boolean;
}

export const YOUTUBE_TUTORIAL_URL = "https://youtu.be/ruecxk8So4Q";

const STORAGE_KEY = "canteencue_ai_config";

export const ADAPTION_DEFAULT_MODEL = "glm-5.3-flash";
export const ADAPTION_MODELS = [
  "glm-5.3-flash",
  "deepseek-v4-flash",
  "gemma-4-31b-it",
  "qwen3.8-27b",
  "qwen3.5-397b",
] as const;

export const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_CUSTOM_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
] as const;

const DEPRECATED_GEMINI_MODELS = new Set([
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemini-3.5-flash",
  "gemini-flash-latest",
  "gemini-flash-lite-latest",
]);

export function cleanApiKeyInput(rawKey: string): string {
  if (!rawKey || typeof rawKey !== "string") return "";
  return rawKey
    .trim()
    .replace(/^(?:key|api_key|gemini_api_key|google_api_key)\s*[:=]\s*/i, "")
    .replace(/^["']|["']$/g, "")
    .trim();
}

/**
 * Validates that a user-entered custom key is a Google AI Studio (Gemini) key ONLY.
 * Blocks Adaption keys (pt_live_...), OpenAI keys (sk-...), and empty/malformed values.
 */
export function validateGeminiCustomApiKey(rawKey: string): { isValid: boolean; cleaned: string; reason?: string } {
  const cleaned = cleanApiKeyInput(rawKey);

  if (!cleaned || cleaned === "backend-proxy") {
    return {
      isValid: false,
      cleaned: "",
      reason: "Please enter your personal Google AI Studio API key (starts with AIza... or AQ....).",
    };
  }

  if (cleaned.startsWith("pt_live_")) {
    return {
      isValid: false,
      cleaned,
      reason: "That key belongs to System Settings. Custom key mode accepts Google AI Studio keys (starting with AIza... or AQ....) only.",
    };
  }

  if (cleaned.startsWith("sk-")) {
    return {
      isValid: false,
      cleaned,
      reason: "OpenAI keys are not supported. Only Google AI Studio API keys (starting with AIza... or AQ....) are accepted.",
    };
  }

  if (cleaned.length < 20 || cleaned.length > 200 || /\s/.test(cleaned)) {
    return {
      isValid: false,
      cleaned,
      reason: "Invalid Google AI Studio API key format or length.",
    };
  }

  if (!/^(?:AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z._-]{15,})$/.test(cleaned)) {
    return {
      isValid: false,
      cleaned,
      reason: "Unrecognized key format. Google AI Studio API keys begin with AIza... or AQ....",
    };
  }

  return { isValid: true, cleaned };
}

export const DEFAULT_AI_CONFIG: AiConfig = {
  provider: "system",
  apiKey: "",
  model: ADAPTION_DEFAULT_MODEL,
  enableMemory: true,
};

/**
 * Loads AI config from localStorage while safely migrating legacy OpenAI or
 * legacy Gemini-system-key configs to the new System AI (Adaption AI) provider.
 */
export function getStoredAiConfig(): AiConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_AI_CONFIG;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_AI_CONFIG;

    const rawProvider = parsed.provider;
    const rawKey = typeof parsed.apiKey === "string" ? cleanApiKeyInput(parsed.apiKey) : "";
    const enableMemory = parsed.enableMemory !== false;

    // Migrate legacy OpenAI config or legacy Gemini-without-custom-key straight to System AI (Adaption)
    if (
      rawProvider === "openai" ||
      rawProvider === "system" ||
      (rawProvider === "gemini" && (!rawKey || rawKey === "backend-proxy" || rawKey.startsWith("pt_live_")))
    ) {
      const validAdaptionModel = ADAPTION_MODELS.includes(parsed.model)
        ? parsed.model
        : ADAPTION_DEFAULT_MODEL;
      return {
        provider: "system",
        apiKey: "",
        model: validAdaptionModel,
        enableMemory,
      };
    }

    if (rawProvider === "gemini") {
      const targetModel =
        !parsed.model || DEPRECATED_GEMINI_MODELS.has(parsed.model) || ADAPTION_MODELS.includes(parsed.model)
          ? GEMINI_DEFAULT_MODEL
          : parsed.model;
      return {
        provider: "gemini",
        apiKey: rawKey,
        model: targetModel,
        enableMemory,
      };
    }

    if (rawProvider === "builtin") {
      return {
        provider: "builtin",
        apiKey: "",
        model: "built-in-neural",
        enableMemory,
      };
    }

    return DEFAULT_AI_CONFIG;
  } catch {
    return DEFAULT_AI_CONFIG;
  }
}

export function saveAiConfig(config: AiConfig): void {
  try {
    const normalized: AiConfig = {
      provider: config.provider === "gemini" || config.provider === "builtin" ? config.provider : "system",
      // Never store any key when System AI or Built-in Engine is active
      apiKey: config.provider === "gemini" ? cleanApiKeyInput(config.apiKey) : "",
      model: config.model || (config.provider === "gemini" ? GEMINI_DEFAULT_MODEL : ADAPTION_DEFAULT_MODEL),
      enableMemory: config.enableMemory !== false,
    };

    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    // Asynchronously sync to Supabase user profile if authenticated
    syncCustomAiConfigToProfile(normalized).catch(() => {});
  } catch (err) {
    console.error("Failed to save AI config to localStorage:", err);
  }
}

// Ultra-compact shop-grouped catalog covering all 9 campus outlets (~22.6KB)
const SHOP_GROUPED_MENU: Record<string, string[]> = {};
for (const item of ALL_MENU_ITEMS) {
  if (!SHOP_GROUPED_MENU[item.shop]) SHOP_GROUPED_MENU[item.shop] = [];
  const portions = item.portionOptions
    ? item.portionOptions
        .map((p) => `${p.portion === "half" ? "h" : p.portion === "full" ? "f" : p.portion}:${p.price}`)
        .join(",")
    : String(item.price);
  const dietaryTag = item.dietary === "vegetarian" ? "V" : item.dietary === "contains_egg" ? "E" : "NV";
  const unavailTag = item.availability === false ? "[OUT]" : "";
  SHOP_GROUPED_MENU[item.shop].push(`${item.name}|${portions}|${dietaryTag}${unavailTag}`);
}
const COMPACT_MENU_PROMPT = Object.entries(SHOP_GROUPED_MENU)
  .map(([shop, items]) => `[${formatShopWithFloor(shop)}]\n${items.join(";")}`)
  .join("\n");

function buildSystemInstruction(): string {
  return `You are CanteenCue, an AI college canteen food decision assistant helping students pick food based on budget, available time, cravings, mood, and dietary preferences.

OUTPUT FORMAT (Respond ONLY with a single raw valid JSON object without markdown fences):
{
  "type": "recommendation" | "clarification" | "redirect" | "no_match_tradeoff" | "alternative_only",
  "primaryItemName": string | null,
  "selectedPortion": "half" | "full" | "standard" | null,
  "summaryText": string,
  "whyFitsList": string[],
  "combination": { "mainItemName": string, "pairingItemName": string, "comboReason": string } | null,
  "alternatives": Array<{ "itemName": string, "reason": string }>,
  "suggestedFollowUps": string[],
  "updatedState": {
    "budget": number | null,
    "dietary": "vegetarian" | "non_vegetarian" | null,
    "cravings": string[],
    "availableTime": number | null,
    "exclusions": string[]
  }
}

RULES:
1. ONLY recommend dishes listed in the menu catalog below (Legend: Name|Price or h:half,f:full|V=veg,E=egg,NV=non-veg|[OUT]=unavailable today—say so honestly and offer an in-stock alternative). Never invent dishes or shops.
2. Track preferences across turns (budget, exclusions, time, cravings). Parse typos (e.g., "ruppes", "bucks").
3. Respond politely to greetings ("type":"clarification","primaryItemName":null). Redirect non-canteen queries ("type":"redirect","primaryItemName":null).
4. For truly off-menu requests (shawarma/tacos/quesadilla/burrito/sushi/croissant): explain our 9 campus outlets serve campus canteen dishes instead and suggest the closest catalog item (e.g., Paneer Pizza, Crispy Paneer Wrap, Italiano Maggi, or Korean Paneer Wrap). Pizza, burger, pasta, momos, sandwich, french fries, waffles, wraps, bao, corn dogs, ice cream, thalis, noodles, biryani, juices, and coffee ARE on the menu!
5. On reactions/negations ("not this", "lighter", "something else"): acknowledge naturally, update exclusions, and recommend a fresh matching dish.
6. TONE & VOICE: Always reply in a consistent, warm, concise, natural English voice across the entire conversation. Even if the student writes casual Hinglish or slang ("arre", "yaar", "bhookh"), understand their intent silently without switching into Hinglish, heavy slang, or exclamation/emoji overload. Avoid emojis in summaryText, keep replies crisp (2-3 concise sentences max), never start with bracket tags like "[Recommended: ...]", and include 2-3 specific reasons in whyFitsList.
7. CONFIRMATIONS: When the student confirms or accepts a recommendation ("its final now", "done", "ok", "sounds good", "i'll take it"), confirm that exact previously recommended dish briefly (keep primaryItemName set to that dish, set "combination": null and "alternatives": []) and never switch to a different dish.
8. FULL OUTLET NAME & FLOOR: Whenever mentioning a canteen in summaryText or whyFitsList, ALWAYS include both its FULL outlet name and floor matching the catalog headers (e.g., URBAN FLAVOURS (Ground Floor), HALKA PHULKA (Ground Floor), Maggie Point (Ground Floor), Mughlai Affair's (Ground Floor), Store-1 (Ground Floor), SAI KHANA KHAZANA (2nd Floor), Anna's Restaurant & Catering (3rd & 5th Floor), Foods and Fun (4th Floor), ITER JUICE CENTRE). Never abbreviate store names.

OFFICIAL CANTEEN MENU CATALOG:
${COMPACT_MENU_PROMPT}`;
}

// Longest-name-first menu lookup used for safe prose fallback matching
const MENU_ITEMS_BY_NAME_LENGTH = [...ALL_MENU_ITEMS].sort(
  (a, b) => b.name.length - a.name.length
);

function cleanRawLlmText(rawText: string): string {
  return (rawText || "")
    .replace(/^\uFEFF/, "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
}

function findBalancedJsonSlice(text: string): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  let startIdx = -1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === "{") {
        if (depth === 0) startIdx = i;
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0 && startIdx !== -1) {
          return text.slice(startIdx, i + 1);
        }
      }
    }
  }
  return null;
}

/**
 * Extracts and parses a JSON decision object even if wrapped in thinking tags,
 * markdown fences, or natural conversational prose. Never fails on readable AI prose.
 */
export function parseLlmJsonSafely(rawText: string): any {
  const withoutThinking = cleanRawLlmText(rawText);
  if (!withoutThinking) {
    throw new Error("Empty response received from AI service.");
  }

  const fenceStripped = withoutThinking
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  // 1. Direct JSON parse (fixing any trailing commas)
  try {
    return JSON.parse(fenceStripped.replace(/,\s*([}\]])/g, "$1"));
  } catch {}

  // 2. Balanced brace scan respecting strings/escapes
  const balancedSlice = findBalancedJsonSlice(fenceStripped);
  if (balancedSlice) {
    try {
      return JSON.parse(balancedSlice.replace(/,\s*([}\]])/g, "$1"));
    } catch {}
  }

  // 3. Partial truncated JSON recovery (e.g. if token cap cut off closing brace)
  const summaryMatch = fenceStripped.match(/"summaryText"\s*:\s*"((?:[^"\\]|\\.)*)/);
  if (summaryMatch && summaryMatch[1]) {
    const itemMatch = fenceStripped.match(/"primaryItemName"\s*:\s*"([^"]+)"/);
    const typeMatch = fenceStripped.match(/"type"\s*:\s*"([^"]+)"/);
    const portionMatch = fenceStripped.match(/"selectedPortion"\s*:\s*"([^"]+)"/);
    let decodedSummary = summaryMatch[1];
    try {
      decodedSummary = JSON.parse(`"${summaryMatch[1]}"`);
    } catch {
      decodedSummary = decodedSummary.replace(/\\n/g, "\n").replace(/\\"/g, '"');
    }
    return {
      type: typeMatch?.[1] || (itemMatch?.[1] ? "recommendation" : "clarification"),
      primaryItemName: itemMatch?.[1] || null,
      selectedPortion: portionMatch?.[1] || null,
      summaryText: decodedSummary.trim(),
      whyFitsList: [],
      alternatives: [],
    };
  }

  // 4. Conversational plain-text prose recovery -> ground directly to authentic menu catalog
  const readableProse = fenceStripped
    .replace(/^[{\s]+/, "")
    .replace(/\*{1,2}([^*]+)\*{1,2}/g, "$1")
    .trim();

  if (readableProse && !readableProse.startsWith("{")) {
    const lowerProse = readableProse.toLowerCase();
    const matchedItem = MENU_ITEMS_BY_NAME_LENGTH.find((item) =>
      lowerProse.includes(item.name.toLowerCase())
    );
    const enrichedReasons: string[] = [];
    if (matchedItem) {
      const dietaryLabel =
        matchedItem.dietary === "vegetarian"
          ? "100% Vegetarian"
          : matchedItem.dietary === "contains_egg"
          ? "Contains Egg"
          : "Non-Vegetarian";
      enrichedReasons.push(`Served at ${matchedItem.shop} (~${matchedItem.estimatedPreparationTime || 15} mins prep)`);
      enrichedReasons.push(`${dietaryLabel} • Priced at ₹${matchedItem.price}`);
    }
    return {
      type: matchedItem ? "recommendation" : "clarification",
      primaryItemName: matchedItem ? matchedItem.name : null,
      selectedPortion: matchedItem?.portionOptions ? "half" : null,
      summaryText: readableProse.slice(0, 650),
      whyFitsList: enrichedReasons,
      alternatives: [],
    };
  }

  throw new Error("Unable to interpret response payload.");
}

export async function testAiConnection(config: AiConfig): Promise<{ success: boolean; message: string }> {
  if (config.provider === "builtin") {
    return {
      success: true,
      message: "Built-in Neural Canteen Engine active. 100% deterministic, instant, and offline.",
    };
  }

  try {
    if (config.provider === "system") {
      const targetModel = ADAPTION_MODELS.includes(config.model as any)
        ? config.model
        : ADAPTION_DEFAULT_MODEL;

      const res = await fetch("/adaption", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-canteencue-client": "canteencue-web",
        },
        body: JSON.stringify({
          model: targetModel,
          prompt: "Reply briefly with: CanteenCue AI Ready.",
          max_output_tokens: 40,
        }),
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const reply = (data?.text || "Connected").trim();
        return {
          success: true,
          message: `Connected successfully via System Settings! Response: "${reply}"`,
        };
      } else {
        const errorData = await res.json().catch(() => ({}));
        const errMsg = sanitizeErrorMessage(
          errorData?.error?.message || `HTTP ${res.status}: ${res.statusText}`
        );
        return { success: false, message: `System Service Error: ${errMsg}` };
      }
    }

    if (config.provider === "gemini") {
      const keyCheck = validateGeminiCustomApiKey(config.apiKey);
      if (!keyCheck.isValid) {
        return {
          success: false,
          message: keyCheck.reason || "Please enter a valid Google AI Studio API key.",
        };
      }

      const rawModel = config.model || GEMINI_DEFAULT_MODEL;
      const targetModel = DEPRECATED_GEMINI_MODELS.has(rawModel) ? GEMINI_DEFAULT_MODEL : rawModel;

      const res = await fetch("/gemini", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-gemini-api-key": keyCheck.cleaned,
          "x-canteencue-client": "canteencue-web",
        },
        body: JSON.stringify({
          model: targetModel,
          prompt: "Reply with: Gemini Ready",
          generationConfig: { maxOutputTokens: 40 },
        }),
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "Connected";
        return {
          success: true,
          message: `Connected successfully to Google Gemini (${targetModel}) with your personal key! Response: "${reply}"`,
        };
      } else {
        const errorData = await res.json().catch(() => ({}));
        const lastError = sanitizeErrorMessage(
          errorData?.error?.message || `HTTP ${res.status}: ${res.statusText}`
        );
        return { success: false, message: `Gemini Proxy Error: ${lastError}` };
      }
    }
  } catch (err: any) {
    return {
      success: false,
      message: `Network error connecting to AI proxy: ${sanitizeErrorMessage(err.message || String(err))}`,
    };
  }

  return { success: false, message: "Unknown provider configuration." };
}

/**
 * Sanitizes external error messages to prevent leaking API keys, credentials, or internal endpoints
 */
export function sanitizeErrorMessage(msg: string): string {
  if (!msg || typeof msg !== "string") return "Connection to external AI service failed.";
  let sanitized = msg;
  // Redact Bearer tokens first
  sanitized = sanitized.replace(/Bearer\s+[a-zA-Z0-9_.-]+/gi, "Bearer [REDACTED]");
  // Redact API key query parameters
  sanitized = sanitized.replace(/key=[a-zA-Z0-9._-]+/gi, "key=[REDACTED]");
  // Redact Google AI Studio (AIza... / AQ....), Adaption AI (pt_live_...), and legacy OpenAI (sk-...) key patterns
  sanitized = sanitized.replace(
    /(?:AIza[0-9A-Za-z-_]{20,}|AQ\.[0-9A-Za-z._-]{15,}|pt_live_[0-9A-Za-z_-]{16,}|sk-[a-zA-Z0-9_-]{20,})/g,
    "[REDACTED_API_KEY]"
  );
  // Redact full URLs to prevent exposing endpoint internals
  sanitized = sanitized.replace(/https?:\/\/[^\s"'<>]+/gi, "[API_ENDPOINT]");
  // Trim excessive length
  if (sanitized.length > 200) {
    sanitized = sanitized.substring(0, 197) + "...";
  }
  return sanitized.trim();
}

export async function processAiDecision(
  query: string,
  history: ChatMessage[],
  currentState: UserPreferenceState,
  lastPrimaryItem?: RecommendationCandidate
): Promise<{ response: DecisionResponse; nextState: UserPreferenceState }> {
  const config = getStoredAiConfig();

  // If Built-in engine, use the enhanced local deterministic engine
  if (config.provider === "builtin") {
    return processUserDecision(query, currentState, lastPrimaryItem);
  }

  let apiError: any = null;
  try {
    if (config.provider === "system") {
      return await callAdaptionApi(config, query, history, currentState, lastPrimaryItem);
    } else if (config.provider === "gemini") {
      return await callGeminiApi(config, query, history, currentState, lastPrimaryItem);
    }
  } catch (err: any) {
    apiError = err;
    console.warn("AI API request failed, evaluating fallback behavior:", sanitizeErrorMessage(err?.message));
  }

  // If the user's personal Google Gemini key failed (e.g., deleted/revoked, quota 429, or invalid format),
  // seamlessly failover to CanteenCue's managed System Settings engine so their lunch decision succeeds!
  if (config.provider === "gemini") {
    const isCustomKeyIssue =
      apiError?.message?.includes("CUSTOM_KEY_INVALID") ||
      apiError?.message?.includes("CUSTOM_KEY_MISSING") ||
      apiError?.message?.includes("INVALID_PROVIDER_KEY") ||
      apiError?.message?.includes("deleted, revoked, or is invalid") ||
      apiError?.message?.toLowerCase().includes("api key not valid") ||
      apiError?.message?.includes("API_KEY_INVALID") ||
      apiError?.message?.includes("429") ||
      apiError?.message?.toLowerCase().includes("quota");

    if (isCustomKeyIssue) {
      try {
        const systemFallbackConfig: AiConfig = {
          ...DEFAULT_AI_CONFIG,
          enableMemory: config.enableMemory,
        };
        const systemResult = await callAdaptionApi(
          systemFallbackConfig,
          query,
          history,
          currentState,
          lastPrimaryItem
        );
        return {
          response: {
            ...systemResult.response,
            whyFitsList: [
              ...(systemResult.response.whyFitsList || []),
              "⚡ Your personal Google Gemini key encountered an issue (invalid, deleted, or quota limit). Seamlessly handled using System Settings for this response.",
            ],
          },
          nextState: systemResult.nextState,
        };
      } catch (sysErr: any) {
        console.warn("Failover to System Settings service also failed:", sanitizeErrorMessage(sysErr?.message));
      }
    }
  }

  const offlineResult = processUserDecision(query, currentState, lastPrimaryItem);
  const rawErrorMsg = sanitizeErrorMessage(apiError?.message || "Connection issue");

  // Production Policy: Normal students on System Settings must NEVER see raw API/JSON/proxy debug errors.
  // Always degrade gracefully using the offline campus decision engine.
  if (config.provider === "system") {
    if (
      offlineResult.response.type === "recommendation" ||
      offlineResult.response.type === "alternative_only" ||
      offlineResult.response.type === "redirect" ||
      offlineResult.response.type === "no_match_tradeoff"
    ) {
      return offlineResult;
    }

    const isGenericMissed = offlineResult.response.summaryText
      .toLowerCase()
      .includes("didn't quite catch that");

    if (!isGenericMissed) {
      return offlineResult;
    }

    return {
      response: {
        type: "clarification",
        summaryText:
          "Tell me your budget (e.g. ₹80), cravings (like pizza, burger, spicy roll, Maggi, dosa, or cold coffee), or preferred canteen outlet and I'll pick the best meal for you across all 9 campus outlets!",
        whyFitsList: [
          "All 9 ITER campus outlets indexed with live portions, floors & prep times",
        ],
        alternatives: [],
        suggestedFollowUps: [
          "Vegetarian food under ₹80",
          "Something spicy and filling",
          "What can I get for ₹100?",
          "Quick snack in 10 mins",
        ],
        activePreferences: currentState,
      },
      nextState: currentState,
    };
  }

  // Custom Google Gemini API Key Mode:
  const canOfflineHandle =
    offlineResult.response.type === "recommendation" &&
    Boolean(offlineResult.response.primaryItem);

  if (canOfflineHandle) {
    const fallbackResponse: DecisionResponse = {
      ...offlineResult.response,
      whyFitsList: [
        ...(offlineResult.response.whyFitsList || []),
        "⚡ Served via offline canteen menu engine (Personal Gemini key issue — check AI Settings)",
      ],
      apiErrorDetails: {
        provider: config.provider,
        message: rawErrorMsg,
        hadFallback: true,
        requiresApiKey: false,
      },
    };
    return {
      response: fallbackResponse,
      nextState: offlineResult.nextState,
    };
  }

  const isCustomKeyFailure =
    rawErrorMsg.includes("CUSTOM_KEY") ||
    rawErrorMsg.toLowerCase().includes("api key") ||
    rawErrorMsg.includes("API_KEY_INVALID");

  const cardMessage = isCustomKeyFailure
    ? "Your personal Google Gemini key could not be verified (invalid, deleted, or expired). Update it in AI Settings or switch back to System Settings."
    : rawErrorMsg.includes("429") || rawErrorMsg.toLowerCase().includes("quota")
    ? "Rate limit reached on your personal Google Gemini key. Switch back to System Settings or wait a moment."
    : "Unable to reach Google Gemini with your personal key right now. Check AI Settings or switch back to System Settings.";

  const errorNoticeResponse: DecisionResponse = {
    type: "clarification",
    summaryText:
      "I couldn't connect using your personal Gemini API key. You can switch back to System Settings or ask with a specific budget (e.g. ₹80).",
    whyFitsList: [],
    alternatives: [],
    suggestedFollowUps: [
      "Open AI Settings",
      "Watch Video Guide",
      "Vegetarian food under ₹80",
      "What can I get for ₹100?",
    ],
    activePreferences: currentState,
    apiErrorDetails: {
      provider: config.provider,
      message: cardMessage,
      hadFallback: false,
      requiresApiKey: true,
    },
  };

  return {
    response: errorNoticeResponse,
    nextState: currentState,
  };
}

/**
 * Strips internal metadata markers (like [Recommended: ...], [MARK_UNAVAILABLE], or thinking tags)
 * from assistant summary text so users always see clean, natural conversational copy.
 */
export function cleanUserFacingSummaryText(text: string): string {
  if (!text || typeof text !== "string") return "";
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/\[\s*Recommended\s*:[^\]]*\]\s*/gi, "")
    .replace(/\s*\[MARK_UNAVAILABLE\]/gi, "")
    .replace(/^\s*[:\-–—]\s+/, "")
    .trim();
}

function buildCleanAssistantHistoryText(msg: ChatMessage): string {
  const cleanSummary = cleanUserFacingSummaryText(msg.decision?.summaryText || "");
  const primary = msg.decision?.primaryItem;
  if (primary && !cleanSummary.toLowerCase().includes(primary.item.name.toLowerCase())) {
    return cleanSummary
      ? `${cleanSummary} (Picked: ${primary.item.name} — ₹${primary.selectedPrice})`
      : `Picked ${primary.item.name} at ₹${primary.selectedPrice}.`;
  }
  return cleanSummary;
}

/**
 * Shared rolling conversation builder for System Settings AI (Adaption Responses API)
 */
async function callAdaptionApi(
  config: AiConfig,
  query: string,
  history: ChatMessage[],
  currentState: UserPreferenceState,
  _lastPrimaryItem?: RecommendationCandidate
): Promise<{ response: DecisionResponse; nextState: UserPreferenceState }> {
  const inputMessages: Array<{ role: "user" | "assistant"; content: string }> = [];

  const filteredHistory = history.filter((msg, idx) => {
    if (idx === history.length - 1 && msg.sender === "user" && msg.text?.trim() === query.trim()) {
      return false;
    }
    return true;
  });

  const recentHistory = filteredHistory.slice(-8);
  for (const msg of recentHistory) {
    if (msg.sender === "user") {
      const text = msg.text?.trim() || "";
      if (!text) continue;
      if (inputMessages.length > 0 && inputMessages[inputMessages.length - 1].role === "user") {
        inputMessages[inputMessages.length - 1].content += `\n${text}`;
      } else {
        inputMessages.push({ role: "user", content: text });
      }
    } else {
      const replyText = buildCleanAssistantHistoryText(msg);
      if (!replyText) continue;
      if (inputMessages.length > 0 && inputMessages[inputMessages.length - 1].role === "assistant") {
        inputMessages[inputMessages.length - 1].content += `\n${replyText}`;
      } else {
        inputMessages.push({ role: "assistant", content: replyText });
      }
    }
  }

  if (inputMessages.length > 0 && inputMessages[inputMessages.length - 1].role === "user") {
    inputMessages[inputMessages.length - 1].content += `\n${query}`;
  } else {
    inputMessages.push({ role: "user", content: query });
  }

  const targetModel = ADAPTION_MODELS.includes(config.model as any)
    ? config.model
    : ADAPTION_DEFAULT_MODEL;

  const res = await fetch("/adaption", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-canteencue-client": "canteencue-web",
    },
    body: JSON.stringify({
      model: targetModel,
      instructions: buildSystemInstruction(),
      input: inputMessages,
      temperature: 0.2,
      max_output_tokens: 1000,
    }),
  });

  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    const errorMsg = errorJson?.error?.message || `HTTP ${res.status}: ${res.statusText}`;
    throw new Error(`System AI error: ${errorMsg}`);
  }

  const data = await res.json();
  const textResponse = data?.text;
  if (!textResponse || typeof textResponse !== "string") {
    throw new Error("Empty response from System Settings AI service");
  }

  const parsed = parseLlmJsonSafely(textResponse);
  return mapLlmJsonToDecisionResponse(parsed, currentState, query, _lastPrimaryItem);
}

/**
 * Calls Google Gemini via /gemini proxy using ONLY the user's personal Google AI Studio key.
 */
async function callGeminiApi(
  config: AiConfig,
  query: string,
  history: ChatMessage[],
  currentState: UserPreferenceState,
  _lastPrimaryItem?: RecommendationCandidate
): Promise<{ response: DecisionResponse; nextState: UserPreferenceState }> {
  const keyCheck = validateGeminiCustomApiKey(config.apiKey);
  if (!keyCheck.isValid) {
    throw new Error(`CUSTOM_KEY_MISSING: ${keyCheck.reason}`);
  }

  const contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [];

  const filteredHistory = history.filter((msg, idx) => {
    if (idx === history.length - 1 && msg.sender === "user" && msg.text?.trim() === query.trim()) {
      return false;
    }
    return true;
  });

  const recentHistory = filteredHistory.slice(-8);
  for (const msg of recentHistory) {
    if (msg.sender === "user") {
      const text = msg.text?.trim() || "";
      if (!text) continue;
      if (contents.length > 0 && contents[contents.length - 1].role === "user") {
        contents[contents.length - 1].parts[0].text += `\n${text}`;
      } else {
        contents.push({
          role: "user",
          parts: [{ text }],
        });
      }
    } else {
      const replyText = buildCleanAssistantHistoryText(msg);
      if (!replyText) continue;
      if (contents.length > 0 && contents[contents.length - 1].role === "model") {
        contents[contents.length - 1].parts[0].text += `\n${replyText}`;
      } else {
        contents.push({
          role: "model",
          parts: [{ text: replyText }],
        });
      }
    }
  }

  if (contents.length > 0 && contents[contents.length - 1].role === "user") {
    contents[contents.length - 1].parts[0].text += `\n${query}`;
  } else {
    contents.push({
      role: "user",
      parts: [{ text: query }],
    });
  }

  const rawModel = config.model || GEMINI_DEFAULT_MODEL;
  const targetModel = DEPRECATED_GEMINI_MODELS.has(rawModel) ? GEMINI_DEFAULT_MODEL : rawModel;

  const proxyPayload = {
    model: targetModel,
    system_instruction: {
      parts: [{ text: buildSystemInstruction() }],
    },
    contents,
    generationConfig: {
      maxOutputTokens: 900,
      responseMimeType: "application/json",
    },
  };

  const res = await fetch("/gemini", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-gemini-api-key": keyCheck.cleaned,
      "x-canteencue-client": "canteencue-web",
    },
    body: JSON.stringify(proxyPayload),
  });

  if (!res.ok) {
    const errorJson = await res.json().catch(() => ({}));
    const errorStatus = errorJson?.error?.status || "";
    const errorMsg = errorJson?.error?.message || `HTTP ${res.status}: ${res.statusText}`;
    throw new Error(`Gemini proxy error${errorStatus ? ` [${errorStatus}]` : ""}: ${errorMsg}`);
  }

  const data = await res.json();
  const textResponse = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!textResponse) {
    throw new Error(`Empty response from Gemini proxy (${targetModel})`);
  }

  const parsed = parseLlmJsonSafely(textResponse);
  return mapLlmJsonToDecisionResponse(parsed, currentState, query, _lastPrimaryItem);
}

// Convert LLM output to strongly typed DecisionResponse and ensure 100% menu grounding
function mapLlmJsonToDecisionResponse(
  json: any,
  currentState: UserPreferenceState,
  query: string,
  lastPrimaryItem?: RecommendationCandidate
): { response: DecisionResponse; nextState: UserPreferenceState } {
  let responseType = json.type || "recommendation";
  if (responseType === "question") {
    responseType = "clarification";
  }

  let primaryCandidate: RecommendationCandidate | undefined = undefined;
  if (json.primaryItemName) {
    let matchedItem = ALL_MENU_ITEMS.find(
      (m) => m.name.toLowerCase() === json.primaryItemName.toLowerCase()
    );
    if (!matchedItem) {
      const lower = json.primaryItemName.toLowerCase();
      matchedItem = ALL_MENU_ITEMS.find(
        (m) => m.name.toLowerCase().includes(lower) || lower.includes(m.name.toLowerCase())
      );
    }

    if (matchedItem) {
      const portion = json.selectedPortion || (matchedItem.portionOptions ? "half" : undefined);
      const price = getItemPriceForPortion(matchedItem, portion);
      primaryCandidate = {
        item: matchedItem,
        selectedPortion: portion,
        selectedPrice: price,
        score: 0.96,
        matchedReasons: Array.isArray(json.whyFitsList) && json.whyFitsList.length > 0
          ? json.whyFitsList
          : ["Matches your preferences"],
      };
    }
  }

  const cleanedSummary = cleanUserFacingSummaryText(json.summaryText || "");
  const summaryLower = cleanedSummary.toLowerCase();
  const isLlmUnsureOrClarifying =
    responseType === "clarification" ||
    responseType === "redirect" ||
    responseType === "question" ||
    !json.primaryItemName ||
    summaryLower.includes("don't understand") ||
    summaryLower.includes("dont understand") ||
    summaryLower.includes("didn't understand") ||
    summaryLower.includes("didnt understand") ||
    summaryLower.includes("not sure what you mean") ||
    summaryLower.includes("could you clarify") ||
    summaryLower.includes("rephrase") ||
    summaryLower.includes("what kind of food") ||
    summaryLower.includes("sorry, i") ||
    summaryLower.includes("sorry, but");

  if (!primaryCandidate && isLlmUnsureOrClarifying) {
    responseType = "clarification";
  } else if (!primaryCandidate && (responseType === "recommendation" || !json.type)) {
    if (lastPrimaryItem) {
      primaryCandidate = lastPrimaryItem;
    } else {
      const defaultFav = ALL_MENU_ITEMS.find((m) => m.name === "Paneer Roll") || ALL_MENU_ITEMS[0];
      primaryCandidate = {
        item: defaultFav,
        selectedPortion: defaultFav.portionOptions ? "half" : undefined,
        selectedPrice: defaultFav.price,
        score: 0.95,
        matchedReasons: Array.isArray(json.whyFitsList) && json.whyFitsList.length > 0
          ? json.whyFitsList
          : ["Top campus student recommendation", "Prepared fresh in ~10 mins"],
      };
    }
    responseType = "recommendation";
  }

  let smartCombo: MealCombination | undefined = undefined;
  if (json.combination && json.combination.mainItemName && json.combination.pairingItemName) {
    const main = ALL_MENU_ITEMS.find(
      (m) => m.name.toLowerCase() === json.combination.mainItemName.toLowerCase()
    );
    const pairing = ALL_MENU_ITEMS.find(
      (m) => m.name.toLowerCase() === json.combination.pairingItemName.toLowerCase()
    );
    if (main && pairing) {
      smartCombo = {
        mainItem: main,
        mainPrice: main.price,
        pairingItem: pairing,
        pairingPrice: pairing.price,
        totalPrice: main.price + pairing.price,
        comboReason: json.combination.comboReason || `${main.name} paired with ${pairing.name}`,
      };
    }
  }

  const alternatives: AlternativeCandidate[] = [];
  if (Array.isArray(json.alternatives)) {
    for (const alt of json.alternatives) {
      if (alt.itemName) {
        const found = ALL_MENU_ITEMS.find(
          (m) => m.name.toLowerCase() === alt.itemName.toLowerCase()
        );
        if (found) {
          const isCheaper = primaryCandidate ? found.price < primaryCandidate.selectedPrice : false;
          const isOtherShop = primaryCandidate ? found.shop !== primaryCandidate.item.shop : false;
          const altType: AlternativeCandidate["type"] = isCheaper
            ? "cheaper"
            : isOtherShop
            ? "other_shop"
            : "relaxed_constraint";

          alternatives.push({
            item: found,
            selectedPrice: found.price,
            reason: alt.reason || "Alternative option",
            type: altType,
          });
        }
      }
    }
  }

  const updatedState: UserPreferenceState = {
    ...currentState,
    rawQuery: query,
    budget: json.updatedState?.budget !== undefined ? json.updatedState.budget : currentState.budget,
    dietary: json.updatedState?.dietary !== undefined ? json.updatedState.dietary : currentState.dietary,
    availableTime: json.updatedState?.availableTime !== undefined ? json.updatedState.availableTime : currentState.availableTime,
    craving: json.updatedState?.cravings || currentState.craving,
    exclusions: json.updatedState?.exclusions || currentState.exclusions,
  };

  const response: DecisionResponse = {
    type: responseType,
    primaryItem: primaryCandidate,
    combination: smartCombo,
    alternatives,
    summaryText: cleanedSummary || "Here is a recommendation from the canteen menu.",
    whyFitsList: Array.isArray(json.whyFitsList) ? json.whyFitsList : [],
    suggestedFollowUps: Array.isArray(json.suggestedFollowUps) && json.suggestedFollowUps.length > 0
      ? json.suggestedFollowUps
      : ["Anything from Mughlai Affair's?", "Something cheaper", "What about chicken?", "Start a new decision"],
    activePreferences: updatedState,
  };

  return { response, nextState: updatedState };
}
