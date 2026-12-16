import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from "react";
import { User } from "@supabase/supabase-js";
import { Header } from "./components/Header";
import { BackgroundAtmosphere } from "./components/BackgroundAtmosphere";
import { Hero } from "./components/Hero";
import { ChatWorkspace } from "./components/ChatWorkspace";
import { SidebarNavigation } from "./components/SidebarNavigation";

const MenuModal = lazy(() => import("./components/MenuModal").then((m) => ({ default: m.MenuModal })));
const QuickOptionsModal = lazy(() =>
  import("./components/QuickOptionsModal").then((m) => ({ default: m.QuickOptionsModal }))
);
const ApiConfigModal = lazy(() =>
  import("./components/ApiConfigModal").then((m) => ({ default: m.ApiConfigModal }))
);
const LoginPage = lazy(() => import("./components/LoginPage").then((m) => ({ default: m.LoginPage })));
const AvatarModal = lazy(() => import("./components/AvatarModal").then((m) => ({ default: m.AvatarModal })));
const SupportModal = lazy(() => import("./components/SupportModal").then((m) => ({ default: m.SupportModal })));
const ResetPasswordModal = lazy(() =>
  import("./components/ResetPasswordModal").then((m) => ({ default: m.ResetPasswordModal }))
);
import {
  getStoredAvatarId,
  setStoredAvatarId,
  hasManualAvatarOverride,
  setManualAvatarOverride,
  getUserAvatarPreference,
  saveUserAvatarPreference,
  getRandomAvatarId,
} from "./data/avatars";
import { ChatMessage, UserPreferenceState, RecommendationCandidate } from "./data/types";
import { INITIAL_PREFERENCE_STATE } from "./engine/conversationState";
import {
  getStoredAiConfig,
  saveAiConfig,
  DEFAULT_AI_CONFIG,
  AiConfig,
} from "./services/aiService";
import { routeUserDecision } from "./services/hybridRouter";
import {
  saveChatSession,
  getChatSession,
  clearCurrentSessionId,
  pruneExpiredSessions,
  ChatSession,
} from "./services/chatDatabase";
import {
  syncChatMessageToSupabase,
  syncAvatarPreferenceToProfile,
  syncCustomAiConfigToProfile,
} from "./services/supabaseClient";
import {
  getInitialSession,
  subscribeToAuthChanges,
  signOutUser,
  isGuestModeActive,
  setGuestMode,
  loadUserCustomAiConfigFromMetadata,
  getGoogleProfilePhotoUrl,
  saveAccountProfile,
  loadUserAvatarPreferenceFromMetadata,
} from "./services/authService";

function createUniqueId(prefix: string): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {}
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

// Helper to check if a Supabase session or guest state exists synchronously before initial async fetch
function hasLikelyStoredSession(): boolean {
  try {
    if (typeof window === "undefined") return false;
    // Check if returning from Google OAuth or PKCE email verification redirect
    if (
      window.location &&
      ((window.location.hash && window.location.hash.includes("access_token")) ||
        (window.location.search && window.location.search.includes("code=")))
    ) {
      return true;
    }
    if (!window.localStorage) return false;
    if (isGuestModeActive()) return true;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        const item = localStorage.getItem(key);
        if (item && item.includes("access_token")) return true;
      }
    }
  } catch {}
  return false;
}

export const App: React.FC = () => {
  // Authentication & Guest State
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isGuest, setIsGuest] = useState<boolean>(() => isGuestModeActive());
  const [isAuthInitializing, setIsAuthInitializing] = useState<boolean>(() => hasLikelyStoredSession());

  // Mascot Avatar State (Randomized on first visit, switchable anytime)
  const [currentAvatarId, setCurrentAvatarId] = useState<string>(() => getStoredAvatarId());
  const [hasAvatarOverride, setHasAvatarOverride] = useState<boolean>(() => hasManualAvatarOverride());

  // Password recovery modal (triggered when user returns via email reset link)
  const [isRecoveryModalOpen, setIsRecoveryModalOpen] = useState<boolean>(false);

  // Unified Mutually Exclusive Modal State (Closes previous modal when new one opens)
  const [activeModal, setActiveModal] = useState<
    "none" | "menu" | "quick_options" | "api_config" | "avatar" | "login" | "support"
  >("none");

  const isMenuModalOpen = activeModal === "menu";
  const isQuickOptionsOpen = activeModal === "quick_options";
  const isApiConfigOpen = activeModal === "api_config";
  const isAvatarModalOpen = activeModal === "avatar";
  const isLoginModalOpen = activeModal === "login";
  const isSupportModalOpen = activeModal === "support";

  const closeAllModals = useCallback(() => {
    setActiveModal("none");
  }, []);

  const openMenuModal = useCallback(() => {
    setActiveModal("menu");
  }, []);

  const openQuickOptions = useCallback(() => {
    setActiveModal("quick_options");
  }, []);

  const openApiConfig = useCallback(() => {
    setActiveModal("api_config");
  }, []);

  const openAvatarPicker = useCallback(() => {
    setActiveModal("avatar");
  }, []);

  const openLogin = useCallback(() => {
    setActiveModal("login");
  }, []);

  const openSupportModal = useCallback(() => {
    setActiveModal("support");
  }, []);

  // Close modals on Escape key
  useEffect(() => {
    if (activeModal === "none") return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeAllModals();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeModal, closeAllModals]);

  // Sidebar Navigation State (Desktop collapsed rail vs expanded + Mobile drawer)
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("canteencue_sidebar_collapsed") === "true";
    } catch {
      return false;
    }
  });
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);

  // Active Session State
  const [sessionId, setSessionId] = useState<string>(() => createUniqueId("session"));
  const [sessionTitle, setSessionTitle] = useState<string>("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [preferenceState, setPreferenceState] = useState<UserPreferenceState>(INITIAL_PREFERENCE_STATE);
  const [lastPrimary, setLastPrimary] = useState<RecommendationCandidate | undefined>(undefined);

  const [isLoading, setIsLoading] = useState<boolean>(false);

  const [ownedAiConfig, setOwnedAiConfig] = useState(() => ({
    ownerId: null as string | null,
    config: getStoredAiConfig(),
  }));
  const lastProfileAiConfig = useRef<{ ownerId: string; config: AiConfig } | null>(null);
  const aiConfigOwnerId = isGuest ? null : currentUser?.id ?? null;
  const aiConfig = ownedAiConfig.ownerId === aiConfigOwnerId ? ownedAiConfig.config : DEFAULT_AI_CONFIG;

  // Session rate limiting (max 25 requests per session)
  const [requestCount, setRequestCount] = useState<number>(0);
  const MAX_SESSION_REQUESTS = 25;

  const isChatActive = messages.length > 0;
  const isAiApiActive =
    aiConfig.provider === "system" ||
    (aiConfig.provider === "gemini" && !!aiConfig.apiKey.trim());

  const TAB_SESSION_STORAGE_KEY = "canteencue_tab_session_id";
  const activeUserId = !isGuest && currentUser
    ? (currentUser.email?.trim().toLowerCase() || currentUser.id)
    : "guest";
  const currentAccountPrincipal = !isGuest && currentUser
    ? `auth:${currentUser.id}`
    : isGuest
    ? "guest"
    : "anon";
  const activeOwnerRef = useRef<string>(activeUserId);
  const prevPrincipalRef = useRef<string | null>(null);
  const isSubmittingRef = useRef<boolean>(false);
  const sessionCreatedAtRef = useRef<number | null>(null);

  useEffect(() => {
    activeOwnerRef.current = activeUserId;
  }, [activeUserId]);

  const resetActiveConversationState = useCallback(() => {
    const newId = createUniqueId("session");
    sessionCreatedAtRef.current = Date.now();
    isSubmittingRef.current = false;
    setSessionId(newId);
    setSessionTitle("");
    setMessages([]);
    setPreferenceState(INITIAL_PREFERENCE_STATE);
    setLastPrimary(undefined);
    setRequestCount(0);
    clearCurrentSessionId();
    try {
      sessionStorage.removeItem(TAB_SESSION_STORAGE_KEY);
    } catch {}
  }, []);

  // 1. Initialize Supabase Auth & Session Check (Fast, Non-Blocking)
  useEffect(() => {
    let isMounted = true;

    const applyUserAiConfig = (loggedInUser: User) => {
      const config = loadUserCustomAiConfigFromMetadata(loggedInUser) ?? DEFAULT_AI_CONFIG;
      // Auth can re-emit cached metadata before it sees a saved edit.
      const previous = lastProfileAiConfig.current;
      if (
        previous?.ownerId !== loggedInUser.id ||
        previous.config.provider !== config.provider ||
        previous.config.apiKey !== config.apiKey ||
        previous.config.model !== config.model ||
        previous.config.enableMemory !== config.enableMemory
      ) {
        lastProfileAiConfig.current = { ownerId: loggedInUser.id, config };
        // Hydrating the local settings must never write them back to a cloud profile.
        setOwnedAiConfig({ ownerId: loggedInUser.id, config: saveAiConfig(config) });
      }

      // Auto-scrub any legacy plaintext API key from account metadata
      const legacyMetaKey = loggedInUser.user_metadata?.custom_ai_config?.apiKey;
      if (typeof legacyMetaKey === "string" && legacyMetaKey.trim().length > 0) {
        void syncCustomAiConfigToProfile(
          { ...config, apiKey: "", hasStoredSecret: Boolean(config.hasStoredSecret) },
          loggedInUser.id
        );
      }

      const metadataAvatar = loadUserAvatarPreferenceFromMetadata(loggedInUser);
      const localAvatar =
        getUserAvatarPreference(loggedInUser.id) ||
        getUserAvatarPreference(loggedInUser.email);
      const resolvedAvatarPref =
        metadataAvatar?.manualOverride
          ? metadataAvatar
          : localAvatar?.manualOverride
          ? localAvatar
          : metadataAvatar || localAvatar;

      const photoUrl = getGoogleProfilePhotoUrl(loggedInUser);

      if (resolvedAvatarPref?.manualOverride) {
        setStoredAvatarId(resolvedAvatarPref.avatarId);
        setManualAvatarOverride(true);
        setHasAvatarOverride(true);
        setCurrentAvatarId(resolvedAvatarPref.avatarId);
        saveUserAvatarPreference(loggedInUser.id, resolvedAvatarPref.avatarId, true);
        if (loggedInUser.email) {
          saveUserAvatarPreference(loggedInUser.email, resolvedAvatarPref.avatarId, true);
        }
      } else {
        setManualAvatarOverride(false);
        setHasAvatarOverride(false);
        if (resolvedAvatarPref?.avatarId) {
          setStoredAvatarId(resolvedAvatarPref.avatarId);
          setCurrentAvatarId(resolvedAvatarPref.avatarId);
        } else {
          // Assign an isolated per-user fallback mascot cleanly instead of leaking prior user's mascot
          const freshId = getRandomAvatarId();
          setStoredAvatarId(freshId);
          setCurrentAvatarId(freshId);
          saveUserAvatarPreference(loggedInUser.id, freshId, false);
          if (loggedInUser.email) {
            saveUserAvatarPreference(loggedInUser.email, freshId, false);
          }
        }
      }

      if (photoUrl && loggedInUser.email) {
        saveAccountProfile(
          loggedInUser.email,
          loggedInUser.user_metadata?.full_name || loggedInUser.user_metadata?.name,
          resolvedAvatarPref?.manualOverride ? resolvedAvatarPref.avatarId : undefined,
          photoUrl
        );
      }
      try {
        localStorage.removeItem("canteencue_trial_started_at");
      } catch {}
    };

    async function initAuth() {
      void pruneExpiredSessions().catch(() => {});
      try {
        localStorage.removeItem("canteencue_trial_started_at");
      } catch {}
      try {
        const { user } = await getInitialSession();
        if (isMounted) {
          if (user) {
            setCurrentUser(user);
            setIsGuest(false);
            applyUserAiConfig(user);
          } else {
            setIsGuest(isGuestModeActive());
          }
        }
      } catch (err) {
        console.warn("Auth initialization warning:", err);
      } finally {
        if (isMounted) {
          setIsAuthInitializing(false);
        }
      }
    }

    initAuth();

    const unsubscribe = subscribeToAuthChanges((user, event) => {
      if (isMounted) {
        if (event === "PASSWORD_RECOVERY") {
          setIsRecoveryModalOpen(true);
        }
        if (user) {
          setCurrentUser(user);
          setIsGuest(false);
          applyUserAiConfig(user);
          if (typeof window !== "undefined" && (window.location.hash || window.location.search)) {
            window.history.replaceState(null, "", window.location.pathname);
          }
        } else {
          setCurrentUser(null);
          lastProfileAiConfig.current = null;
          setOwnedAiConfig({ ownerId: null, config: saveAiConfig(DEFAULT_AI_CONFIG) });
        }
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  // Start fresh decision
  const handleNewChat = useCallback(() => {
    closeAllModals();
    setIsMobileSidebarOpen(false);
    resetActiveConversationState();
  }, [closeAllModals, resetActiveConversationState]);

  // 2. Enforce strict account isolation on every principal change & restore tab session ONLY if owned by current user
  useEffect(() => {
    const prevPrincipal = prevPrincipalRef.current;
    prevPrincipalRef.current = currentAccountPrincipal;

    const didAccountSwitch =
      prevPrincipal !== null && prevPrincipal !== currentAccountPrincipal;

    if (didAccountSwitch) {
      setActiveModal((modal) => modal === "api_config" ? "none" : modal);
      resetActiveConversationState();
      return;
    }

    async function restoreActiveTabSession() {
      try {
        const storedTabSessionId = sessionStorage.getItem(TAB_SESSION_STORAGE_KEY);
        if (storedTabSessionId) {
          const session = await getChatSession(storedTabSessionId, activeUserId, currentUser?.id);
          if (session && session.messages.length > 0) {
            sessionCreatedAtRef.current =
              session.createdAt || session.messages[0]?.timestamp || Date.now();
            setSessionId(session.id);
            setSessionTitle(session.title || "Campus Food Decision");
            setMessages(session.messages);
            setPreferenceState(session.preferenceState || INITIAL_PREFERENCE_STATE);
            const lastWithPrimary = [...session.messages]
              .reverse()
              .find((m) => m.sender === "assistant" && m.decision?.primaryItem);
            if (lastWithPrimary?.decision?.primaryItem) {
              setLastPrimary(lastWithPrimary.decision.primaryItem);
            }
            return;
          }
        }
        resetActiveConversationState();
      } catch (e) {
        console.warn("Could not restore tab session:", e);
      }
    }
    restoreActiveTabSession();
  }, [currentAccountPrincipal, activeUserId, currentUser?.id, resetActiveConversationState]);

  // Persist session to local DB & cloud
  const persistSession = async (
    targetSessionId: string,
    targetTitle: string,
    targetMessages: ChatMessage[],
    targetState: UserPreferenceState
  ) => {
    if (targetMessages.length === 0) return;
    const refTs = sessionCreatedAtRef.current;
    const validCreatedAt =
      refTs !== null && Number.isFinite(refTs) && refTs > 1_000_000_000_000
        ? refTs
        : targetMessages[0]?.timestamp || Date.now();
    sessionCreatedAtRef.current = validCreatedAt;
    const sessionObj: ChatSession = {
      id: targetSessionId,
      userId: activeUserId,
      title: targetTitle || "Campus Food Decision",
      createdAt: validCreatedAt,
      updatedAt: Date.now(),
      messages: targetMessages,
      preferenceState: targetState,
    };
    try {
      await saveChatSession(sessionObj);
      sessionStorage.setItem(TAB_SESSION_STORAGE_KEY, targetSessionId);
    } catch (e) {
      console.warn("Failed to persist session to local DB:", e);
    }
  };

  // Select an existing past chat from drawer (strict owner check)
  const handleSelectSession = (session: ChatSession) => {
    const owner = (session.userId || "guest").trim().toLowerCase();
    const expected = activeUserId.trim().toLowerCase();
    const expectedAlt = currentUser?.id?.trim().toLowerCase();
    if (owner !== expected && (!expectedAlt || owner !== expectedAlt)) {
      return;
    }

    closeAllModals();
    setIsMobileSidebarOpen(false);
    sessionCreatedAtRef.current =
      session.createdAt || session.messages?.[0]?.timestamp || Date.now();
    setSessionId(session.id);
    setSessionTitle(session.title || "Campus Food Decision");
    setMessages(session.messages || []);
    setPreferenceState(session.preferenceState || INITIAL_PREFERENCE_STATE);
    const lastWithPrimary = [...(session.messages || [])]
      .reverse()
      .find((m) => m.sender === "assistant" && m.decision?.primaryItem);
    setLastPrimary(lastWithPrimary?.decision?.primaryItem || undefined);
    try {
      sessionStorage.setItem(TAB_SESSION_STORAGE_KEY, session.id);
    } catch {}
  };

  const handleSignOut = async () => {
    resetActiveConversationState();
    setOwnedAiConfig({ ownerId: null, config: saveAiConfig(DEFAULT_AI_CONFIG) });
    await signOutUser();
    lastProfileAiConfig.current = null;
    setCurrentUser(null);
    setHasAvatarOverride(false);
    setIsGuest(false);
    setGuestMode(false);
    closeAllModals();
    setIsMobileSidebarOpen(false);
  };

  const handleConfigSaved = (config: AiConfig) => {
    setOwnedAiConfig({
      ownerId: aiConfigOwnerId,
      config: saveAiConfig(config, aiConfigOwnerId ?? undefined),
    });
  };

  const handleUserSubmit = async (userText: string) => {
    if (!userText.trim() || isLoading || isSubmittingRef.current) return;

    // Quick action trigger for AI settings
    if (userText.trim().toLowerCase() === "open ai settings") {
      openApiConfig();
      return;
    }

    // Quick action trigger for tutorial video
    if (
      userText.trim().toLowerCase() === "watch video guide" ||
      userText.trim().toLowerCase().includes("video guide")
    ) {
      window.open("https://youtu.be/ruecxk8So4Q", "_blank", "noopener,noreferrer");
      return;
    }

    // Check rate limiting
    if (requestCount >= MAX_SESSION_REQUESTS) {
      const limitMsg: ChatMessage = {
        id: `limit-${Date.now()}`,
        sender: "assistant",
        timestamp: Date.now(),
        decision: {
          type: "redirect",
          summaryText:
            "You've reached the active session limit for this conversation. Feel free to click 'New Decision' in the top bar to start fresh and continue exploring.",
          whyFitsList: [],
          alternatives: [],
          suggestedFollowUps: ["Start a new decision"],
          activePreferences: preferenceState,
        },
      };
      setMessages((prev) => [...prev, limitMsg]);
      return;
    }

    isSubmittingRef.current = true;
    setRequestCount((c) => c + 1);

    // Generate initial session title if first message
    let activeTitle = sessionTitle;
    if (!activeTitle) {
      activeTitle = userText.length > 34 ? `${userText.slice(0, 34)}...` : userText;
      setSessionTitle(activeTitle);
    }

    // Add user message
    const userMsg: ChatMessage = {
      id: createUniqueId("user"),
      sender: "user",
      timestamp: Date.now(),
      text: userText,
    };

    const submittingOwnerId = activeUserId;
    const submittingUid = !isGuest && currentUser?.id ? currentUser.id : null;
    const submittingEmail = !isGuest ? currentUser?.email || null : null;
    const submittingSessionId = sessionId;

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (submittingUid) {
      syncChatMessageToSupabase(submittingSessionId, userMsg, submittingEmail, activeTitle, submittingUid).catch(() => {});
    }
    await persistSession(submittingSessionId, activeTitle, nextHistory, preferenceState);

    setIsLoading(true);

    try {
      // Brief minimum pulse so the thinking indicator animates cleanly without delaying fast replies
      const thinkingDelay = new Promise((resolve) => setTimeout(resolve, 300));
      const decisionPromise = routeUserDecision(
        userText,
        messages,
        preferenceState,
        lastPrimary,
        { sessionId: submittingSessionId, userId: submittingOwnerId, skipSessionPersist: true }
      );

      const [_, result] = await Promise.all([thinkingDelay, decisionPromise]);

      // Discard stale response if user signed out or switched account mid-flight
      if (activeOwnerRef.current !== submittingOwnerId) {
        return;
      }

      setPreferenceState(result.nextState);
      if (result.response.primaryItem) {
        setLastPrimary(result.response.primaryItem);
        // Elevate session title with recommended food item name
        activeTitle = `${result.response.primaryItem.item.name} (${result.response.primaryItem.item.shop})`;
        setSessionTitle(activeTitle);
      }

      const assistantMsg: ChatMessage = {
        id: createUniqueId("asst"),
        sender: "assistant",
        timestamp: Date.now(),
        decision: result.response,
      };

      const finalHistory = [...nextHistory, assistantMsg];
      setMessages(finalHistory);
      if (submittingUid) {
        syncChatMessageToSupabase(submittingSessionId, assistantMsg, submittingEmail, activeTitle, submittingUid).catch(() => {});
      }
      await persistSession(submittingSessionId, activeTitle, finalHistory, result.nextState);
    } catch (err) {
      console.error("Decision engine error:", err);
    } finally {
      isSubmittingRef.current = false;
      setIsLoading(false);
    }
  };

  const handleSelectAvatar = useCallback(
    (id: string) => {
      setStoredAvatarId(id);
      setManualAvatarOverride(true);
      setHasAvatarOverride(true);
      setCurrentAvatarId(id);

      if (currentUser && !isGuest) {
        saveUserAvatarPreference(currentUser.id, id, true);
        if (currentUser.email) {
          saveUserAvatarPreference(currentUser.email, id, true);
        }
        syncAvatarPreferenceToProfile(id, true, currentUser.id).catch(() => {});
      } else {
        saveUserAvatarPreference("guest", id, true);
      }
    },
    [currentUser, isGuest]
  );

  const googleProfilePhotoUrl = !isGuest ? getGoogleProfilePhotoUrl(currentUser) : null;
  const activeAvatarImageUrl = !hasAvatarOverride ? googleProfilePhotoUrl : null;

  const handleToggleSidebar = useCallback(() => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setIsMobileSidebarOpen((prev) => !prev);
    } else {
      setIsSidebarCollapsed((prev) => {
        const next = !prev;
        try {
          localStorage.setItem("canteencue_sidebar_collapsed", String(next));
        } catch {}
        return next;
      });
    }
  }, []);


  // While determining session, show sleek branded loader matching initial HTML splash
  if (isAuthInitializing) {
    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          backgroundColor: "#0b0f0d",
          color: "#f8fafc",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 9999,
          fontFamily: "'Poppins', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "16px", textAlign: "center" }}>
          <img
            src="/logo.png"
            alt="CanteenCue Logo"
            width={60}
            height={60}
            style={{
              width: "60px",
              height: "60px",
              objectFit: "contain",
              animation: "canteencue-pulse 1.8s ease-in-out infinite",
              filter: "drop-shadow(0 4px 16px rgba(20, 184, 166, 0.25))",
            }}
          />
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div
              style={{
                width: "14px",
                height: "14px",
                border: "2px solid rgba(45, 212, 191, 0.25)",
                borderTopColor: "#2dd4bf",
                borderRadius: "50%",
                animation: "canteencue-spin 0.8s linear infinite",
              }}
            />
            <span style={{ fontSize: "13px", color: "#94a3b8", fontWeight: 500, letterSpacing: "0.04em" }}>
              Loading...
            </span>
          </div>
        </div>
      </div>
    );
  }

  // If user is neither signed in nor a guest, show the LoginPage gateway
  if (!currentUser && !isGuest) {
    return (
      <Suspense fallback={null}>
        <LoginPage
          onAuthSuccess={async () => {
            const { user } = await getInitialSession();
            resetActiveConversationState();
            if (user) setCurrentUser(user);
            setIsGuest(false);
            closeAllModals();
          }}
          onContinueAsGuest={() => {
            resetActiveConversationState();
            setGuestMode(true);
            setIsGuest(true);
            closeAllModals();
          }}
        />
      </Suspense>
    );
  }

  return (
    <div
      className={`app-container ${
        isSidebarCollapsed ? "sidebar-collapsed-layout" : "sidebar-expanded-layout"
      }`}
    >
      {/* Living Atmospheric Background */}
      <BackgroundAtmosphere />

      {/* Modern Collapsible Sidebar Navigation (Dual-mode desktop rail + mobile drawer) */}
      <SidebarNavigation
        isCollapsed={isSidebarCollapsed}
        onToggleCollapsed={() => {
          setIsSidebarCollapsed((prev) => {
            const next = !prev;
            try {
              localStorage.setItem("canteencue_sidebar_collapsed", String(next));
            } catch {}
            return next;
          });
        }}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        onNewDecision={handleNewChat}
        onOpenMenuModal={openMenuModal}
        onOpenApiConfigModal={openApiConfig}
        onOpenQuickOptions={openQuickOptions}
        onOpenSupportModal={openSupportModal}
        currentSessionId={sessionId}
        onSelectSession={handleSelectSession}
        userEmail={currentUser?.email || null}
        userFullName={
          currentUser?.user_metadata?.full_name ||
          currentUser?.user_metadata?.name ||
          currentUser?.user_metadata?.display_name ||
          null
        }
        userId={currentUser?.id || null}
        isGuest={isGuest}
        onOpenLogin={openLogin}
        onSignOut={handleSignOut}
        isAiApiActive={isAiApiActive}
        aiProvider={aiConfig.provider}
        currentAvatarId={currentAvatarId}
        avatarImageUrl={activeAvatarImageUrl}
        onOpenAvatarPicker={openAvatarPicker}
      />

      {/* Streamlined Minimal Header (Clean logo + name + sidebar toggle) */}
      <Header
        onToggleSidebar={handleToggleSidebar}
        onReset={handleNewChat}
        onOpenSupportModal={openSupportModal}
        isChatActive={isChatActive}
      />

      {/* Main Content: Hero Landing vs Conversational Workspace */}
      {!isChatActive ? (
        <Hero
          onSubmit={handleUserSubmit}
          isLoading={isLoading}
          onOpenQuickOptions={openQuickOptions}
        />
      ) : (
        <ChatWorkspace
          messages={messages}
          isLoading={isLoading}
          isAiMode={isAiApiActive}
          onSubmit={handleUserSubmit}
          onOpenQuickOptions={openQuickOptions}
          onOpenMenuModal={openMenuModal}
          onOpenApiConfigModal={openApiConfig}
        />
      )}

      <Suspense fallback={null}>
        {/* Mascot Avatar Picker Modal */}
        <AvatarModal
          isOpen={isAvatarModalOpen}
          onClose={closeAllModals}
          currentAvatarId={currentAvatarId}
          avatarImageUrl={activeAvatarImageUrl}
          onSelectAvatar={handleSelectAvatar}
        />

        {/* Support & Contact Modal */}
        {isSupportModalOpen && (
          <SupportModal
            isOpen={isSupportModalOpen}
            onClose={closeAllModals}
            defaultName={
              currentUser?.user_metadata?.full_name ||
              currentUser?.user_metadata?.name ||
              (currentUser?.email ? currentUser.email.split("@")[0] : "")
            }
            defaultEmail={currentUser?.email || ""}
            isAuthenticated={Boolean(currentUser) && !isGuest}
            onRequireLogin={() => {
              closeAllModals();
              openLogin();
            }}
          />
        )}

        {/* In-App Login Modal (When user clicks Sign In from Header/Drawer) */}
        {isLoginModalOpen && (
          <div
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1100,
              background: "#080c0a",
              overflowY: "auto",
            }}
          >
            <LoginPage
              onAuthSuccess={async () => {
                const { user } = await getInitialSession();
                if (user) setCurrentUser(user);
                setIsGuest(false);
                closeAllModals();
                handleNewChat();
              }}
              onContinueAsGuest={() => {
                setGuestMode(true);
                setIsGuest(true);
                closeAllModals();
              }}
              onClose={closeAllModals}
            />
          </div>
        )}

        {/* Modals */}
        <MenuModal
          isOpen={isMenuModalOpen}
          onClose={closeAllModals}
          onSelectItem={handleUserSubmit}
        />

        <QuickOptionsModal
          isOpen={isQuickOptionsOpen}
          onClose={closeAllModals}
          onApply={handleUserSubmit}
        />

        {isApiConfigOpen && (
          <ApiConfigModal
            key={currentAccountPrincipal}
            initialConfig={aiConfig}
            isOpen={isApiConfigOpen}
            onClose={closeAllModals}
            onConfigSaved={handleConfigSaved}
          />
        )}

        {isRecoveryModalOpen && (
          <ResetPasswordModal
            isOpen={isRecoveryModalOpen}
            onClose={() => setIsRecoveryModalOpen(false)}
          />
        )}
      </Suspense>
    </div>
  );
};

export default App;
