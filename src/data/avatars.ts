export interface CuteAvatar {
  id: string;
  name: string;
  foodTag: string;
  bgColor: string;
  accentColor: string;
}

export const CUTE_AVATARS: CuteAvatar[] = [
  { id: "boba-cat", name: "Boba Kitty", foodTag: "Boba Lover", bgColor: "#fbcfe8", accentColor: "#ec4899" },
  { id: "ramen-panda", name: "Ramen Panda", foodTag: "Noodle Fan", bgColor: "#dbeafe", accentColor: "#3b82f6" },
  { id: "chai-fox", name: "Chai Fox", foodTag: "Cutting Chai", bgColor: "#fed7aa", accentColor: "#f97316" },
  { id: "burger-pup", name: "Burger Pup", foodTag: "Snack Master", bgColor: "#fef08a", accentColor: "#eab308" },
  { id: "samosa-monkey", name: "Samosa Monki", foodTag: "Crispy Cravings", bgColor: "#ffedd5", accentColor: "#ea580c" },
  { id: "matcha-bunny", name: "Matcha Bunny", foodTag: "Green Tea Lover", bgColor: "#bbf7d0", accentColor: "#22c55e" },
  { id: "pizza-bear", name: "Pizza Bear", foodTag: "Slice Hunter", bgColor: "#fecdd3", accentColor: "#e11d48" },
  { id: "chef-penguin", name: "Chef Penguin", foodTag: "Master Chef", bgColor: "#e0e7ff", accentColor: "#6366f1" },
  { id: "taco-tiger", name: "Taco Tiger", foodTag: "Spicy Wraps", bgColor: "#ffedd5", accentColor: "#f97316" },
  { id: "coffee-koala", name: "Coffee Koala", foodTag: "Latte Addict", bgColor: "#e2e8f0", accentColor: "#64748b" },
  { id: "donut-otter", name: "Donut Otter", foodTag: "Sweet Tooth", bgColor: "#f5d0fe", accentColor: "#a855f7" },
  { id: "dosa-elephant", name: "Dosa Ellie", foodTag: "South Canteen", bgColor: "#ccfbf1", accentColor: "#14b8a6" },
];

export function getRandomAvatarId(): string {
  const index = Math.floor(Math.random() * CUTE_AVATARS.length);
  return CUTE_AVATARS[index].id;
}

const STORAGE_KEY = "canteencue_user_avatar_id";
const MANUAL_OVERRIDE_KEY = "canteencue_avatar_manual_override";
const PER_USER_AVATAR_PREFS_KEY = "canteencue_user_avatar_prefs";

export interface UserAvatarPreference {
  avatarId: string;
  manualOverride: boolean;
}

export function normalizeAvatarAccountKey(accountIdOrEmail: string | null | undefined): string {
  const clean = (accountIdOrEmail || "").trim().toLowerCase();
  return clean || "guest";
}

export function getUserAvatarPreference(
  accountIdOrEmail: string | null | undefined
): UserAvatarPreference | null {
  if (typeof window === "undefined") return null;
  try {
    const key = normalizeAvatarAccountKey(accountIdOrEmail);
    const raw = localStorage.getItem(PER_USER_AVATAR_PREFS_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, UserAvatarPreference>;
    const pref = map?.[key];
    if (pref && typeof pref.avatarId === "string" && CUTE_AVATARS.some((a) => a.id === pref.avatarId)) {
      return {
        avatarId: pref.avatarId,
        manualOverride: Boolean(pref.manualOverride),
      };
    }
  } catch {}
  return null;
}

export function saveUserAvatarPreference(
  accountIdOrEmail: string | null | undefined,
  avatarId: string,
  manualOverride: boolean
): void {
  if (typeof window === "undefined") return;
  try {
    const key = normalizeAvatarAccountKey(accountIdOrEmail);
    const raw = localStorage.getItem(PER_USER_AVATAR_PREFS_KEY);
    const map: Record<string, UserAvatarPreference> = raw ? JSON.parse(raw) : {};
    map[key] = { avatarId, manualOverride };
    localStorage.setItem(PER_USER_AVATAR_PREFS_KEY, JSON.stringify(map));
  } catch {}
}

export function hasManualAvatarOverride(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(MANUAL_OVERRIDE_KEY) === "true";
  } catch {
    return false;
  }
}

export function setManualAvatarOverride(active: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (active) {
      localStorage.setItem(MANUAL_OVERRIDE_KEY, "true");
    } else {
      localStorage.removeItem(MANUAL_OVERRIDE_KEY);
    }
    window.dispatchEvent(new Event("avatar-changed"));
  } catch {}
}

export function getStoredAvatarId(): string {
  if (typeof window === "undefined") return "boba-cat";
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && CUTE_AVATARS.some((a) => a.id === saved)) {
      return saved;
    }
    const fresh = getRandomAvatarId();
    localStorage.setItem(STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return "boba-cat";
  }
}

export function setStoredAvatarId(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
    window.dispatchEvent(new Event("avatar-changed"));
  } catch {}
}
