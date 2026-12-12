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
import { filterCandidates, hasVerifiedIngredients, itemMatchesExclusion } from "../engine/constraintFilter";
import { rankCandidates } from "../engine/recommender";
import {
  extractRequestedOptionCount,
  isPureConfirmationText,
  parseUserQuery,
} from "../engine/preferenceParser";
import { getSupabaseClient, syncCustomAiConfigToProfile } from "./supabaseClient";

export type AiProvider = "system" | "gemini" | "builtin";

export interface AiConfig {
  provider: AiProvider;
  apiKey: string;
  hasStoredSecret?: boolean;
  model: string;
  enableMemory: boolean;
}

export const YOUTUBE_TUTORIAL_URL = "https://youtu.be/ruecxk8So4Q";

const STORAGE_KEY = "canteencue_ai_config";

// Held strictly in active JS memory — never persisted to localStorage or account metadata.
let inMemoryPersonalKey = "";

export function clearInMemoryPersonalKey(): void {
  inMemoryPersonalKey = "";
}

async function syncPersonalKeyToVault(apiKey: string): Promise<void> {
  if (typeof window === "undefined" || typeof fetch !== "function" || !apiKey) return;
  try {
    await fetch("/gemini", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "x-gemini-api-key": apiKey,
        "x-canteencue-client": "canteencue-web",
      },
      body: JSON.stringify({ action: "store_key" }),
    });
  } catch {}
}

async function clearPersonalKeyVault(): Promise<void> {
  if (typeof window === "undefined" || typeof fetch !== "function") return;
  try {
    await fetch("/gemini", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "x-canteencue-client": "canteencue-web",
      },
      body: JSON.stringify({ action: "clear_key" }),
    });
  } catch {}
}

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
  hasStoredSecret: false,
  model: ADAPTION_DEFAULT_MODEL,
  enableMemory: true,
};

/**
 * Loads AI config from localStorage while keeping personal API keys out of plaintext browser storage
 * and migrating legacy OpenAI / plaintext configurations securely.
 */
export function getStoredAiConfig(): AiConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_AI_CONFIG;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_AI_CONFIG;

    const rawProvider = parsed.provider;
    const rawKey = typeof parsed.apiKey === "string" ? cleanApiKeyInput(parsed.apiKey) : "";
    const hasPersistedVaultFlag = Boolean(parsed.hasStoredSecret);
    const enableMemory = parsed.enableMemory !== false;

    // Migrate legacy OpenAI config or legacy Gemini-without-custom-key straight to System AI (Adaption)
    if (
      rawProvider === "openai" ||
      rawProvider === "system" ||
      (rawProvider === "gemini" &&
        (rawKey === "backend-proxy" ||
          rawKey.startsWith("pt_live_") ||
          (!rawKey && !inMemoryPersonalKey && !hasPersistedVaultFlag)))
    ) {
      const validAdaptionModel = ADAPTION_MODELS.includes(parsed.model)
        ? parsed.model
        : ADAPTION_DEFAULT_MODEL;
      return {
        provider: "system",
        apiKey: "",
        hasStoredSecret: false,
        model: validAdaptionModel,
        enableMemory,
      };
    }

    if (rawProvider === "gemini") {
      const targetModel =
        !parsed.model || DEPRECATED_GEMINI_MODELS.has(parsed.model) || ADAPTION_MODELS.includes(parsed.model)
          ? GEMINI_DEFAULT_MODEL
          : parsed.model;

      // Scrub any legacy plaintext key found in localStorage immediately into memory
      if (rawKey) {
        inMemoryPersonalKey = rawKey;
        try {
          localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
              provider: "gemini",
              apiKey: "",
              hasStoredSecret: true,
              model: targetModel,
              enableMemory,
            })
          );
        } catch {}
      }

      const activeKey = rawKey || inMemoryPersonalKey;
      return {
        provider: "gemini",
        apiKey: activeKey,
        hasStoredSecret: Boolean(activeKey || hasPersistedVaultFlag),
        model: targetModel,
        enableMemory,
      };
    }

    if (rawProvider === "builtin") {
      return {
        provider: "builtin",
        apiKey: "",
        hasStoredSecret: false,
        model: "built-in-neural",
        enableMemory,
      };
    }

    return DEFAULT_AI_CONFIG;
  } catch {
    return DEFAULT_AI_CONFIG;
  }
}

export function saveAiConfig(config: AiConfig, ownerId?: string): AiConfig {
  const cleanedIncomingKey = config.provider === "gemini" ? cleanApiKeyInput(config.apiKey) : "";

  if (config.provider === "gemini") {
    if (cleanedIncomingKey) {
      inMemoryPersonalKey = cleanedIncomingKey;
      void syncPersonalKeyToVault(cleanedIncomingKey);
    }
  } else {
    inMemoryPersonalKey = "";
    if (config.provider === "system" || config.provider === "builtin") {
      void clearPersonalKeyVault();
    }
  }

  const activeSecretKey = config.provider === "gemini" ? cleanedIncomingKey || inMemoryPersonalKey : "";
  const hasSecret = config.provider === "gemini" && Boolean(activeSecretKey || config.hasStoredSecret);
  const resolvedModel =
    config.model || (config.provider === "gemini" ? GEMINI_DEFAULT_MODEL : ADAPTION_DEFAULT_MODEL);

  // Never persist plaintext API keys in browser localStorage or Supabase user_metadata
  const storageSafeConfig: AiConfig = {
    provider: config.provider === "gemini" || config.provider === "builtin" ? config.provider : "system",
    apiKey: "",
    hasStoredSecret: hasSecret,
    model: resolvedModel,
    enableMemory: config.enableMemory !== false,
  };

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(storageSafeConfig));
  } catch (err) {
    console.error("Failed to save AI config to localStorage:", err);
  }
  if (ownerId) void syncCustomAiConfigToProfile(storageSafeConfig, ownerId);

  return {
    ...storageSafeConfig,
    apiKey: activeSecretKey,
  };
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
3. For pure greetings ("hi", "hello", "hey", "how are you") with NO food request, respond politely ("type":"clarification","primaryItemName":null). Whenever the student asks what to eat ("what should I eat", "heyy there what should I eat", "suggest something") even without budget or craving constraints yet, ALWAYS immediately recommend a popular crowd-pleaser dish ("type":"recommendation" with primaryItemName, optional combination, and 2 diverse alternatives across outlets) while inviting them to refine budget/diet. Redirect non-canteen queries ("type":"redirect","primaryItemName":null).
4. For truly off-menu requests (shawarma/tacos/quesadilla/burrito/sushi/croissant): explain our 9 campus outlets serve campus canteen dishes instead and suggest the closest catalog item (e.g., Paneer Pizza, Crispy Paneer Wrap, Italiano Maggi, or Korean Paneer Wrap). Pizza, burger, pasta, momos, sandwich, french fries, waffles, wraps, bao, corn dogs, ice cream, thalis, noodles, biryani, juices, and coffee ARE on the menu!
5. On reactions/negations ("not this", "lighter", "something else"): acknowledge naturally, update exclusions, and recommend a fresh matching dish.
6. TONE & VOICE: Always reply in a consistent, warm, concise, natural English voice across the entire conversation. Even if the student writes casual Hinglish or slang ("arre", "yaar", "bhookh"), understand their intent silently without switching into Hinglish, heavy slang, or exclamation/emoji overload. Avoid emojis in summaryText, keep replies complete and crisp (2-3 complete sentences ending in proper punctuation—never trail off mid-sentence), never start with bracket tags like "[Recommended: ...]", and include 2-3 specific reasons in whyFitsList.
7. CONFIRMATIONS: When the student confirms or accepts a recommendation ("its final now", "fine lets go with that", "let's go with it", "done", "ok", "sounds good", "i'll take it"), confirm that exact previously recommended dish briefly (keep primaryItemName set to that exact dish, set "combination": null and "alternatives": []) and never switch to a different dish.
8. FULL OUTLET NAME & FLOOR: Whenever mentioning a canteen in summaryText or whyFitsList, ALWAYS include both its FULL outlet name and floor matching the catalog headers (e.g., URBAN FLAVOURS (Ground Floor), HALKA PHULKA (Ground Floor), Maggie Point (Ground Floor), Mughlai Affair's (Ground Floor), Store-1 (Ground Floor), ITER JUICE CENTRE (Ground Floor), SAI KHANA KHAZANA (2nd Floor), Anna's Restaurant & Catering (3rd & 5th Floor), Foods and Fun (4th Floor)). Never abbreviate store names.
9. OPTION COUNT & ALTERNATIVES: Respect any option count the user specifies! If they ask for a single pick ("just one", "only 1", "one random recommendation", "pick one") or ask details about one specific dish, set "alternatives": []. If they ask for an exact number N (e.g. "2 options", "top 3"), return N - 1 alternatives. Otherwise, include 3-5 varied, in-stock, in-budget catalog dishes in "alternatives" when exploring a budget or asking for more options.
10. ALLERGY SAFETY: Never certify or recommend an unverified menu item as allergy-safe (e.g., peanut-free, nut-free, dairy-free, gluten-free) when ingredients are not verified in the catalog. If the student states an allergy and ingredient lists aren't verified, clearly warn them and advise checking ingredients directly with the outlet counter.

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

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findWholePhraseMenuItem(text: string, preferredDietary?: "vegetarian" | "non_vegetarian" | null) {
  const candidates = MENU_ITEMS_BY_NAME_LENGTH.filter((item) => {
    if (item.availability === false) return false;
    if (preferredDietary === "vegetarian" && item.dietary !== "vegetarian") return false;
    return true;
  });

  const shopMention = candidates.find((item) =>
    text.toLowerCase().includes(item.shop.toLowerCase())
  )?.shop;

  const findMatchInPool = (pool: typeof candidates) =>
    pool.find((item) => {
      const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(item.name)}(?:$|[^a-z0-9])`, "i");
      return pattern.test(text);
    });

  if (shopMention) {
    const shopMatch = findMatchInPool(candidates.filter((i) => i.shop === shopMention));
    if (shopMatch) return shopMatch;
  }

  return findMatchInPool(candidates);
}

/**
 * Detects whether a model summaryText stopped mid-phrase/mid-word even inside valid closed JSON.
 */
export function isSummaryLikelyTruncated(summaryText: string): boolean {
  const clean = String(summaryText || "").trim();
  if (!clean) return true;

  if (/[,:;(/\\\-—]\s*$/.test(clean) || /(?:Rs|No|vs|etc)\.\s*$/i.test(clean)) {
    return true;
  }

  if (/[.!?…]["')\]*]*\s*$/.test(clean)) {
    return false;
  }

  if (
    /\b(?:a|an|the|and|or|but|so|yet|nor|with|without|for|from|to|at|in|on|of|by|as|into|onto|near|under|below|above|around|about|through|between|during|before|after|is|am|are|was|were|be|been|being|has|have|had|do|does|did|can|could|will|would|shall|should|may|might|must|get|getting|got|try|trying|grab|grabbing|order|ordering|pick|picking|enjoy|enjoying|have|having|recommend|suggest|choose|paired|pair|served|available|located|made|topped|your|our|my|their|its|this|that|these|those|some|any|such|which|who|where|when|how|here|there|only|just|also|either|neither|both|very|more|most|rupees|rs)\s*$/i.test(
      clean
    ) ||
    /₹\s*$/.test(clean) ||
    /\b(?:chilli|garlic|peri|korean|bbq|crispy|butter|masala|fried|steamed|baked|loaded|double|triple|schezwan|tandoori|manchurian|hakka|afghani|mughlai|hyderabadi|kadhai|mix|white|red)\s*$/i.test(
      clean
    )
  ) {
    return true;
  }

  const colonIdx = clean.lastIndexOf(":");
  if (colonIdx !== -1) {
    const tailAfterColon = clean.slice(colonIdx + 1).trim();
    if (
      tailAfterColon.length > 0 &&
      tailAfterColon.length <= 45 &&
      !/(?:₹|\brs\.?|\brupees?)\s*\d+/i.test(tailAfterColon)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Completes or cleanly repairs a cut-off summary using verified canteen item metadata so a broken
 * half-sentence never reaches the chat UI.
 */
export function completeTruncatedSummary(
  summaryText: string,
  primaryCandidate?: RecommendationCandidate,
  smartCombo?: MealCombination,
  alternatives: AlternativeCandidate[] = []
): string {
  const clean = String(summaryText || "").trim();
  if (!isSummaryLikelyTruncated(clean)) {
    return clean;
  }

  if (primaryCandidate) {
    const shopLabel = formatShopWithFloor(primaryCandidate.item.shop, primaryCandidate.item.floor);
    const price = primaryCandidate.selectedPrice;
    const itemDesc = `${primaryCandidate.item.name} from ${shopLabel} for ₹${price}`;

    // Cut-off immediately after a colon + incomplete dish modifier (e.g. "... Mini: Chilli Garlic")
    const colonCut = clean.match(/^(.+?):\s*([^.!?\n]{1,45})$/);
    if (colonCut && !/(?:₹|\brs\.?|\brupees?)\s*\d+/i.test(colonCut[2])) {
      return `${colonCut[1].trim()} — try ${itemDesc}.`;
    }

    if (/\b(?:from|at)\s*$/i.test(clean)) {
      return `${clean} ${shopLabel} (${primaryCandidate.item.name} for ₹${price}).`;
    }

    if (/\bfor\s*$/i.test(clean)) {
      return `${clean} ₹${price}: ${primaryCandidate.item.name} from ${shopLabel}.`;
    }

    if (/\b(?:get|getting|try|trying|have|having|order|ordering|grab|grabbing|pick|picking|enjoy|enjoying|recommend|suggest|with|a|an|the|your|our)\s*$/i.test(clean)) {
      return `${clean} ${itemDesc}.`;
    }

    if (/[,:;(\-—]\s*$/.test(clean)) {
      return `${clean.replace(/[,:;(\-—]+\s*$/, "")}: ${itemDesc}.`;
    }

    return `${clean} — try ${itemDesc}.`;
  }

  if (smartCombo) {
    return `You can go for ${smartCombo.mainItem.name} + ${smartCombo.pairingItem.name} for ₹${smartCombo.totalPrice} total.`;
  }

  if (alternatives.length > 0) {
    return `Here are ${alternatives.length} options from the campus canteen menu that match what you're looking for.`;
  }

  return "Tell me your budget, dietary preference, or preferred canteen floor and I'll pick the best option for you!";
}

/**
 * Extracts and parses a JSON decision object even if wrapped in thinking tags,
 * markdown fences, or natural conversational prose. Flags truncated/cut-off responses safely.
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
    const parsed = JSON.parse(fenceStripped.replace(/,\s*([}\]])/g, "$1"));
    if (parsed && typeof parsed.summaryText === "string" && isSummaryLikelyTruncated(parsed.summaryText)) {
      return { ...parsed, _summaryCutOff: true };
    }
    return parsed;
  } catch {}

  // 2. Balanced brace scan respecting strings/escapes
  const balancedSlice = findBalancedJsonSlice(fenceStripped);
  if (balancedSlice) {
    try {
      const parsed = JSON.parse(balancedSlice.replace(/,\s*([}\]])/g, "$1"));
      if (parsed && typeof parsed.summaryText === "string" && isSummaryLikelyTruncated(parsed.summaryText)) {
        return { ...parsed, _summaryCutOff: true };
      }
      return parsed;
    } catch {}
  }

  // 3. Partial truncated JSON recovery (detect mid-sentence cutoffs like "...Mini: Chilli Garlic")
  const summaryClosedMatch = fenceStripped.match(/"summaryText"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const summaryOpenMatch = fenceStripped.match(/"summaryText"\s*:\s*"((?:[^"\\]|\\.)*)/);
  const rawSummaryCaptured = summaryClosedMatch?.[1] ?? summaryOpenMatch?.[1] ?? "";
  if (rawSummaryCaptured) {
    const itemMatch = fenceStripped.match(/"primaryItemName"\s*:\s*"([^"]+)"/);
    const typeMatch = fenceStripped.match(/"type"\s*:\s*"([^"]+)"/);
    const portionMatch = fenceStripped.match(/"selectedPortion"\s*:\s*"([^"]+)"/);
    let decodedSummary = rawSummaryCaptured;
    try {
      decodedSummary = JSON.parse(`"${rawSummaryCaptured}"`);
    } catch {
      decodedSummary = decodedSummary.replace(/\\n/g, "\n").replace(/\\"/g, '"');
    }
    decodedSummary = decodedSummary.trim();
    const isStringUnterminated = !summaryClosedMatch;
    const summaryIncomplete = isSummaryLikelyTruncated(decodedSummary);

    return {
      type: typeMatch?.[1] || (itemMatch?.[1] ? "recommendation" : "clarification"),
      primaryItemName: itemMatch?.[1] || null,
      selectedPortion: portionMatch?.[1] || null,
      summaryText: decodedSummary,
      whyFitsList: [],
      alternatives: [],
      _wasTruncated: isStringUnterminated || (!itemMatch?.[1] && summaryIncomplete),
      _summaryCutOff: summaryIncomplete,
    };
  }

  // 4. Conversational plain-text prose recovery -> ground cleanly using word boundaries
  const readableProse = fenceStripped
    .replace(/^[{\s]+/, "")
    .replace(/\*{1,2}([^*]+)\*{1,2}/g, "$1")
    .trim();

  if (readableProse && !readableProse.startsWith("{")) {
    const matchedItem = findWholePhraseMenuItem(readableProse);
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
    const proseSummary = readableProse.slice(0, 650);
    return {
      type: matchedItem ? "recommendation" : "clarification",
      primaryItemName: matchedItem ? matchedItem.name : null,
      selectedPortion: matchedItem?.portionOptions ? "half" : null,
      summaryText: proseSummary,
      whyFitsList: enrichedReasons,
      alternatives: [],
      _summaryCutOff: isSummaryLikelyTruncated(proseSummary),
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
      const useSealedVault = !keyCheck.isValid && Boolean(config.hasStoredSecret);
      if (!keyCheck.isValid && !useSealedVault) {
        return {
          success: false,
          message: keyCheck.reason || "Please enter a valid Google AI Studio API key.",
        };
      }

      const rawModel = config.model || GEMINI_DEFAULT_MODEL;
      const targetModel = DEPRECATED_GEMINI_MODELS.has(rawModel) ? GEMINI_DEFAULT_MODEL : rawModel;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-canteencue-client": "canteencue-web",
      };
      if (keyCheck.isValid) {
        headers["x-gemini-api-key"] = keyCheck.cleaned;
      }

      const res = await fetch("/gemini", {
        method: "POST",
        credentials: "same-origin",
        headers,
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

  const recentHistory = filteredHistory.slice(-6);
  for (const msg of recentHistory) {
    if (msg.sender === "user") {
      const text = (msg.text?.trim() || "").slice(0, 700);
      if (!text) continue;
      if (inputMessages.length > 0 && inputMessages[inputMessages.length - 1].role === "user") {
        inputMessages[inputMessages.length - 1].content += `\n${text}`;
      } else {
        inputMessages.push({ role: "user", content: text });
      }
    } else {
      const replyText = buildCleanAssistantHistoryText(msg).slice(0, 700);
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

  let authToken = "";
  try {
    const sb = getSupabaseClient();
    const sessionRes = sb ? await sb.auth.getSession() : null;
    authToken = sessionRes?.data?.session?.access_token || "";
  } catch {}

  const requestHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    "x-canteencue-client": "canteencue-web",
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
  };

  const instructionsText = buildSystemInstruction();

  const executeAdaptionFetch = async (modelToUse: string) => {
    const res = await fetch("/adaption", {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify({
        model: modelToUse,
        instructions: instructionsText,
        input: inputMessages,
        temperature: 0.2,
        max_output_tokens: 1800,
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
    const hasHardTruncation = Boolean(parsed?._wasTruncated || (data?.incomplete && !parsed?.primaryItemName && !parsed?.summaryText));
    const hasRepairableCutoff = Boolean(data?.incomplete || parsed?._summaryCutOff);
    return {
      parsed,
      isIncomplete: hasHardTruncation,
      needsRetry: hasHardTruncation || hasRepairableCutoff,
    };
  };

  let resultAttempt = await executeAdaptionFetch(targetModel);
  if (resultAttempt.needsRetry) {
    // Retry once on a fast non-reasoning model so truncated JSON or half-finished summaries rarely surface
    const retryModel = targetModel === "gemma-4-31b-it" ? "qwen3.8-27b" : "gemma-4-31b-it";
    try {
      const retryAttempt = await executeAdaptionFetch(retryModel);
      if (!retryAttempt.needsRetry || (!retryAttempt.isIncomplete && resultAttempt.isIncomplete)) {
        resultAttempt = retryAttempt;
      }
    } catch {}
  }

  if (resultAttempt.isIncomplete) {
    throw new Error("System AI returned an incomplete truncated response.");
  }

  return mapLlmJsonToDecisionResponse(resultAttempt.parsed, currentState, query, _lastPrimaryItem);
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
  const useSealedVault = !keyCheck.isValid && Boolean(config.hasStoredSecret);
  if (!keyCheck.isValid && !useSealedVault) {
    throw new Error(`CUSTOM_KEY_MISSING: ${keyCheck.reason}`);
  }

  const contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [];

  const filteredHistory = history.filter((msg, idx) => {
    if (idx === history.length - 1 && msg.sender === "user" && msg.text?.trim() === query.trim()) {
      return false;
    }
    return true;
  });

  const recentHistory = filteredHistory.slice(-6);
  for (const msg of recentHistory) {
    if (msg.sender === "user") {
      const text = (msg.text?.trim() || "").slice(0, 700);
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
      const replyText = buildCleanAssistantHistoryText(msg).slice(0, 700);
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
      maxOutputTokens: 1800,
      responseMimeType: "application/json",
    },
  };

  const geminiHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    "x-canteencue-client": "canteencue-web",
  };
  if (keyCheck.isValid) {
    geminiHeaders["x-gemini-api-key"] = keyCheck.cleaned;
  }

  const res = await fetch("/gemini", {
    method: "POST",
    credentials: "same-origin",
    headers: geminiHeaders,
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
  if (data?.incomplete || parsed?._wasTruncated) {
    throw new Error(`Incomplete truncated response from Gemini (${targetModel})`);
  }
  return mapLlmJsonToDecisionResponse(parsed, currentState, query, _lastPrimaryItem);
}

/**
 * Resolves a menu item name while honoring availability, outlet context in summaryText,
 * dietary boundaries, and optional price disambiguation (e.g. two Cappuccinos in Foods and Fun).
 */
function findContextualMenuItem(
  itemName: string,
  contextText: string,
  preferredDietary: "vegetarian" | "non_vegetarian" | null,
  excludeIds: Set<string> = new Set()
) {
  const target = itemName.trim().toLowerCase();
  if (!target) return undefined;

  const availablePool = ALL_MENU_ITEMS.filter(
    (m) => m.availability !== false && !excludeIds.has(m.id)
  );
  const dietaryPool =
    preferredDietary === "vegetarian"
      ? availablePool.filter((m) => m.dietary === "vegetarian")
      : availablePool;

  const exactMatches = dietaryPool.filter((m) => m.name.toLowerCase() === target);
  const fuzzyMatches =
    exactMatches.length > 0
      ? exactMatches
      : dietaryPool.filter(
          (m) => m.name.toLowerCase().includes(target) || target.includes(m.name.toLowerCase())
        );

  if (fuzzyMatches.length === 0) return undefined;
  if (fuzzyMatches.length === 1) return fuzzyMatches[0];

  const lowerContext = contextText.toLowerCase();
  const byShop = fuzzyMatches.find((m) => lowerContext.includes(m.shop.toLowerCase()));
  if (byShop) {
    const sameShopAll = fuzzyMatches.filter((m) => m.shop === byShop.shop);
    const byPrice = sameShopAll.find(
      (m) =>
        lowerContext.includes(`₹${m.price}`) ||
        lowerContext.includes(`rs ${m.price}`) ||
        lowerContext.includes(`rs. ${m.price}`)
    );
    return byPrice || byShop;
  }
  return fuzzyMatches[0];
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

  const cleanedSummary = cleanUserFacingSummaryText(json.summaryText || "");
  const effectiveDietary: "vegetarian" | "non_vegetarian" | null =
    json.updatedState?.dietary !== undefined ? json.updatedState.dietary : currentState.dietary;
  const activeBudget: number | null =
    json.updatedState?.budget !== undefined ? json.updatedState.budget : currentState.budget;
  const excludeIds = new Set<string>();

  let primaryCandidate: RecommendationCandidate | undefined = undefined;
  if (json.primaryItemName) {
    const matchedItem = findContextualMenuItem(
      json.primaryItemName,
      cleanedSummary,
      effectiveDietary,
      excludeIds
    );

    if (matchedItem) {
      const portion = json.selectedPortion || (matchedItem.portionOptions ? "half" : undefined);
      const price = getItemPriceForPortion(matchedItem, portion);
      if (activeBudget === null || price <= activeBudget * 1.15) {
        primaryCandidate = {
          item: matchedItem,
          selectedPortion: portion,
          selectedPrice: price,
          score: 0.96,
          matchedReasons:
            Array.isArray(json.whyFitsList) && json.whyFitsList.length > 0
              ? json.whyFitsList
              : ["Matches your preferences"],
        };
      }
    }
  }

  // If primaryItemName wasn't matched directly, try grounded whole-phrase match from summaryText ONLY if not unsure
  const summaryLower = cleanedSummary.toLowerCase();
  const isLlmUnsureOrClarifying =
    responseType === "clarification" ||
    responseType === "redirect" ||
    responseType === "question" ||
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

  if (!primaryCandidate && !isLlmUnsureOrClarifying && cleanedSummary) {
    const inferredFromSummary = findWholePhraseMenuItem(cleanedSummary, effectiveDietary);
    if (
      inferredFromSummary &&
      (!json.primaryItemName ||
        inferredFromSummary.name.toLowerCase().includes(String(json.primaryItemName).toLowerCase()))
    ) {
      const portion = inferredFromSummary.portionOptions ? "half" : undefined;
      const price = getItemPriceForPortion(inferredFromSummary, portion);
      primaryCandidate = {
        item: inferredFromSummary,
        selectedPortion: portion,
        selectedPrice: price,
        score: 0.9,
        matchedReasons:
          Array.isArray(json.whyFitsList) && json.whyFitsList.length > 0
            ? json.whyFitsList
            : [`Served at ${formatShopWithFloor(inferredFromSummary.shop, inferredFromSummary.floor)}`, `₹${price}`],
      };
    }
  }

  const lowerQuery = query.toLowerCase();
  const isPureConfirm = Boolean(lastPrimaryItem) && isPureConfirmationText(query);
  const requestedCount = extractRequestedOptionCount(query);

  const isReferencingLastItem =
    Boolean(lastPrimaryItem) &&
    (isPureConfirm ||
      /\b(final|lock it|i'?ll take it|sounds good|ok|okay|done|yes|yeah|confirm|where is|which floor|prep time|how much|price of it)\b/i.test(
        lowerQuery
      ) ||
      (lastPrimaryItem?.item.name && summaryLower.includes(lastPrimaryItem.item.name.toLowerCase()))) &&
    !/\b(spicy|something else|other|another|different|instead|pairing|combo|along with|side|cheaper|lighter|heavy)\b/i.test(
      lowerQuery
    );

  // Lock confirmed dish even if LLM accidentally switched items during "fine lets go with that"
  if (isPureConfirm && lastPrimaryItem) {
    primaryCandidate = lastPrimaryItem;
    responseType = "recommendation";
  }

  if (!primaryCandidate && (isLlmUnsureOrClarifying || !json.primaryItemName)) {
    if (isReferencingLastItem && lastPrimaryItem) {
      primaryCandidate = lastPrimaryItem;
      responseType = "recommendation";
    } else {
      // Never hallucinate or attach an unrelated fallback card when clarifying or unresolved
      responseType = "clarification";
    }
  } else if (!primaryCandidate && (responseType === "recommendation" || !json.type)) {
    if (isReferencingLastItem && lastPrimaryItem) {
      primaryCandidate = lastPrimaryItem;
      responseType = "recommendation";
    } else {
      // LLM returned a dish name that failed catalog/dietary/stock grounding -> degrade cleanly via offline engine
      throw new Error("LLM recommended an ungrounded, unavailable, or constraint-violating item.");
    }
  }

  let smartCombo: MealCombination | undefined = undefined;
  if (!isPureConfirm && json.combination && json.combination.mainItemName && json.combination.pairingItemName) {
    const main = findContextualMenuItem(json.combination.mainItemName, cleanedSummary, effectiveDietary);
    const pairing = findContextualMenuItem(json.combination.pairingItemName, cleanedSummary, effectiveDietary);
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

  const wantsSingleOnly =
    requestedCount === 1 ||
    isPureConfirm ||
    isReferencingLastItem ||
    lowerQuery.trim().startsWith("tell me more about");

  const wantsMultipleOptions =
    !wantsSingleOnly &&
    (typeof requestedCount === "number" && requestedCount >= 2
      ? true
      : /\b(?:more\s+options?|multiple\s+options?|all\s+options?|other\s+options|more\s+choices?|show\s+(?:me\s+)?(?:more|all)?\s*options?|what\s+(?:are\s+)?(?:the\s+|my\s+)?options?|options?\s+(?:under|below|within|for))\b/i.test(
          lowerQuery
        ));

  const targetAlts = wantsSingleOnly
    ? 0
    : typeof requestedCount === "number" && requestedCount >= 2
    ? requestedCount - 1
    : wantsMultipleOptions
    ? 8
    : 5;

  const alternatives: AlternativeCandidate[] = [];
  const seenAltIds = new Set<string>(primaryCandidate ? [primaryCandidate.item.id] : []);
  if (targetAlts > 0 && Array.isArray(json.alternatives)) {
    for (const alt of json.alternatives) {
      if (alt?.itemName && alternatives.length < targetAlts) {
        const found = findContextualMenuItem(alt.itemName, cleanedSummary, effectiveDietary, seenAltIds);
        const minPortionPrice = found
          ? found.portionOptions?.length
            ? Math.min(...found.portionOptions.map((p) => p.price))
            : found.price
          : 0;
        if (found && (activeBudget === null || minPortionPrice <= activeBudget * 1.1)) {
          seenAltIds.add(found.id);
          const resolvedPrice =
            activeBudget !== null && found.price > activeBudget && minPortionPrice <= activeBudget
              ? minPortionPrice
              : found.price;
          const resolvedPortion =
            found.portionOptions?.find((p) => p.price === resolvedPrice)?.portion || undefined;
          const isCheaper = primaryCandidate ? resolvedPrice < primaryCandidate.selectedPrice : false;
          const isOtherShop = primaryCandidate ? found.shop !== primaryCandidate.item.shop : false;
          const altType: AlternativeCandidate["type"] = isCheaper
            ? "cheaper"
            : isOtherShop
            ? "other_shop"
            : "relaxed_constraint";

          alternatives.push({
            item: found,
            selectedPortion: resolvedPortion,
            selectedPrice: resolvedPrice,
            reason: alt.reason || `From ${formatShopWithFloor(found.shop, found.floor)} at ₹${resolvedPrice}.`,
            type: altType,
          });
        }
      }
    }
  }

  const parsedDeterministic = parseUserQuery(query, currentState);
  const deterministicExclusions = parsedDeterministic.extractedPreferences.exclusions || [];
  const deterministicAllergies = parsedDeterministic.extractedPreferences.allergies || [];
  const llmAllergies = Array.isArray(json.updatedState?.allergies) ? json.updatedState.allergies : [];
  const llmExclusions = Array.isArray(json.updatedState?.exclusions) ? json.updatedState.exclusions : [];
  const combinedExclusions = Array.from(
    new Set([...(currentState.exclusions || []), ...deterministicExclusions, ...llmExclusions])
  );
  const combinedAllergies = Array.from(
    new Set([...(currentState.allergies || []), ...deterministicAllergies, ...llmAllergies])
  );
  const allHardExclusions = Array.from(new Set([...combinedExclusions, ...combinedAllergies]));

  const updatedState: UserPreferenceState = {
    ...currentState,
    rawQuery: query,
    budget: json.updatedState?.budget !== undefined ? json.updatedState.budget : currentState.budget,
    dietary: json.updatedState?.dietary !== undefined ? json.updatedState.dietary : currentState.dietary,
    availableTime: json.updatedState?.availableTime !== undefined ? json.updatedState.availableTime : currentState.availableTime,
    craving: json.updatedState?.cravings || currentState.craving,
    exclusions: combinedExclusions,
    allergies: combinedAllergies,
  };

  // Enforce Allergy Safety Gate: Never treat unverified dishes as allergy-safe
  const deterministicMatches = filterCandidates(ALL_MENU_ITEMS, updatedState);
  if (
    combinedAllergies.length > 0 &&
    deterministicMatches.tradeoffAnalysis?.failedConstraint === "allergy_unverified"
  ) {
    return {
      response: {
        type: "no_match_tradeoff",
        summaryText: deterministicMatches.tradeoffAnalysis.explanation,
        whyFitsList: [
          `Active allergy protection: ${combinedAllergies.join(", ")}`,
          "Bundled menu items do not have verified ingredient lists",
          deterministicMatches.tradeoffAnalysis.suggestedRelaxation,
        ],
        alternatives: [],
        suggestedFollowUps: ["Browse full menu", "Start a new decision"],
        activePreferences: updatedState,
      },
      nextState: updatedState,
    };
  }

  // Ensure LLM-selected primary item doesn't violate exclusions/allergies or lack verified ingredients under allergy mode
  if (
    primaryCandidate &&
    (allHardExclusions.some((exc) => itemMatchesExclusion(primaryCandidate!.item, exc)) ||
      (combinedAllergies.length > 0 && !hasVerifiedIngredients(primaryCandidate.item)))
  ) {
    throw new Error("LLM recommended an item that violates allergy or ingredient exclusion rules.");
  }

  const filteredAlternatives = alternatives.filter(
    (alt) =>
      !allHardExclusions.some((exc) => itemMatchesExclusion(alt.item, exc)) &&
      (combinedAllergies.length === 0 || hasVerifiedIngredients(alt.item))
  );
  alternatives.length = 0;
  alternatives.push(...filteredAlternatives);

  let totalMatchingOptionsCount: number | undefined = undefined;
  if (targetAlts > 0 && responseType === "recommendation" && primaryCandidate && !wantsSingleOnly) {
    if (deterministicMatches.passed.length > 0) {
      const rankedFallback = rankCandidates(deterministicMatches.passed, updatedState, {
        maxAlternatives: targetAlts + 2,
      });
      totalMatchingOptionsCount = rankedFallback.totalMatchingCount;
      for (const cand of [
        ...rankedFallback.alternatives,
        ...(rankedFallback.primary
          ? [
              {
                item: rankedFallback.primary.item,
                selectedPortion: rankedFallback.primary.selectedPortion,
                selectedPrice: rankedFallback.primary.selectedPrice,
                reason: `From ${formatShopWithFloor(rankedFallback.primary.item.shop, rankedFallback.primary.item.floor)} at ₹${rankedFallback.primary.selectedPrice}.`,
                type:
                  rankedFallback.primary.selectedPrice < primaryCandidate.selectedPrice
                    ? ("cheaper" as const)
                    : rankedFallback.primary.item.shop !== primaryCandidate.item.shop
                    ? ("other_shop" as const)
                    : ("relaxed_constraint" as const),
              },
            ]
          : []),
      ]) {
        if (alternatives.length >= targetAlts) break;
        if (!seenAltIds.has(cand.item.id)) {
          seenAltIds.add(cand.item.id);
          alternatives.push(cand);
        }
      }
    }
  }

  let resolvedSummary =
    responseType === "clarification" && json.primaryItemName && !primaryCandidate
      ? "Let me pick something directly from our live campus canteen menu for that—tell me your budget or preferred outlet if you'd like!"
      : cleanedSummary
      ? isSummaryLikelyTruncated(cleanedSummary)
        ? completeTruncatedSummary(cleanedSummary, primaryCandidate, smartCombo, alternatives)
        : cleanedSummary
      : completeTruncatedSummary("", primaryCandidate, smartCombo, alternatives);

  if (
    isPureConfirm &&
    lastPrimaryItem &&
    !resolvedSummary.toLowerCase().includes(lastPrimaryItem.item.name.toLowerCase())
  ) {
    const confirmedShop = formatShopWithFloor(lastPrimaryItem.item.shop, lastPrimaryItem.item.floor);
    resolvedSummary = `Great choice! ${lastPrimaryItem.item.name} from ${confirmedShop} is ₹${lastPrimaryItem.selectedPrice}. Head over and enjoy your meal!`;
  }

  const rawFollowUps =
    Array.isArray(json.suggestedFollowUps) && json.suggestedFollowUps.length > 0
      ? json.suggestedFollowUps
      : ["Show more options", "Something cheaper", "What about chicken?", "Start a new decision"];
  const filteredFollowUps =
    requestedCount === 1
      ? rawFollowUps.filter((f: string) => !/more\s+options?/i.test(f))
      : rawFollowUps;

  const response: DecisionResponse = {
    type: responseType,
    primaryItem: primaryCandidate,
    combination: smartCombo,
    alternatives,
    summaryText: resolvedSummary,
    whyFitsList:
      isPureConfirm && lastPrimaryItem
        ? [
            `Confirmed: ${lastPrimaryItem.item.name} (₹${lastPrimaryItem.selectedPrice})`,
            `Outlet: ${formatShopWithFloor(lastPrimaryItem.item.shop, lastPrimaryItem.item.floor)}`,
          ]
        : Array.isArray(json.whyFitsList)
        ? json.whyFitsList
        : [],
    suggestedFollowUps:
      filteredFollowUps.length > 0
        ? filteredFollowUps
        : ["Something else", "Something cheaper", "Start a new decision"],
    activePreferences: updatedState,
    showMultipleOptions: wantsMultipleOptions || undefined,
    requestedOptionCount: requestedCount,
    totalMatchingOptionsCount,
  };

  return { response, nextState: updatedState };
}
