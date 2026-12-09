import { describe, it, expect } from "vitest";
import {
  ALL_MENU_ITEMS,
  MENU_CATALOG_INDEX,
  getCatalogSummary,
  getItemById,
  getItemsByShop,
  getItemsWithinBudget,
  searchMenuCatalog,
} from "../data/menuService";

describe("MenuCatalogIndex — Indexed Catalog Data Structures", () => {
  it("resolves every catalog item in O(1) via byId and getItemById", () => {
    expect(MENU_CATALOG_INDEX.size()).toBe(ALL_MENU_ITEMS.length);
    for (const item of ALL_MENU_ITEMS) {
      expect(getItemById(item.id)).toBe(item);
    }
    expect(getItemById("non-existent-item-id-999")).toBeUndefined();
  });

  it("partitions the entire catalog losslessly across all 9 outlets and 3 dietary types", () => {
    const shops = MENU_CATALOG_INDEX.getShops();
    expect(shops.length).toBe(9);

    let totalAcrossShops = 0;
    for (const shop of shops) {
      const shopItems = getItemsByShop(shop);
      expect(shopItems.length).toBeGreaterThan(0);
      expect(shopItems.every((item) => item.shop === shop)).toBe(true);
      totalAcrossShops += shopItems.length;
    }
    expect(totalAcrossShops).toBe(ALL_MENU_ITEMS.length);

    const veg = MENU_CATALOG_INDEX.getByDietary("vegetarian");
    const nonVeg = MENU_CATALOG_INDEX.getByDietary("non_vegetarian");
    const egg = MENU_CATALOG_INDEX.getByDietary("contains_egg");
    expect(veg.length + nonVeg.length + egg.length).toBe(ALL_MENU_ITEMS.length);
  });

  it("performs exact binary-search budget slicing via getItemsWithinBudget", () => {
    expect(getItemsWithinBudget(-10)).toEqual([]);
    expect(getItemsWithinBudget(0)).toEqual([]);

    const under50 = getItemsWithinBudget(50);
    const expectedUnder50 = ALL_MENU_ITEMS.filter((i) => i.price <= 50);
    expect(under50.length).toBe(expectedUnder50.length);
    for (let i = 1; i < under50.length; i++) {
      expect(under50[i].price).toBeGreaterThanOrEqual(under50[i - 1].price);
      expect(under50[i].price).toBeLessThanOrEqual(50);
    }

    const under1000 = getItemsWithinBudget(1000);
    expect(under1000.length).toBe(ALL_MENU_ITEMS.length);
  });

  it("supports multi-token inverted index search and combined structured queries", () => {
    const paneerRollHits = MENU_CATALOG_INDEX.searchByTokens("paneer roll");
    expect(paneerRollHits.length).toBeGreaterThan(0);
    expect(
      paneerRollHits.some((item) => item.name.toLowerCase().includes("paneer") && item.name.toLowerCase().includes("roll"))
    ).toBe(true);

    const filtered = searchMenuCatalog({
      shop: "ITER JUICE CENTRE",
      dietary: "vegetarian",
      maxPrice: 50,
      searchQuery: "shake",
    });
    expect(filtered.length).toBeGreaterThan(0);
    for (const item of filtered) {
      expect(item.shop).toBe("ITER JUICE CENTRE");
      expect(item.dietary).toBe("vegetarian");
      expect(item.price).toBeLessThanOrEqual(50);
    }
  });

  it("computes accurate catalog summary statistics and price invariants", () => {
    const summary = getCatalogSummary();
    expect(summary.totalItems).toBe(ALL_MENU_ITEMS.length);
    expect(summary.availableItems).toBeLessThanOrEqual(summary.totalItems);
    expect(summary.categoriesCount).toBeGreaterThan(5);
    expect(summary.outlets.length).toBe(9);

    const outletTotal = summary.outlets.reduce((sum, o) => sum + o.totalItems, 0);
    expect(outletTotal).toBe(summary.totalItems);

    for (const outlet of summary.outlets) {
      expect(outlet.minPrice).toBeLessThanOrEqual(outlet.averagePrice);
      expect(outlet.averagePrice).toBeLessThanOrEqual(outlet.maxPrice);
      expect(outlet.floor.length).toBeGreaterThan(0);
    }
  });

  it("handles punctuation-only search queries and NaN budgets safely", () => {
    expect(getItemsWithinBudget(Number.NaN)).toEqual([]);
    expect(searchMenuCatalog({ searchQuery: "???" })).toEqual([]);
  });
});
