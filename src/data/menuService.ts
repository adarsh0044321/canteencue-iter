import menuData from "./menu.json";
import { MenuItem, PortionType } from "./types";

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

export function getItemById(id: string): MenuItem | undefined {
  return ALL_MENU_ITEMS.find((item) => item.id === id);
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
