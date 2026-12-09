import {
  CatalogQueryOptions,
  CatalogSummaryStats,
  DietaryType,
  MenuItem,
  OutletSummaryStat,
  ShopName,
} from "./types";

const DIETARY_TYPES: readonly DietaryType[] = [
  "vegetarian",
  "non_vegetarian",
  "contains_egg",
];

function normalizeTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);
}

/**
 * Multi-index catalog data structure for CanteenCue ITER.
 *
 * Provides:
 * - O(1) lookup by item ID (`byId`)
 * - O(1) partitioned slices by outlet (`byShop`), dietary type (`byDietary`), and category (`byCategory`)
 * - O(log N) binary-search price slicing (`getItemsWithinBudget`)
 * - Inverted token index (`searchByTokens`) for fast keyword/tag retrieval
 * - Aggregated per-outlet and dietary statistics (`getSummaryStats`)
 */
export class MenuCatalogIndex {
  private readonly items: readonly MenuItem[];
  private readonly byIdMap: Map<string, MenuItem>;
  private readonly byShopMap: Map<ShopName, MenuItem[]>;
  private readonly byDietaryMap: Map<DietaryType, MenuItem[]>;
  private readonly byCategoryMap: Map<string, MenuItem[]>;
  private readonly priceSorted: MenuItem[];
  private readonly invertedIndex: Map<string, Set<string>>;
  private readonly floorMap: Readonly<Record<string, string>>;
  private cachedSummary: CatalogSummaryStats | null;

  constructor(
    items: readonly MenuItem[],
    floorMap: Readonly<Record<string, string>> = {}
  ) {
    this.items = items;
    this.floorMap = floorMap;
    this.byIdMap = new Map<string, MenuItem>();
    this.byShopMap = new Map<ShopName, MenuItem[]>();
    this.byDietaryMap = new Map<DietaryType, MenuItem[]>();
    this.byCategoryMap = new Map<string, MenuItem[]>();
    this.invertedIndex = new Map<string, Set<string>>();
    this.cachedSummary = null;

    for (const diet of DIETARY_TYPES) {
      this.byDietaryMap.set(diet, []);
    }

    for (const item of items) {
      this.byIdMap.set(item.id, item);

      const shopList = this.byShopMap.get(item.shop);
      if (shopList) {
        shopList.push(item);
      } else {
        this.byShopMap.set(item.shop, [item]);
      }

      const dietList = this.byDietaryMap.get(item.dietary);
      if (dietList) {
        dietList.push(item);
      } else {
        this.byDietaryMap.set(item.dietary, [item]);
      }

      const catKey = item.category.trim().toLowerCase();
      const catList = this.byCategoryMap.get(catKey);
      if (catList) {
        catList.push(item);
      } else {
        this.byCategoryMap.set(catKey, [item]);
      }

      this.indexItemTokens(item);
    }

    this.priceSorted = [...items].sort((a, b) => a.price - b.price);
  }

  private indexItemTokens(item: MenuItem): void {
    const rawParts: string[] = [
      item.name,
      item.category,
      item.shop,
      ...(item.tags || []),
      ...(item.ingredients || []),
    ];
    if (item.foodType) {
      rawParts.push(item.foodType);
    }

    const uniqueTokens = new Set<string>();
    for (const part of rawParts) {
      for (const token of normalizeTokens(part)) {
        uniqueTokens.add(token);
      }
    }

    for (const token of uniqueTokens) {
      let idSet = this.invertedIndex.get(token);
      if (!idSet) {
        idSet = new Set<string>();
        this.invertedIndex.set(token, idSet);
      }
      idSet.add(item.id);
    }
  }

  /** Returns the menu item for a given ID in O(1) time. */
  getById(id: string): MenuItem | undefined {
    return this.byIdMap.get(id);
  }

  /** Returns all items belonging to the specified campus outlet in O(1) time. */
  getByShop(shop: ShopName): readonly MenuItem[] {
    return this.byShopMap.get(shop) || [];
  }

  /** Returns all items matching the specified dietary classification in O(1) time. */
  getByDietary(dietary: DietaryType): readonly MenuItem[] {
    return this.byDietaryMap.get(dietary) || [];
  }

  /** Returns all items in a given category (case-insensitive) in O(1) time. */
  getByCategory(category: string): readonly MenuItem[] {
    return this.byCategoryMap.get(category.trim().toLowerCase()) || [];
  }

  /** Returns all distinct shop names present in the index. */
  getShops(): ShopName[] {
    return Array.from(this.byShopMap.keys());
  }

  /** Returns total indexed item count. */
  size(): number {
    return this.items.length;
  }

  /**
   * Binary-search lookup returning all items priced at or below `maxPrice`
   * in O(log N + K) time, ordered by price ascending.
   */
  getItemsWithinBudget(maxPrice: number): MenuItem[] {
    if (Number.isNaN(maxPrice) || maxPrice < 0 || this.priceSorted.length === 0) {
      return [];
    }

    let low = 0;
    let high = this.priceSorted.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.priceSorted[mid].price <= maxPrice) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    return this.priceSorted.slice(0, low);
  }

  /**
   * Queries the inverted token index using multi-token intersection.
   * Supports prefix/substring matching against indexed tokens so partial
   * user input (e.g. "piz" or "paneer roll") resolves accurately.
   */
  searchByTokens(query: string): MenuItem[] {
    const queryTokens = normalizeTokens(query);
    if (queryTokens.length === 0) {
      return [...this.items];
    }

    let intersectedIds: Set<string> | null = null;

    for (const qToken of queryTokens) {
      const tokenMatches = new Set<string>();

      const exactSet = this.invertedIndex.get(qToken);
      if (exactSet) {
        for (const id of exactSet) {
          tokenMatches.add(id);
        }
      }

      // Include prefix/substring matches on indexed tokens for partial typing
      for (const [indexedToken, ids] of this.invertedIndex.entries()) {
        if (indexedToken !== qToken && indexedToken.includes(qToken)) {
          for (const id of ids) {
            tokenMatches.add(id);
          }
        }
      }

      if (intersectedIds === null) {
        intersectedIds = tokenMatches;
      } else {
        const nextSet = new Set<string>();
        for (const id of intersectedIds) {
          if (tokenMatches.has(id)) {
            nextSet.add(id);
          }
        }
        intersectedIds = nextSet;
      }

      if (intersectedIds.size === 0) {
        return [];
      }
    }

    const results: MenuItem[] = [];
    if (intersectedIds) {
      for (const id of intersectedIds) {
        const item = this.byIdMap.get(id);
        if (item) {
          results.push(item);
        }
      }
    }
    return results;
  }

  /**
   * Executes a combined structured filter using indexed partitions and binary-searched budgets.
   */
  query(options: CatalogQueryOptions = {}): MenuItem[] {
    const {
      shop = "All",
      dietary = "all",
      maxPrice = null,
      searchQuery = "",
      onlyAvailable = false,
    } = options;

    let baseCandidates: readonly MenuItem[];
    if (shop !== "All") {
      baseCandidates = this.getByShop(shop);
    } else if (dietary !== "all") {
      baseCandidates = this.getByDietary(dietary);
    } else if (maxPrice !== null && maxPrice !== undefined) {
      baseCandidates = this.getItemsWithinBudget(maxPrice);
    } else {
      baseCandidates = this.items;
    }

    const trimmedQuery = searchQuery.trim().toLowerCase();
    let tokenMatchedIds: Set<string> | null = null;
    if (trimmedQuery.length > 0 && normalizeTokens(trimmedQuery).length > 0) {
      const tokenHits = this.searchByTokens(trimmedQuery);
      tokenMatchedIds = new Set(tokenHits.map((it) => it.id));
    }

    return baseCandidates.filter((item) => {
      if (onlyAvailable && item.availability === false) {
        return false;
      }
      if (shop !== "All" && item.shop !== shop) {
        return false;
      }
      if (dietary !== "all" && item.dietary !== dietary) {
        return false;
      }
      if (maxPrice !== null && maxPrice !== undefined && item.price > maxPrice) {
        return false;
      }
      if (trimmedQuery.length > 0) {
        if (tokenMatchedIds && tokenMatchedIds.has(item.id)) {
          return true;
        }
        // Fallback substring check for multi-word phrases across spaces (e.g. "cold coffee")
        const matchesName = item.name.toLowerCase().includes(trimmedQuery);
        const matchesCat = item.category.toLowerCase().includes(trimmedQuery);
        const matchesShop = item.shop.toLowerCase().includes(trimmedQuery);
        const matchesTags = (item.tags || []).some((t) =>
          t.toLowerCase().includes(trimmedQuery)
        );
        const matchesIngredients = (item.ingredients || []).some((ing) =>
          ing.toLowerCase().includes(trimmedQuery)
        );
        return (
          matchesName ||
          matchesCat ||
          matchesShop ||
          matchesTags ||
          matchesIngredients
        );
      }
      return true;
    });
  }

  /**
   * Computes aggregated outlet, dietary, and price-range statistics across the catalog.
   */
  getSummaryStats(): CatalogSummaryStats {
    if (this.cachedSummary) {
      return this.cachedSummary;
    }

    const dietaryCounts: Record<DietaryType, number> = {
      vegetarian: this.getByDietary("vegetarian").length,
      non_vegetarian: this.getByDietary("non_vegetarian").length,
      contains_egg: this.getByDietary("contains_egg").length,
    };

    const outlets: OutletSummaryStat[] = [];
    let availableItems = 0;

    for (const [shop, shopItems] of this.byShopMap.entries()) {
      let minPrice = Number.POSITIVE_INFINITY;
      let maxPrice = 0;
      let priceSum = 0;
      let shopAvailable = 0;
      let detectedFloor = this.floorMap[shop] || "";

      for (const item of shopItems) {
        if (item.price < minPrice) minPrice = item.price;
        if (item.price > maxPrice) maxPrice = item.price;
        priceSum += item.price;
        if (item.availability !== false) {
          shopAvailable++;
          availableItems++;
        }
        if (!detectedFloor && item.floor) {
          detectedFloor = item.floor;
        }
      }

      outlets.push({
        shop,
        floor: detectedFloor,
        totalItems: shopItems.length,
        availableItems: shopAvailable,
        minPrice: shopItems.length > 0 ? minPrice : 0,
        maxPrice,
        averagePrice:
          shopItems.length > 0 ? Math.round(priceSum / shopItems.length) : 0,
      });
    }

    this.cachedSummary = {
      totalItems: this.items.length,
      availableItems,
      categoriesCount: this.byCategoryMap.size,
      dietaryCounts,
      outlets,
    };

    return this.cachedSummary;
  }
}

export function createMenuCatalogIndex(
  items: readonly MenuItem[],
  floorMap: Readonly<Record<string, string>> = {}
): MenuCatalogIndex {
  return new MenuCatalogIndex(items, floorMap);
}
