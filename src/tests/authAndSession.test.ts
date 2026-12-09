import { describe, it, expect, beforeEach, vi } from "vitest";

// Polyfill localStorage and window for node test runner
const storageMap = new Map<string, string>();
const mockLocalStorage = {
  getItem: (key: string) => storageMap.get(key) || null,
  setItem: (key: string, value: string) => storageMap.set(key, String(value)),
  removeItem: (key: string) => storageMap.delete(key),
  clear: () => storageMap.clear(),
};
(globalThis as any).localStorage = mockLocalStorage;
(globalThis as any).window = { location: { origin: "http://localhost:5174", href: "" } };

import {
  isGuestModeActive,
  setGuestMode,
  isValidEmailFormat,
  validateRealEmail,
  getEmailCategory,
  checkUserAlreadyExists,
  signInWithGoogle,
  registerWithEmailAndPassword,
  signInWithPassword,
  getStoredSavedAccount,
  saveAccountProfile,
  removeStoredAccountProfile,
  recordRegisteredEmail,
  getKnownRegisteredEmails,
  isEmailKnownRegistered,
  getGoogleProfilePhotoUrl,
  loadUserAvatarPreferenceFromMetadata,
  resendVerificationEmail,
  sendPasswordResetOtp,
  signOutUser,
} from "../services/authService";
import {
  getUserAvatarPreference,
  saveUserAvatarPreference,
} from "../data/avatars";
import {
  saveChatSession,
  getChatSession,
  getAllChatSessions,
  deleteChatSession,
  clearAllChatSessions,
  ChatSession,
  isSessionWithin7Days,
  deduplicateChatSessions,
} from "../services/chatDatabase";
import * as supabaseClientMod from "../services/supabaseClient";
import { syncChatMessageToSupabase } from "../services/supabaseClient";
import { INITIAL_PREFERENCE_STATE } from "../engine/conversationState";

describe("Auth and Chat Session Storage", () => {
  beforeEach(async () => {
    mockLocalStorage.clear();
    await clearAllChatSessions();
  });

  it("handles guest mode state in localStorage", () => {
    expect(isGuestModeActive()).toBe(false);
    setGuestMode(true);
    expect(isGuestModeActive()).toBe(true);
    setGuestMode(false);
    expect(isGuestModeActive()).toBe(false);
  });

  it("strictly accepts valid @gmail.com addresses and rejects @soa.ac.in, disposable, or malformed inputs", () => {
    // Valid @gmail.com emails
    expect(validateRealEmail("adarshkumarsingh004@gmail.com").isValid).toBe(true);
    expect(validateRealEmail("student.campus+iter@gmail.com").isValid).toBe(true);

    // Reject non-Gmail institutional and alternative providers (prevents fake domain signups)
    const soaRes = validateRealEmail("bhumika@soa.ac.in");
    expect(soaRes.isValid).toBe(false);
    expect(soaRes.reason).toContain("@gmail.com");

    expect(validateRealEmail("campus.student@outlook.com").isValid).toBe(false);
    expect(validateRealEmail("user@yahoo.co.in").isValid).toBe(false);

    // Disposable & fake domains must be rejected
    const tempRes = validateRealEmail("spammer@tempmail.com");
    expect(tempRes.isValid).toBe(false);
    expect(tempRes.reason).toContain("@gmail.com");

    const mailinatorRes = validateRealEmail("throwaway@mailinator.com");
    expect(mailinatorRes.isValid).toBe(false);

    const testDomainRes = validateRealEmail("anyone@test.com");
    expect(testDomainRes.isValid).toBe(false);

    // Boolean helper wrapper check
    expect(isValidEmailFormat("adarshkumarsingh004@gmail.com")).toBe(true);
    expect(isValidEmailFormat("bhumika@soa.ac.in")).toBe(false);
    expect(isValidEmailFormat("spammer@tempmail.com")).toBe(false);
    expect(isValidEmailFormat("invalid-email")).toBe(false);

    // Malformed inputs
    expect(validateRealEmail("invalid-email").isValid).toBe(false);
    expect(validateRealEmail("test@").isValid).toBe(false);
    expect(validateRealEmail("@gmail.com").isValid).toBe(false);
    expect(validateRealEmail("ab@gmail.com").isValid).toBe(false);
    expect(validateRealEmail("bad..dots@gmail.com").isValid).toBe(false);
    expect(validateRealEmail(".leadingdot@gmail.com").isValid).toBe(false);

    // Live UI category detection
    expect(getEmailCategory("bhumika@soa.ac.in").type).toBe("invalid");
    expect(getEmailCategory("bhumika@soa.ac.in").label).toContain("@gmail.com");
    expect(getEmailCategory("user@gmail.com").type).toBe("standard");
    expect(getEmailCategory("user@gmail.com").label).toContain("Valid Gmail");
    expect(getEmailCategory("").type).toBe("empty");
    expect(getEmailCategory("notanemail").type).toBe("invalid");
  });

  it("extracts validated Google profile picture only for Google OAuth users with HTTPS photos", () => {
    const googleUserWithPhoto = {
      id: "g-1",
      app_metadata: { provider: "google", providers: ["google"] },
      user_metadata: { avatar_url: "https://lh3.googleusercontent.com/a/example-photo=s96-c" },
    } as any;
    expect(getGoogleProfilePhotoUrl(googleUserWithPhoto)).toBe(
      "https://lh3.googleusercontent.com/a/example-photo=s96-c"
    );

    // Google user without profile picture -> null (falls back silently to random mascot)
    const googleUserNoPhoto = {
      id: "g-2",
      app_metadata: { provider: "google", providers: ["google"] },
      user_metadata: {},
    } as any;
    expect(getGoogleProfilePhotoUrl(googleUserNoPhoto)).toBeNull();

    // Email/password user -> always null even if metadata happens to hold an avatar_url
    const emailUser = {
      id: "e-1",
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: { avatar_url: "https://lh3.googleusercontent.com/a/should-ignore" },
    } as any;
    expect(getGoogleProfilePhotoUrl(emailUser)).toBeNull();

    // Non-HTTPS URL rejected
    const httpPhotoGoogleUser = {
      id: "g-3",
      app_metadata: { provider: "google" },
      user_metadata: { picture: "http://insecure.example.com/photo.jpg" },
    } as any;
    expect(getGoogleProfilePhotoUrl(httpPhotoGoogleUser)).toBeNull();
  });

  it("persists manual mascot randomization across sign-out and sign-in without reverting to Google photo", async () => {
    saveUserAvatarPreference("g-user-1", "pizza-bear", true);
    await signOutUser();

    const restoredLocal = getUserAvatarPreference("g-user-1");
    expect(restoredLocal).toEqual({ avatarId: "pizza-bear", manualOverride: true });

    const restoredCloud = loadUserAvatarPreferenceFromMetadata({
      id: "g-user-1",
      user_metadata: {
        avatar_url: "https://lh3.googleusercontent.com/a/example-photo=s96-c",
        preferred_avatar: { avatarId: "ramen-panda", manualOverride: true },
      },
    } as any);
    expect(restoredCloud).toEqual({ avatarId: "ramen-panda", manualOverride: true });

    // Brand new Google user without manual override starts cleanly with null preference
    expect(getUserAvatarPreference("g-new-user")).toBeNull();
    expect(
      loadUserAvatarPreferenceFromMetadata({
        id: "g-new-user",
        user_metadata: { avatar_url: "https://lh3.googleusercontent.com/a/new=s96-c" },
      } as any)
    ).toBeNull();
  });

  it("checks non-existent user registration probe without dispatching live emails", async () => {
    const exists = await checkUserAlreadyExists("non_existent_student_probe_999@gmail.com");
    expect(typeof exists).toBe("boolean");
    expect(exists).toBe(false);
  });

  it("generates a Google OAuth redirect with a PKCE challenge", async () => {
    const probe = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 302 }));
    try {
      const res = await signInWithGoogle();
      expect(res.success).toBe(true);
      const url = new URL(res.url!);
      expect(url.origin).toBe(new URL(supabaseClientMod.getStoredSupabaseConfig().url).origin);
      expect(url.searchParams.get("provider")).toBe("google");
      expect(url.searchParams.get("code_challenge")).toBeTruthy();
    } finally {
      probe.mockRestore();
    }
  });

  it("safely handles registration attempt without sending live bouncing emails in test mode", async () => {
    const res = await registerWithEmailAndPassword(
      "test_student_mock@gmail.com",
      "ValidPass123!",
      "Test Student"
    );
    expect(res).toHaveProperty("success");
    expect(res.success).toBe(true);
  });

  it("requires a valid full name during email registration", async () => {
    const missingNameRes = await registerWithEmailAndPassword(
      "test_student_noname@gmail.com",
      "ValidPass123!",
      "   "
    );
    expect(missingNameRes.success).toBe(false);
    expect(missingNameRes.message.toLowerCase()).toContain("full name");
  });

  it("rejects invalid email formats before contacting Supabase", async () => {
    const res = await registerWithEmailAndPassword(
      "bad-email-without-domain",
      "ValidPass123!",
      "Test Student"
    );
    expect(res.success).toBe(false);
    expect(res.message).toContain("@");
  });

  it("skips Supabase cloud message writes when user is Guest or unauthenticated (prevents 42501 RLS errors)", async () => {
    await expect(
      syncChatMessageToSupabase(
        "session_guest_no_rls",
        { id: "m_guest_1", sender: "user", text: "I have ₹80", timestamp: Date.now() },
        null,
        "Guest Food Decision"
      )
    ).resolves.not.toThrow();
  });

  it("saves, retrieves, lists, and deletes chat sessions", async () => {
    const now = Date.now();
    const session1: ChatSession = {
      id: "session_test_1",
      title: "Pani Puri under ₹200",
      createdAt: now - 2000,
      updatedAt: now - 2000,
      messages: [
        {
          id: "m1",
          sender: "user",
          text: "I want pani puri",
          timestamp: now - 2000,
        },
      ],
      preferenceState: { ...INITIAL_PREFERENCE_STATE, budget: 200 },
    };

    const session2: ChatSession = {
      id: "session_test_2",
      title: "Chicken Kasa — ₹189",
      createdAt: now - 1000,
      updatedAt: now - 1000,
      messages: [
        {
          id: "m2",
          sender: "user",
          text: "chicken kasa full",
          timestamp: now - 1000,
        },
      ],
      preferenceState: { ...INITIAL_PREFERENCE_STATE, budget: 200, dietary: "non_vegetarian" },
    };

    await saveChatSession(session1);
    await saveChatSession(session2);

    const retrieved1 = await getChatSession("session_test_1");
    expect(retrieved1).not.toBeNull();
    expect(retrieved1?.title).toBe("Pani Puri under ₹200");
    expect(retrieved1?.messages.length).toBe(1);

    const allSessions = await getAllChatSessions();
    expect(allSessions.length).toBe(2);
    // Should be sorted updatedAt desc
    expect(allSessions[0].id).toBe("session_test_2");
    expect(allSessions[1].id).toBe("session_test_1");

    await deleteChatSession("session_test_1");
    const remainingSessions = await getAllChatSessions();
    expect(remainingSessions.length).toBe(1);
    expect(remainingSessions[0].id).toBe("session_test_2");
  });

  it("isolates chat histories between different authenticated users and guest", async () => {
    const now = Date.now();
    const userASession: ChatSession = {
      id: "session_user_a_1",
      userId: "user_a@soa.ac.in",
      title: "User A Food Decision",
      createdAt: now - 3000,
      updatedAt: now - 3000,
      messages: [{ id: "m1", sender: "user", text: "veg roll", timestamp: now - 3000 }],
      preferenceState: INITIAL_PREFERENCE_STATE,
    };

    const userBSession: ChatSession = {
      id: "session_user_b_1",
      userId: "user_b@soa.ac.in",
      title: "User B Food Decision",
      createdAt: now - 2000,
      updatedAt: now - 2000,
      messages: [{ id: "m2", sender: "user", text: "chicken thali", timestamp: now - 2000 }],
      preferenceState: INITIAL_PREFERENCE_STATE,
    };

    const guestSession: ChatSession = {
      id: "session_guest_1",
      userId: "guest",
      title: "Guest Decision",
      createdAt: now - 1000,
      updatedAt: now - 1000,
      messages: [{ id: "m3", sender: "user", text: "maggi", timestamp: now - 1000 }],
      preferenceState: INITIAL_PREFERENCE_STATE,
    };

    await saveChatSession(userASession);
    await saveChatSession(userBSession);
    await saveChatSession(guestSession);

    // User A should only see User A's session
    const sessionsA = await getAllChatSessions("user_a@soa.ac.in");
    expect(sessionsA.length).toBe(1);
    expect(sessionsA[0].id).toBe("session_user_a_1");

    // User B should only see User B's session
    const sessionsB = await getAllChatSessions("user_b@soa.ac.in");
    expect(sessionsB.length).toBe(1);
    expect(sessionsB[0].id).toBe("session_user_b_1");

    // Guest should only see guest session
    const guestSessions = await getAllChatSessions("guest");
    expect(guestSessions.length).toBe(1);
    expect(guestSessions[0].id).toBe("session_guest_1");
  });

  it("manages returning user saved profile and cookie persistence for Instagram-style Welcome Back flow", () => {
    // 1. Fresh state should return null
    expect(getStoredSavedAccount()).toBeNull();

    // 2. Save an account profile
    saveAccountProfile("mika.singh@soa.ac.in", "Mika Singh", "samosa-monkey");

    const saved = getStoredSavedAccount();
    expect(saved).not.toBeNull();
    expect(saved?.email).toBe("mika.singh@soa.ac.in");
    expect(saved?.name).toBe("Mika Singh");
    expect(saved?.avatarId).toBe("samosa-monkey");
    expect(typeof saved?.savedAt).toBe("number");

    // 3. Fallback to username if name is not explicitly passed
    saveAccountProfile("adarsh@soa.ac.in");
    const savedAutoName = getStoredSavedAccount();
    expect(savedAutoName?.name).toBe("Adarsh");

    // 4. Remove saved account clears it
    removeStoredAccountProfile();
    expect(getStoredSavedAccount()).toBeNull();
  });

  it("strictly enforces 7-day chat history retention and filters out older sessions", async () => {
    const now = Date.now();
    const activeSession: ChatSession = {
      id: "active_session_3_days_old",
      title: "Active 3-day old decision",
      createdAt: now - 3 * 24 * 60 * 60 * 1000,
      updatedAt: now - 3 * 24 * 60 * 60 * 1000,
      messages: [{ id: "m1", sender: "user", text: "tea", timestamp: now - 3 * 24 * 60 * 60 * 1000 }],
      preferenceState: INITIAL_PREFERENCE_STATE,
    };

    const expiredSession: ChatSession = {
      id: "expired_session_8_days_old",
      title: "Expired 8-day old decision",
      createdAt: now - 8 * 24 * 60 * 60 * 1000,
      updatedAt: now - 8 * 24 * 60 * 60 * 1000,
      messages: [{ id: "m2", sender: "user", text: "samosa", timestamp: now - 8 * 24 * 60 * 60 * 1000 }],
      preferenceState: INITIAL_PREFERENCE_STATE,
    };

    // isSessionWithin7Days check
    expect(isSessionWithin7Days(activeSession, now)).toBe(true);
    expect(isSessionWithin7Days(expiredSession, now)).toBe(false);

    // Save both
    await saveChatSession(activeSession);
    await saveChatSession(expiredSession);

    // Expired session should not be retrieved
    const retrievedExpired = await getChatSession("expired_session_8_days_old");
    expect(retrievedExpired).toBeNull();

    // Active session should be retrieved
    const retrievedActive = await getChatSession("active_session_3_days_old");
    expect(retrievedActive).not.toBeNull();
    expect(retrievedActive?.id).toBe("active_session_3_days_old");

    // Listing sessions only includes active sessions within 7 days
    const all = await getAllChatSessions();
    expect(all.some((s) => s.id === "expired_session_8_days_old")).toBe(false);
    expect(all.some((s) => s.id === "active_session_3_days_old")).toBe(true);
  });

  it("manages known registered email registry and routes between Sign In and Sign Up intelligently", async () => {
    // 1. Initial state: no known emails
    expect(getKnownRegisteredEmails()).toEqual([]);
    expect(isEmailKnownRegistered("student@soa.ac.in")).toBe(false);

    // 2. Registering an email records it
    recordRegisteredEmail("student@soa.ac.in");
    expect(isEmailKnownRegistered("student@soa.ac.in")).toBe(true);
    expect(isEmailKnownRegistered("STUDENT@soa.ac.in")).toBe(true); // Case-insensitive
    expect(getKnownRegisteredEmails()).toContain("student@soa.ac.in");

    // 3. Registering again does not duplicate
    recordRegisteredEmail("student@soa.ac.in");
    expect(getKnownRegisteredEmails().filter((e) => e === "student@soa.ac.in").length).toBe(1);

    // 4. Test account creation records it automatically
    const regResult = await registerWithEmailAndPassword(
      "test_newuser@gmail.com",
      "Password123!",
      "Test User"
    );
    expect(regResult.success).toBe(true);
    expect(isEmailKnownRegistered("test_newuser@gmail.com")).toBe(true);

    // 5. Unregistered email sign-in marks isAccountNotFound: true (mocked Supabase invalid credentials)
    const authSpy = vi.spyOn(supabaseClientMod, "getSupabaseClient").mockReturnValue({
      auth: {
        signInWithPassword: vi.fn().mockResolvedValue({
          data: { user: null, session: null },
          error: { message: "Invalid login credentials", code: "invalid_credentials" },
        }),
      },
    } as any);

    const unregResult = await signInWithPassword("unregistered.user@gmail.com", "anyPassword123!");
    expect(unregResult.success).toBe(false);
    expect(unregResult.isAccountNotFound).toBe(true);
    expect(unregResult.message).toContain("No account found");

    // 6. Known registered email with wrong password marks isAccountNotFound: false
    recordRegisteredEmail("known.student@gmail.com");
    const knownResult = await signInWithPassword("known.student@gmail.com", "wrongPassword123!");
    expect(knownResult.success).toBe(false);
    expect(knownResult.isAccountNotFound).toBe(false);
    expect(knownResult.message).toContain("Incorrect password");
    authSpy.mockRestore();
  });

  it("blocks cross-account getChatSession reads and overwrites inside the same browser", async () => {
    await saveChatSession({
      id: "session_adarsh_private",
      userId: "adarsh@gmail.com",
      title: "Adarsh Private Chat",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [{ id: "m1", sender: "user", text: "Can I get Chocobar Mini?", timestamp: Date.now() }],
      preferenceState: INITIAL_PREFERENCE_STATE,
    });

    // Different user requesting Adarsh's tab session ID must get null
    const leaked = await getChatSession("session_adarsh_private", "ayush@gmail.com", "uid-ayush");
    expect(leaked).toBeNull();

    // Owner requesting own session ID succeeds
    const owned = await getChatSession("session_adarsh_private", "adarsh@gmail.com");
    expect(owned).not.toBeNull();
    expect(owned?.title).toBe("Adarsh Private Chat");

    // Different user attempting to overwrite Adarsh's session ID must be ignored
    await saveChatSession({
      id: "session_adarsh_private",
      userId: "ayush@gmail.com",
      title: "Hijacked Chat",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [{ id: "m2", sender: "user", text: "Hijacked", timestamp: Date.now() }],
      preferenceState: INITIAL_PREFERENCE_STATE,
    });
    const untouched = await getChatSession("session_adarsh_private", "adarsh@gmail.com");
    expect(untouched?.title).toBe("Adarsh Private Chat");
    expect(untouched?.messages).toHaveLength(1);
  });

  it("deduplicates legacy ghost duplicate chat sessions while keeping genuinely separate sessions intact", () => {
    const t0 = Date.now() - 5000;
    const expandedSession: ChatSession = {
      id: "session_uuid_main",
      userId: "adarsh@gmail.com",
      title: "Veg Thali (SAI KHANA KHAZANA)",
      createdAt: t0,
      updatedAt: t0 + 120_000,
      messages: [
        { id: "u1", sender: "user", text: "is everything working fine", timestamp: t0 },
        { id: "a1", sender: "assistant", text: "Yes, everything is working fine.", timestamp: t0 + 400 },
        { id: "u2", sender: "user", text: "Hyaku rupi ika", timestamp: t0 + 119_000 },
      ],
      preferenceState: INITIAL_PREFERENCE_STATE,
    };
    const legacyGhostClone: ChatSession = {
      id: "session_1796500000",
      userId: "adarsh@gmail.com",
      title: "is everything working fine",
      createdAt: t0 + 250,
      updatedAt: t0 + 600,
      messages: [
        { id: "usr_1", sender: "user", text: "is everything working fine", timestamp: t0 + 250 },
        { id: "asst_1", sender: "assistant", text: "Yes, everything is working fine.", timestamp: t0 + 550 },
      ],
      preferenceState: INITIAL_PREFERENCE_STATE,
    };
    const separateLaterSession: ChatSession = {
      id: "session_separate_later",
      userId: "adarsh@gmail.com",
      title: "is everything working fine",
      createdAt: t0 + 60_000,
      updatedAt: t0 + 61_000,
      messages: [
        { id: "u_later", sender: "user", text: "is everything working fine", timestamp: t0 + 60_000 },
        { id: "a_later", sender: "assistant", text: "Yes, everything is working fine.", timestamp: t0 + 60_500 },
      ],
      preferenceState: INITIAL_PREFERENCE_STATE,
    };

    const cleaned = deduplicateChatSessions([legacyGhostClone, expandedSession, separateLaterSession], true);
    expect(cleaned.map((s) => s.id)).toEqual(["session_uuid_main", "session_separate_later"]);
  });

  it("forwards Turnstile captchaToken across Supabase email auth calls when supplied", async () => {
    const signInMock = vi.fn().mockResolvedValue({ data: { user: { id: "u1", email: "captchatest@gmail.com" } }, error: null });
    const signUpMock = vi.fn().mockResolvedValue({ data: { user: { id: "u2", email: "captchatest@gmail.com" }, session: null }, error: null });
    const resendMock = vi.fn().mockResolvedValue({ error: null });
    const resetMock = vi.fn().mockResolvedValue({ error: null });

    const clientSpy = vi.spyOn(supabaseClientMod, "getSupabaseClient").mockReturnValue({
      auth: {
        signInWithPassword: signInMock,
        signUp: signUpMock,
        resend: resendMock,
        resetPasswordForEmail: resetMock,
      },
    } as any);

    await signInWithPassword("captchatest@gmail.com", "StrongPass123!", "turnstile-tok-1");
    expect(signInMock).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "captchatest@gmail.com",
        options: { captchaToken: "turnstile-tok-1" },
      })
    );

    await registerWithEmailAndPassword("captchareg@gmail.com", "StrongPass123!", "Captcha Student", "turnstile-tok-2");
    expect(signUpMock).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "captchareg@gmail.com",
        options: expect.objectContaining({ captchaToken: "turnstile-tok-2" }),
      })
    );

    await resendVerificationEmail("captchareg@gmail.com", "turnstile-tok-3");
    expect(resendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "signup",
        email: "captchareg@gmail.com",
        options: expect.objectContaining({ captchaToken: "turnstile-tok-3" }),
      })
    );

    await sendPasswordResetOtp("captchareg@gmail.com", "turnstile-tok-4");
    expect(resetMock).toHaveBeenCalledWith(
      "captchareg@gmail.com",
      expect.objectContaining({ captchaToken: "turnstile-tok-4" })
    );

    clientSpy.mockRestore();
  });
});
