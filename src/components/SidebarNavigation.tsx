import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  UtensilsCrossed,
  BookOpen,
  Bot,
  Flame,
  Search,
  X,
  Trash2,
  LogOut,
  LogIn,
  Menu,
  MessageSquare,
  Clock,
  Sparkles,
  LifeBuoy,
  RefreshCw,
} from "lucide-react";
import {
  ChatSession,
  getAllChatSessions,
  deleteChatSession,
  retryPendingCloudDeletes,
} from "../services/chatDatabase";
import { AvatarGraphic } from "./AvatarGraphic";
import { CUTE_AVATARS } from "../data/avatars";

interface SidebarNavigationProps {
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
  // Navigation Callbacks
  onNewDecision: () => void;
  onOpenMenuModal: () => void;
  onOpenApiConfigModal: () => void;
  onOpenQuickOptions: () => void;
  onOpenSupportModal: () => void;
  // Chat History Callbacks
  currentSessionId: string;
  onSelectSession: (session: ChatSession) => void;
  // Auth state
  userEmail: string | null;
  userFullName?: string | null;
  userId?: string | null;
  isGuest: boolean;
  onOpenLogin: () => void;
  onSignOut: () => void;
  // AI State
  isAiApiActive?: boolean;
  aiProvider?: "system" | "gemini" | "builtin";
  // Cute Avatar Mascot
  currentAvatarId: string;
  avatarImageUrl?: string | null;
  onOpenAvatarPicker: () => void;
}

function formatRelativeTime(timestamp: number): string {
  if (!timestamp) return "Recent";
  const now = Date.now();
  const diffMin = Math.floor((now - timestamp) / 60000);
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMin < 2) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;

  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function extractDisplayName(
  email: string | null,
  isGuest: boolean,
  userFullName?: string | null
): string {
  if (isGuest) return "Guest Student";
  if (userFullName && userFullName.trim()) {
    return userFullName.trim();
  }
  if (!email) return "Guest Student";
  const prefix = email.split("@")[0];
  const parts = prefix.split(/[._-]+/);
  return parts
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join(" ");
}

export const SidebarNavigation: React.FC<SidebarNavigationProps> = ({
  isCollapsed,
  onToggleCollapsed,
  isMobileOpen,
  onCloseMobile,
  onNewDecision,
  onOpenMenuModal,
  onOpenApiConfigModal,
  onOpenQuickOptions,
  onOpenSupportModal,
  currentSessionId,
  onSelectSession,
  userEmail,
  userFullName = null,
  userId,
  isGuest,
  onOpenLogin,
  onSignOut,
  isAiApiActive = false,
  aiProvider = "system",
  currentAvatarId,
  avatarImageUrl = null,
  onOpenAvatarPicker,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [hoveredTooltip, setHoveredTooltip] = useState<string | null>(null);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isRetryingDelete, setIsRetryingDelete] = useState<boolean>(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const profileFooterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isProfileMenuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        profileFooterRef.current &&
        !profileFooterRef.current.contains(event.target as Node)
      ) {
        setIsProfileMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsProfileMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isProfileMenuOpen]);

  const activeUserId = isGuest ? "guest" : (userEmail?.trim().toLowerCase() || userId || "guest");
  const activeAltUserId = isGuest ? undefined : (userId || undefined);

  const [sessionState, setSessionState] = useState<{ ownerKey: string; list: ChatSession[] }>({
    ownerKey: activeUserId,
    list: [],
  });
  const sessions = useMemo(
    () => (sessionState.ownerKey === activeUserId ? sessionState.list : []),
    [sessionState, activeUserId]
  );

  // Reload sessions cleanly when active account or current session changes
  useEffect(() => {
    let isCancelled = false;
    const fetchingOwner = activeUserId;
    getAllChatSessions(fetchingOwner, activeAltUserId)
      .then((all) => {
        if (!isCancelled) {
          setSessionState({ ownerKey: fetchingOwner, list: all });
        }
      })
      .catch((err) => {
        console.warn("Failed to load sidebar chat sessions:", err);
      });
    return () => {
      isCancelled = true;
    };
  }, [activeUserId, activeAltUserId, currentSessionId]);

  // Periodic poll to pick up newly saved decisions
  useEffect(() => {
    let isCancelled = false;
    const fetchingOwner = activeUserId;
    const interval = setInterval(() => {
      getAllChatSessions(fetchingOwner, activeAltUserId)
        .then((all) => {
          if (!isCancelled) {
            setSessionState({ ownerKey: fetchingOwner, list: all });
          }
        })
        .catch(() => {});
    }, 6000);
    return () => {
      isCancelled = true;
      clearInterval(interval);
    };
  }, [activeUserId, activeAltUserId]);

  // Filter sessions based on search input
  const filteredSessions = useMemo(() => {
    if (!searchQuery.trim()) return sessions;
    const q = searchQuery.toLowerCase();
    return sessions.filter((s) => {
      const matchTitle = s.title.toLowerCase().includes(q);
      const matchMsg = s.messages.some((m) =>
        (m.text || "").toLowerCase().includes(q)
      );
      return matchTitle || matchMsg;
    });
  }, [sessions, searchQuery]);

  // Handle session deletion with cloud failure reporting and retry
  const handleDeleteSession = async (
    e: React.MouseEvent,
    sessionId: string
  ) => {
    e.stopPropagation();
    setDeleteError(null);
    try {
      const result = await deleteChatSession(sessionId);
      setSessionState((prev) => ({
        ownerKey: prev.ownerKey,
        list: prev.list.filter((s) => s.id !== sessionId),
      }));
      if (sessionId === currentSessionId) {
        onNewDecision();
      }
      if (!result.ok) {
        setDeleteError(result.error || "Cloud deletion failed. Decision may reappear until retried.");
      }
    } catch (err: any) {
      setDeleteError(err?.message || "Failed to delete session from cloud.");
    }
  };

  const handleRetryCloudDelete = async () => {
    setIsRetryingDelete(true);
    try {
      const retryRes = await retryPendingCloudDeletes();
      if (retryRes.remaining === 0) {
        setDeleteError(null);
      } else {
        setDeleteError(retryRes.lastError || "Cloud deletion still failing. Please check connection and retry.");
      }
    } finally {
      setIsRetryingDelete(false);
    }
  };

  const displayName = extractDisplayName(userEmail, isGuest, userFullName);
  const currentAvatarMeta = CUTE_AVATARS.find((a) => a.id === currentAvatarId) || CUTE_AVATARS[0];

  return (
    <>
      {/* Mobile Backdrop Overlay */}
      {isMobileOpen && (
        <div
          className="sidebar-mobile-backdrop"
          onClick={onCloseMobile}
          aria-label="Close navigation sidebar"
        />
      )}

      <aside
        className={`sidebar-rail ${isCollapsed ? "sidebar-collapsed" : "sidebar-expanded"} ${
          isMobileOpen ? "sidebar-mobile-visible" : ""
        }`}
        aria-label="Main Navigation Sidebar"
      >
        {/* Top Header: Logo, Brand & Clean Hamburger Toggle (Matches reference design) */}
        <div className="sidebar-header">
          {!isCollapsed ? (
            <div className="sidebar-brand-group">
              <a
                href="#"
                className="sidebar-brand"
                onClick={(e) => {
                  e.preventDefault();
                  onNewDecision();
                  onCloseMobile();
                }}
              >
                <img
                  src="/logo.png"
                  alt="CanteenCue Monogram"
                  className="sidebar-logo-img"
                  width={32}
                  height={32}
                />
                <span className="sidebar-brand-text">
                  Canteen<span className="brand-accent">Cue</span>
                </span>
              </a>
              <button
                type="button"
                className="sidebar-icon-btn sidebar-collapse-trigger"
                onClick={onToggleCollapsed}
                title="Collapse sidebar rail"
                aria-label="Collapse sidebar rail"
              >
                <Menu size={18} />
              </button>
            </div>
          ) : (
            <div className="sidebar-brand-collapsed">
              <button
                type="button"
                className="sidebar-brand-collapsed-btn"
                onClick={onToggleCollapsed}
                title="Expand sidebar rail"
                aria-label="Expand sidebar rail"
                onMouseEnter={() => setHoveredTooltip("expand")}
                onMouseLeave={() => setHoveredTooltip(null)}
              >
                <img
                  src="/logo.png"
                  alt="CanteenCue Logo"
                  className="sidebar-logo-img"
                  width={30}
                  height={30}
                />
                {hoveredTooltip === "expand" && (
                  <div className="sidebar-rail-tooltip">Expand sidebar</div>
                )}
              </button>
              <button
                type="button"
                className="sidebar-icon-btn sidebar-expand-trigger"
                onClick={onToggleCollapsed}
                title="Expand sidebar rail"
                aria-label="Expand sidebar rail"
              >
                <Menu size={17} />
              </button>
            </div>
          )}
        </div>

        {/* Search Bar (or Collapsed Search Trigger) */}
        {!isCollapsed ? (
          <div className="sidebar-search-box">
            <Search size={14} className="sidebar-search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              placeholder="Search decisions..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="sidebar-search-input"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="sidebar-search-clear"
                title="Clear search"
              >
                <X size={12} />
              </button>
            )}
          </div>
        ) : (
          <div className="sidebar-collapsed-action">
            <button
              type="button"
              className="sidebar-nav-item-collapsed"
              onClick={() => {
                onToggleCollapsed();
                setTimeout(() => searchInputRef.current?.focus(), 150);
              }}
              onMouseEnter={() => setHoveredTooltip("search")}
              onMouseLeave={() => setHoveredTooltip(null)}
              aria-label="Search past decisions"
            >
              <Search size={18} />
              {hoveredTooltip === "search" && (
                <div className="sidebar-rail-tooltip">Search Decisions</div>
              )}
            </button>
          </div>
        )}

        {/* Primary CTA: New Decision (Pure Matte Black / Dark Glass - No green) */}
        <div className="sidebar-section-cta">
          {!isCollapsed ? (
            <button
              type="button"
              className="sidebar-btn-new-decision"
              onClick={() => {
                onNewDecision();
                onCloseMobile();
              }}
            >
              <UtensilsCrossed size={16} />
              <span>New Decision</span>
            </button>
          ) : (
            <button
              type="button"
              className="sidebar-nav-item-collapsed sidebar-cta-collapsed"
              onClick={() => {
                onNewDecision();
                onCloseMobile();
              }}
              onMouseEnter={() => setHoveredTooltip("new-chat")}
              onMouseLeave={() => setHoveredTooltip(null)}
              aria-label="Start new food decision"
            >
              <UtensilsCrossed size={18} />
              {hoveredTooltip === "new-chat" && (
                <div className="sidebar-rail-tooltip">New Decision</div>
              )}
            </button>
          )}
        </div>

        {/* Main Navigation Utility Links (Monochrome Dark Glass - No green) */}
        <div className="sidebar-nav-list">
          {/* Canteen Menu Catalog */}
          {!isCollapsed ? (
            <button
              type="button"
              className="sidebar-nav-item"
              onClick={() => {
                onOpenMenuModal();
                onCloseMobile();
              }}
            >
              <BookOpen size={16} className="sidebar-nav-icon" />
              <span className="sidebar-nav-label">Canteen Menu</span>
              <span className="sidebar-badge">9 Outlets</span>
            </button>
          ) : (
            <button
              type="button"
              className="sidebar-nav-item-collapsed"
              onClick={() => {
                onOpenMenuModal();
                onCloseMobile();
              }}
              onMouseEnter={() => setHoveredTooltip("menu")}
              onMouseLeave={() => setHoveredTooltip(null)}
              aria-label="View Canteen Menu Catalog"
            >
              <BookOpen size={18} />
              {hoveredTooltip === "menu" && (
                <div className="sidebar-rail-tooltip">Canteen Menu (9 Outlets)</div>
              )}
            </button>
          )}

          {/* Craving Filters Helper (Replaces generic sliders with culinary Flame) */}
          {!isCollapsed ? (
            <button
              type="button"
              className="sidebar-nav-item"
              onClick={() => {
                onOpenQuickOptions();
                onCloseMobile();
              }}
            >
              <Flame size={16} className="sidebar-nav-icon" />
              <span className="sidebar-nav-label">Craving Helper</span>
            </button>
          ) : (
            <button
              type="button"
              className="sidebar-nav-item-collapsed"
              onClick={() => {
                onOpenQuickOptions();
                onCloseMobile();
              }}
              onMouseEnter={() => setHoveredTooltip("quick-options")}
              onMouseLeave={() => setHoveredTooltip(null)}
              aria-label="Craving & Dietary Filters"
            >
              <Flame size={18} />
              {hoveredTooltip === "quick-options" && (
                <div className="sidebar-rail-tooltip">Craving Helper</div>
              )}
            </button>
          )}

          {/* Collapsed Past Decisions Quick Icon */}
          {isCollapsed && (
            <button
              type="button"
              className="sidebar-nav-item-collapsed"
              onClick={onToggleCollapsed}
              onMouseEnter={() => setHoveredTooltip("history")}
              onMouseLeave={() => setHoveredTooltip(null)}
              aria-label="Past food decisions"
            >
              <Clock size={18} />
              {sessions.length > 0 && (
                <span className="sidebar-badge-count">{sessions.length}</span>
              )}
              {hoveredTooltip === "history" && (
                <div className="sidebar-rail-tooltip">
                  Past Decisions (7 days) ({sessions.length})
                </div>
              )}
            </button>
          )}
        </div>

        {/* Expanded Decisions History Section */}
        {!isCollapsed && (
          <div className="sidebar-history-section">
            <div className="sidebar-section-header">
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span className="sidebar-section-title">PAST DECISIONS</span>
                <span
                  className="sidebar-retention-pill"
                  title="Decision history is preserved for 7 days to keep storage fast and light"
                >
                  (7 days)
                </span>
              </div>
              <span className="sidebar-section-count">
                {filteredSessions.length}
              </span>
            </div>

            {deleteError && (
              <div className="sidebar-delete-error" role="alert">
                <span className="sidebar-delete-error-text" title={deleteError}>
                  Cloud delete failed
                </span>
                <button
                  type="button"
                  className="sidebar-delete-retry-btn"
                  onClick={handleRetryCloudDelete}
                  disabled={isRetryingDelete}
                >
                  <RefreshCw size={11} />
                  <span>{isRetryingDelete ? "Retrying" : "Retry"}</span>
                </button>
              </div>
            )}

            <div className="sidebar-history-list">
              {filteredSessions.length === 0 ? (
                <div className="sidebar-history-empty">
                  {searchQuery
                    ? "No matching decisions found"
                    : "No decisions yet. Ask CanteenCue what to eat!"}
                </div>
              ) : (
                filteredSessions.map((session) => {
                  const isActive = session.id === currentSessionId;
                  return (
                    <div
                      key={session.id}
                      className={`sidebar-session-item ${
                        isActive ? "session-active" : ""
                      }`}
                      onClick={() => {
                        onSelectSession(session);
                        onCloseMobile();
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          onSelectSession(session);
                          onCloseMobile();
                        }
                      }}
                    >
                      <MessageSquare size={14} className="session-item-icon" />
                      <div className="session-item-content">
                        <div className="session-item-title" title={session.title}>
                          {session.title || "Food Decision"}
                        </div>
                        <div className="session-item-meta">
                          {formatRelativeTime(session.updatedAt || session.createdAt)}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="session-item-delete"
                        onClick={(e) => handleDeleteSession(e, session.id)}
                        title="Delete decision"
                        aria-label="Delete decision"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Bottom Student Profile Card with Account Popover Menu */}
        <div className="sidebar-footer" ref={profileFooterRef}>
          {isProfileMenuOpen && (
            <div
              className={`sidebar-profile-menu${isCollapsed ? " sidebar-profile-menu-collapsed" : ""}`}
              role="menu"
              aria-label="Profile options"
            >
              <button
                type="button"
                role="menuitem"
                className="sidebar-profile-menu-item"
                onClick={() => {
                  setIsProfileMenuOpen(false);
                  onOpenAvatarPicker();
                  onCloseMobile();
                }}
              >
                <Sparkles size={15} className="sidebar-profile-menu-icon" />
                <span className="sidebar-profile-menu-label">Change Avatar</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="sidebar-profile-menu-item"
                onClick={() => {
                  setIsProfileMenuOpen(false);
                  onOpenApiConfigModal();
                  onCloseMobile();
                }}
              >
                <Bot size={15} className="sidebar-profile-menu-icon" />
                <span className="sidebar-profile-menu-label">Use Your Own API</span>
                <span className="sidebar-badge">
                  {!isAiApiActive || aiProvider === "builtin"
                    ? "Built-in"
                    : aiProvider === "gemini"
                    ? "Gemini"
                    : "System"}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="sidebar-profile-menu-item"
                onClick={() => {
                  setIsProfileMenuOpen(false);
                  onOpenSupportModal();
                  onCloseMobile();
                }}
              >
                <LifeBuoy size={15} className="sidebar-profile-menu-icon" />
                <span className="sidebar-profile-menu-label">Support</span>
              </button>
            </div>
          )}

          {!isCollapsed ? (
            <div className={`sidebar-user-card${isProfileMenuOpen ? " is-menu-open" : ""}`}>
              <button
                type="button"
                className="sidebar-user-trigger"
                onClick={() => setIsProfileMenuOpen((prev) => !prev)}
                aria-expanded={isProfileMenuOpen}
                aria-haspopup="menu"
                title="Open profile options"
              >
                <div className="sidebar-user-avatar-wrap">
                  <AvatarGraphic avatarId={currentAvatarId} imageUrl={avatarImageUrl} size={36} />
                  <span
                    className="sidebar-online-indicator"
                    title="Session Connected"
                  />
                </div>

                <div className="sidebar-user-info">
                  <div className="sidebar-user-name" title={displayName}>
                    {displayName}
                  </div>
                  <div
                    className="sidebar-user-email"
                    title={userEmail || "Guest Student"}
                  >
                    {!avatarImageUrl && (
                      <span className="sidebar-mascot-pill">{currentAvatarMeta.name}</span>
                    )}
                    <span className="sidebar-email-text">{userEmail || "Guest Mode"}</span>
                  </div>
                </div>
              </button>

              <div className="sidebar-user-actions">
                <button
                  type="button"
                  className="sidebar-user-btn"
                  onClick={() => setIsProfileMenuOpen((prev) => !prev)}
                  title="Profile options"
                  aria-label="Profile options"
                  aria-expanded={isProfileMenuOpen}
                  aria-haspopup="menu"
                >
                  <Sparkles size={14} />
                </button>
                {userEmail && !isGuest ? (
                  <button
                    type="button"
                    className="sidebar-user-btn"
                    onClick={() => {
                      setIsProfileMenuOpen(false);
                      onSignOut();
                    }}
                    title="Sign Out"
                    aria-label="Sign Out"
                  >
                    <LogOut size={14} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="sidebar-user-btn sidebar-signin-btn"
                    onClick={() => {
                      setIsProfileMenuOpen(false);
                      onOpenLogin();
                      onCloseMobile();
                    }}
                    title="Sign In with College Email"
                    aria-label="Sign In"
                  >
                    <LogIn size={14} />
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="sidebar-footer-collapsed">
              <button
                type="button"
                className="sidebar-avatar-btn-collapsed"
                onClick={() => setIsProfileMenuOpen((prev) => !prev)}
                onMouseEnter={() => setHoveredTooltip("profile")}
                onMouseLeave={() => setHoveredTooltip(null)}
                aria-expanded={isProfileMenuOpen}
                aria-haspopup="menu"
                aria-label="Open profile options"
              >
                <AvatarGraphic avatarId={currentAvatarId} imageUrl={avatarImageUrl} size={36} />
                <span className="sidebar-online-indicator" />
                {hoveredTooltip === "profile" && !isProfileMenuOpen && (
                  <div className="sidebar-rail-tooltip sidebar-profile-tooltip">
                    <div className="tooltip-name">{avatarImageUrl ? displayName : currentAvatarMeta.name}</div>
                    <div className="tooltip-email">
                      {displayName} • {userEmail || "Guest Student"}
                    </div>
                    <div className="tooltip-action">
                      Click for profile, API & support ✨
                    </div>
                  </div>
                )}
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
};
