import { MenuItem, UserPreferenceState, PortionType } from "../data/types";
import { getAllPortionsForMenuItem } from "../data/menuService";
import { expandAllergenTerms } from "./preferenceParser";

export interface EvaluatedPortionItem {
  item: MenuItem;
  portion?: PortionType;
  price: number;
}

export interface FilterResult {
  passed: EvaluatedPortionItem[];
  allCandidatesCount: number;
  tradeoffAnalysis?: {
    failedConstraint: "budget" | "dietary" | "protein" | "exclusion" | "shop" | "allergy_unverified";
    explanation: string;
    suggestedRelaxation: string;
    relaxedCandidates: EvaluatedPortionItem[];
  };
}

export function hasVerifiedIngredients(item: MenuItem): boolean {
  return (
    item.ingredientsVerified !== false &&
    Array.isArray(item.ingredients) &&
    item.ingredients.length > 0
  );
}

function textMatchesTerm(text: string, term: string): boolean {
  if (!text || !term) return false;
  if (term.length <= 4) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i").test(text);
  }
  return text.includes(term);
}

export function itemMatchesExclusion(item: MenuItem, rawExclusion: string): boolean {
  const excLower = (rawExclusion || "").trim().toLowerCase();
  if (!excLower) return false;

  const name = item.name.toLowerCase();
  const cat = item.category.toLowerCase();
  const ft = (item.foodType || "").toLowerCase();
  const tags = (item.tags || []).map((t) => t.toLowerCase());
  const ingredients = (item.ingredients || []).map((ing) => ing.toLowerCase());

  if (excLower === "spicy" || excLower === "spice" || excLower === "hot") {
    if (
      item.spiceLevel === "spicy" ||
      tags.includes("spicy") ||
      name.includes("spicy") ||
      name.includes("schezwan") ||
      name.includes("chilli") ||
      name.includes("chilly") ||
      ingredients.some((ing) => ing.includes("chilli") || ing.includes("chilly") || ing.includes("pepper"))
    ) {
      return true;
    }
  }

  if (excLower === "sweet" || excLower === "sugar") {
    if (
      tags.includes("sweet") ||
      cat.includes("dessert") ||
      cat.includes("desserts") ||
      name.includes("sweet") ||
      name.includes("sugar") ||
      ingredients.some((ing) => ing.includes("sugar") || ing.includes("syrup"))
    ) {
      return true;
    }
  }

  if (excLower === "heavy" || excLower === "filling") {
    if (item.fillingLevel === "heavy") {
      return true;
    }
  }

  const expandedTerms = expandAllergenTerms(excLower);
  if (expandedTerms.includes("egg") && item.dietary === "contains_egg") {
    return true;
  }

  return expandedTerms.some(
    (term) =>
      textMatchesTerm(name, term) ||
      textMatchesTerm(cat, term) ||
      textMatchesTerm(ft, term) ||
      tags.some((t) => textMatchesTerm(t, term)) ||
      ingredients.some((ing) => textMatchesTerm(ing, term))
  );
}

export function filterCandidates(
  menuItems: MenuItem[],
  state: UserPreferenceState
): FilterResult {
  // 1. Expand all menu items to their available portions
  const allPortions: EvaluatedPortionItem[] = [];
  for (const item of menuItems) {
    if (item.availability !== false) {
      allPortions.push(...getAllPortionsForMenuItem(item));
    }
  }

  // 2. Apply hard constraints step by step to identify bottlenecks
  let currentCandidates = [...allPortions];

  // A. Dietary restriction (Strict hard constraint)
  if (state.dietary === "vegetarian") {
    currentCandidates = currentCandidates.filter(
      (c) => c.item.dietary === "vegetarian"
    );
  }

  // B. Specific Protein requirement (Hard constraint if explicitly asked)
  if (state.preferredProtein) {
    const protein = state.preferredProtein.toLowerCase();
    currentCandidates = currentCandidates.filter((c) => {
      const name = c.item.name.toLowerCase();
      const tags = c.item.tags || [];
      return (
        name.includes(protein) ||
        tags.includes(protein) ||
        c.item.category.toLowerCase().includes(protein)
      );
    });
  }

  // C. Food Type requirement (e.g. noodles, rice, roll, thali)
  if (state.preferredFoodType) {
    const ft = state.preferredFoodType.toLowerCase();
    currentCandidates = currentCandidates.filter((c) => {
      const itemFt = (c.item.foodType || "").toLowerCase();
      const cat = c.item.category.toLowerCase();
      const name = c.item.name.toLowerCase();
      return itemFt.includes(ft) || cat.includes(ft) || name.includes(ft);
    });
  }

  // C.1 If user explicitly requested a "filling" or "heavy" meal, exclude pure beverages from primary candidates
  if (state.craving && (state.craving.includes("filling") || state.craving.includes("heavy"))) {
    const nonBeverages = currentCandidates.filter(
      (c) => c.item.foodType !== "beverage" && c.item.category.toLowerCase() !== "beverages"
    );
    if (nonBeverages.length > 0) {
      currentCandidates = nonBeverages;
    }
  }

  // D. Exclusions & Allergies (Hard constraint checking name, category, tags, AND ingredients)
  const allExclusionTerms = Array.from(
    new Set([...(state.exclusions || []), ...(state.allergies || [])])
  );
  if (allExclusionTerms.length > 0) {
    for (const exc of allExclusionTerms) {
      currentCandidates = currentCandidates.filter((c) => !itemMatchesExclusion(c.item, exc));
    }
  }

  // D.1 Allergy safety gate: Do NOT treat dishes without verified ingredient lists as allergy-safe
  const activeAllergies = (state.allergies || []).filter(Boolean);
  if (activeAllergies.length > 0) {
    const verifiedSafeCandidates = currentCandidates.filter((c) => hasVerifiedIngredients(c.item));
    if (verifiedSafeCandidates.length === 0) {
      const allergenLabel = activeAllergies.join(", ");
      return {
        passed: [],
        allCandidatesCount: allPortions.length,
        tradeoffAnalysis: {
          failedConstraint: "allergy_unverified",
          explanation: `I cannot verify any dish as safe for a ${allergenLabel} allergy because the canteen menu items do not have verified ingredient lists (cooking oils, sauces, or cross-contact are unverified).`,
          suggestedRelaxation: `Please verify ingredients and preparation directly with the canteen outlet counter before ordering.`,
          relaxedCandidates: [],
        },
      };
    }
    currentCandidates = verifiedSafeCandidates;
  }

  // E. Shop preference (if user explicitly requested one shop)
  if (state.preferredShop) {
    currentCandidates = currentCandidates.filter(
      (c) => c.item.shop === state.preferredShop
    );
  }

  // F. Budget constraint (Strict hard constraint if specified)
  if (state.budget !== null) {
    const maxBudget = state.maxBudget ? state.budget : state.budget * 1.05;
    const budgetFiltered = currentCandidates.filter((c) => c.price <= maxBudget);

    if (budgetFiltered.length > 0) {
      return {
        passed: budgetFiltered,
        allCandidatesCount: allPortions.length,
      };
    }

    // Trade-off situation: No items passed the budget with the other active constraints!
    // Example: "Chicken under ₹50"
    const cheapestWithPriorConstraints = currentCandidates.sort(
      (a, b) => a.price - b.price
    );
    const closestOverBudget = cheapestWithPriorConstraints[0];

    // Find non-constraint candidates that DO fit the budget (still strictly honoring allergies/exclusions!)
    const budgetOnlyCandidates =
      activeAllergies.length > 0
        ? currentCandidates.filter((c) => c.price <= maxBudget).sort((a, b) => b.price - a.price)
        : allPortions
            .filter(
              (c) =>
                c.price <= maxBudget &&
                allExclusionTerms.every((exc) => !itemMatchesExclusion(c.item, exc))
            )
            .sort((a, b) => b.price - a.price);

    let explanation = `I couldn't find an option that satisfies all constraints under ₹${state.budget}.`;
    let suggestedRelaxation = "";
    const catalogMinChicken = allPortions
      .filter((c) => c.item.dietary === "non_vegetarian")
      .sort((a, b) => a.price - b.price)[0];
    const catalogMinPaneer = allPortions
      .filter((c) => c.item.name.toLowerCase().includes("paneer"))
      .sort((a, b) => a.price - b.price)[0];

    if (state.preferredProtein === "chicken") {
      const refCandidate = closestOverBudget || catalogMinChicken;
      const minChickenPrice = refCandidate ? refCandidate.price : 70;
      explanation = `The current canteen menu doesn't have a chicken option under ₹${state.budget}. Chicken options start at ₹${minChickenPrice} (such as ${refCandidate?.item.name || "Chicken Roll"}).`;
      suggestedRelaxation = `If ₹${state.budget} is fixed, I can suggest great vegetarian or beverage options within your budget. If chicken is essential, stretching your budget to ₹${minChickenPrice} will work.`;
    } else if (state.preferredProtein === "paneer") {
      const refCandidate = closestOverBudget || catalogMinPaneer;
      const minPaneerPrice = refCandidate ? refCandidate.price : 69;
      explanation = `All paneer options on the canteen menu start at ₹${minPaneerPrice} (such as ${refCandidate?.item.name || "Paneer Roll"}), which exceeds your active ₹${state.budget} budget.`;
      suggestedRelaxation = `You could adjust your budget to ₹${minPaneerPrice} to get ${refCandidate?.item.name || "Paneer Roll"}, or choose budget bites under ₹${state.budget}.`;
    } else {
      const minPrice = closestOverBudget ? closestOverBudget.price : 50;
      explanation = `The options matching your active preferences start at ₹${minPrice}${closestOverBudget ? ` (${closestOverBudget.item.name})` : ""}, which is above your ₹${state.budget} budget.`;
      suggestedRelaxation = `You could either increase your budget slightly to ₹${minPrice} or explore other meal types.`;
    }

    return {
      passed: [],
      allCandidatesCount: allPortions.length,
      tradeoffAnalysis: {
        failedConstraint: "budget",
        explanation,
        suggestedRelaxation,
        relaxedCandidates: budgetOnlyCandidates.slice(0, 3),
      },
    };
  }

  return {
    passed: currentCandidates,
    allCandidatesCount: allPortions.length,
  };
}
