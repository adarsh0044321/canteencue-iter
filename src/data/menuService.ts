import menuData from "./menu.json";
import { createMenuCatalogIndex } from "./menuIndex";
import {
  CatalogQueryOptions,
  CatalogSummaryStats,
  MenuItem,
  PortionType,
  ShopName,
} from "./types";

export const ALL_MENU_ITEMS: MenuItem[] = menuData as MenuItem[];

export const SHOP_FLOORS: Record<string, string> = {
  "URBAN FLAVOURS": "Ground Floor",
  "HALKA PHULKA": "Ground Floor",
  "Maggie Point": "Ground Floor",
  "Mughlai Affair's": "Ground Floor",
  "Store-1": "Ground Floor",
  "ITER JUICE CENTRE": "Ground Floor",
  "SAI KHANA KHAZANA": "2nd Floor",
  "Anna's Restaurant & Catering": "3rd & 5th Floor",
  "Foods and Fun": "4th Floor",
};

export const MENU_CATALOG_INDEX = createMenuCatalogIndex(
  ALL_MENU_ITEMS,
  SHOP_FLOORS
);

/**
 * Formats full campus outlet name together with its floor for chat replies and cards.
 * Keeps menu tabs clean while helping students locate outlets quickly in chat.
 */
export function formatShopWithFloor(shop: string, itemFloor?: string): string {
  const floor = (itemFloor || SHOP_FLOORS[shop] || "").trim();
  return floor ? `${shop} (${floor})` : shop;
}

export function getMenuItems(): MenuItem[] {
  return ALL_MENU_ITEMS;
}

/** O(1) indexed menu lookup by unique dish ID. */
export function getItemById(id: string): MenuItem | undefined {
  return MENU_CATALOG_INDEX.getById(id);
}

/** O(1) outlet-partitioned catalog lookup. */
export function getItemsByShop(shop: ShopName): readonly MenuItem[] {
  return MENU_CATALOG_INDEX.getByShop(shop);
}

/** O(log N) binary-search catalog lookup for dishes at or below a budget cap. */
export function getItemsWithinBudget(maxPrice: number): MenuItem[] {
  return MENU_CATALOG_INDEX.getItemsWithinBudget(maxPrice);
}

/** Indexed multi-criteria catalog query combining partitions, budget slice, and token search. */
export function searchMenuCatalog(options: CatalogQueryOptions): MenuItem[] {
  return MENU_CATALOG_INDEX.query(options);
}

/** Aggregated catalog metrics across all outlets and dietary categories. */
export function getCatalogSummary(): CatalogSummaryStats {
  return MENU_CATALOG_INDEX.getSummaryStats();
}

export function getItemPriceForPortion(item: MenuItem, portion?: PortionType): number {
  if (portion && item.portionOptions) {
    const match = item.portionOptions.find((p) => p.portion === portion);
    if (match) return match.price;
  }
  return item.price;
}

export function getAllPortionsForMenuItem(item: MenuItem): { item: MenuItem; portion?: PortionType; price: number }[] {
  if (item.portionOptions && item.portionOptions.length > 0) {
    return item.portionOptions.map((opt) => ({
      item,
      portion: opt.portion,
      price: opt.price,
    }));
  }
  return [
    {
      item,
      portion: item.portion || "standard",
      price: item.price,
    },
  ];
}
