import {
  UserPreferenceState,
  RecommendationCandidate,
  AlternativeCandidate,
  MealCombination,
} from "../data/types";
import { formatShopWithFloor } from "../data/menuService";

export interface ExplanationOutput {
  summaryText: string;
  whyFitsList: string[];
  suggestedFollowUps: string[];
}

export interface ExplanationOptions {
  showMultipleOptions?: boolean;
  totalMatchingCount?: number;
  requestedOptionCount?: number;
}

export function generateExplanation(
  primary: RecommendationCandidate,
  state: UserPreferenceState,
  alternatives: AlternativeCandidate[],
  combination?: MealCombination,
  options: ExplanationOptions = {}
): ExplanationOutput {
  const item = primary.item;
  const price = primary.selectedPrice;
  const portionStr = primary.selectedPortion && primary.selectedPortion !== "standard"
    ? ` (${primary.selectedPortion === "half" ? "Half" : "Full"} portion)`
    : "";

  const reasons: string[] = [];
  const whyFitsList: string[] = [];

  // 1. Budget breakdown
  if (state.budget !== null) {
    const diff = state.budget - price;
    if (diff > 0) {
      reasons.push(`stays ₹${diff} under your ₹${state.budget} budget`);
      whyFitsList.push(`₹${price} / ₹${state.budget} budget (₹${diff} remaining)`);
    } else {
      reasons.push(`fits your exact ₹${state.budget} budget`);
      whyFitsList.push(`₹${price} / ₹${state.budget} budget (exact fit)`);
    }
  } else {
    whyFitsList.push(`Price: ₹${price}`);
  }

  // 2. Dietary breakdown
  if (state.dietary === "vegetarian" && item.dietary === "vegetarian") {
    reasons.push("satisfies your vegetarian preference");
    whyFitsList.push("Vegetarian ✓");
  } else if (state.preferredProtein) {
    reasons.push(`gives you the ${state.preferredProtein} you wanted`);
    whyFitsList.push(`${state.preferredProtein.charAt(0).toUpperCase() + state.preferredProtein.slice(1)} option ✓`);
  }

  // 3. Craving breakdown
  if (state.craving && state.craving.length > 0) {
    const exclusions = (state.exclusions || []).map((e) => e.toLowerCase());
    const validCravings = state.craving.filter((c: string) => !exclusions.includes(c.toLowerCase()));

    const matchedCravings = validCravings.filter((c: string) =>
      item.tags.map((t) => t.toLowerCase()).includes(c.toLowerCase()) ||
      (c === "spicy" && item.spiceLevel === "spicy") ||
      (c === "filling" && item.fillingLevel === "heavy") ||
      (c === "light" && item.fillingLevel === "light") ||
      (c === "healthy" && (item.tags.includes("healthy") || item.tags.includes("wholesome")))
    );

    if (matchedCravings.length > 0) {
      const cravingStr = matchedCravings.join(" and ");
      reasons.push(`matches your ${cravingStr} preference`);
      for (const mc of matchedCravings) {
        whyFitsList.push(`${mc.charAt(0).toUpperCase() + mc.slice(1)} ✓`);
      }
    }
  }

  // Specialized exclusion callouts (e.g. Non-spicy / Mild ✓)
  if (state.exclusions && (state.exclusions.includes("spicy") || state.exclusions.includes("spice"))) {
    reasons.push("is mild and non-spicy");
    whyFitsList.push("Non-spicy / Mild ✓");
  } else if (state.exclusions && state.exclusions.includes("sweet")) {
    reasons.push("is crisp and non-sweet");
    whyFitsList.push("Non-sweet ✓");
  }

  // 3.5 Mood breakdown
  if (state.mood === "Healthy") {
    reasons.push("provides a wholesome, lighter choice to help you feel refreshed");
    whyFitsList.push("Wholesome & healthy profile ✓");
  } else if (state.mood === "Comfort food") {
    reasons.push("hits the spot for comfort food");
    whyFitsList.push("Comfort food favorite ✓");
  } else if (state.mood === "Quick & light") {
    reasons.push("is quick and light on the stomach");
    whyFitsList.push("Quick & light choice ✓");
  }

  // 4. Time breakdown
  if (state.availableTime !== null) {
    const prep = item.estimatedPreparationTime || 15;
    whyFitsList.push(`Estimated prep ~${prep} min (fits your ${state.availableTime} min window) ✓`);
  }

  // 5. Exclusions mention
  if (state.exclusions && state.exclusions.length > 0) {
    const otherExclusions = state.exclusions.filter((e) => e !== "spicy" && e !== "spice" && e !== "sweet");
    if (otherExclusions.length > 0) {
      whyFitsList.push(`Excludes ${otherExclusions.join(", ")} as requested ✓`);
    }
  }

  // 6. Smart Combo mention
  if (combination) {
    if (state.craving?.includes("combination") || state.rawQuery?.toLowerCase().includes("combo") || state.rawQuery?.toLowerCase().includes("combination")) {
      reasons.push(`pairs with ${combination.pairingItem.name} for a complete ₹${combination.totalPrice} meal combo`);
      whyFitsList.push(`Smart Combo: ${combination.mainItem.name} + ${combination.pairingItem.name} (₹${combination.totalPrice}) ✓`);
    }
  }

  // Shop tag (Full outlet name + floor for clear campus navigation)
  const shopWithFloor = formatShopWithFloor(item.shop, item.floor);
  whyFitsList.push(`From ${shopWithFloor}`);

  // Build natural summary text
  let summaryText = "";
  const totalCount = options.totalMatchingCount ?? 1 + alternatives.length;
  if (options.showMultipleOptions && alternatives.length > 0) {
    const shownTotal = 1 + alternatives.length;
    const budgetPart = state.budget !== null ? ` under ₹${state.budget}` : "";
    const shopPart = state.preferredShop ? ` at ${state.preferredShop}` : " across campus outlets";
    const previewItems = alternatives
      .slice(0, 3)
      .map((a) => `${a.item.name} (₹${a.selectedPrice})`)
      .join(", ");
    const remainingText =
      alternatives.length > 3 ? `, plus ${alternatives.length - 3} more below` : "";
    const catalogCountPart =
      !options.requestedOptionCount && totalCount > shownTotal
        ? ` (showing ${shownTotal} of ${totalCount} matches)`
        : "";
    summaryText = `Here are ${shownTotal} matching options${budgetPart}${shopPart}${catalogCountPart}. Top pick: ${item.name}${portionStr} from ${shopWithFloor} at ₹${price}, alongside ${previewItems}${remainingText}.`;
  } else if (reasons.length > 0) {
    summaryText = `I recommend ${item.name}${portionStr} from ${shopWithFloor} at ₹${price}. It ${reasons.join(", ")}.`;
  } else {
    summaryText = `I recommend ${item.name}${portionStr} from ${shopWithFloor} at ₹${price}. It's a fresh, reliable choice (~${item.estimatedPreparationTime || 15}m prep) that fits your current preferences.`;
  }

  // Generate intelligent contextual follow-up chips
  const suggestedFollowUps: string[] = [];

  if (!options.showMultipleOptions && options.requestedOptionCount !== 1 && totalCount > 1) {
    suggestedFollowUps.push("Show more options");
  }

  // Cheaper alternative check
  if (alternatives.some((a) => a.type === "cheaper")) {
    suggestedFollowUps.push("Something cheaper");
  }

  // Cross-shop check: Dynamically surface alternatives from other campus outlets (full store names)
  const otherShopAlt = alternatives.find((a) => a.item.shop !== item.shop);
  if (otherShopAlt) {
    suggestedFollowUps.push(`Anything from ${otherShopAlt.item.shop}?`);
  } else if (item.shop === "Anna's Restaurant & Catering") {
    suggestedFollowUps.push("Anything from URBAN FLAVOURS?");
  } else if (item.shop === "HALKA PHULKA") {
    suggestedFollowUps.push("Anything from Foods and Fun?");
  } else if (item.shop === "URBAN FLAVOURS") {
    suggestedFollowUps.push("Anything from Foods and Fun?");
  } else {
    suggestedFollowUps.push("Anything from Anna's Restaurant & Catering?");
  }

  // Protein / Dietary switches
  if (item.dietary === "vegetarian" && !state.preferredProtein) {
    suggestedFollowUps.push("What about chicken?");
  } else if (item.dietary === "non_vegetarian") {
    suggestedFollowUps.push("I'm vegetarian");
  }

  // Food type switch
  if (item.foodType === "noodles") {
    suggestedFollowUps.push("I don't want noodles");
  } else if (item.foodType === "rice") {
    suggestedFollowUps.push("I don't want rice");
  }

  suggestedFollowUps.push("Why did you choose this?");

  return {
    summaryText,
    whyFitsList,
    suggestedFollowUps: suggestedFollowUps.slice(0, 4),
  };
}
