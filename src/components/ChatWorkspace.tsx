import React, { useRef, useEffect } from "react";
import { ChatMessage, AlternativeCandidate } from "../data/types";
import { RecommendationCard } from "./RecommendationCard";
import { SmartComboCard } from "./SmartComboCard";
import { FailureCaseCard } from "./FailureCaseCard";
import { TradeoffCard } from "./TradeoffCard";
import { MoreOptionsPanel } from "./MoreOptionsPanel";
import { PromptInput } from "./PromptInput";
import { AiThinkingPhase } from "./AiThinkingPhase";
import { User, AlertTriangle, Settings, ZapOff, Play } from "lucide-react";
import { YOUTUBE_TUTORIAL_URL, cleanUserFacingSummaryText } from "../services/aiService";

interface ChatWorkspaceProps {
  messages: ChatMessage[];
  isLoading: boolean;
  isAiMode?: boolean;
  onSubmit: (text: string) => void;
  onOpenQuickOptions: () => void;
  onOpenMenuModal?: () => void;
  onOpenApiConfigModal?: () => void;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  messages,
  isLoading,
  isAiMode = false,
  onSubmit,
  onOpenQuickOptions,
  onOpenMenuModal,
  onOpenApiConfigModal,
}) => {
  const latestTurnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (latestTurnRef.current) {
        latestTurnRef.current.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }
    }, 90);
    return () => clearTimeout(timer);
  }, [messages.length, isLoading]);

  return (
    <div className="chat-workspace" role="log" aria-live="polite">
      <div className="chat-stream">
        {messages.map((msg, index) => {
          // Keep current interaction turn in view: anchor to the user prompt if assistant replied, or the latest message
          const isLatestTurnAnchor =
            messages[messages.length - 1]?.sender === "assistant"
              ? index === Math.max(0, messages.length - 2)
              : index === messages.length - 1;

          if (msg.sender === "user") {
            return (
              <div
                key={msg.id}
                ref={isLatestTurnAnchor ? latestTurnRef : undefined}
                className="user-message-row"
              >
                <div className="msg-user-bubble">
                  {msg.text}
                </div>
                <div className="user-avatar-circle" title="You">
                  <User size={16} />
                </div>
              </div>
            );
          }

          const decision = msg.decision;

          return (
            <div
              key={msg.id}
              ref={isLatestTurnAnchor ? latestTurnRef : undefined}
              className="assistant-message-row"
            >
              {/* Glowing Gradient Circle Avatar matching Image 3 */}
              <div className="ai-avatar-circle" title="CanteenCue AI" />

              <div className="assistant-message-content">
                {/* Natural language conversational reasoning bubble */}
                {decision?.summaryText && (
                  <div className="msg-assistant-bubble" style={{ whiteSpace: "pre-line" }}>
                    {cleanUserFacingSummaryText(decision.summaryText)}
                  </div>
                )}

                {/* Render Primary Card + Matching Alternative Options */}
                {(() => {
                  const prevUserText = (index > 0 ? messages[index - 1]?.text : "") || "";
                  const isExplicitComboRequest = /\b(combo|combination|meal\s+with|pair(?:ing)?)\b/i.test(
                    prevUserText
                  );

                  if (decision?.apiErrorDetails?.requiresApiKey) {
                    return (
                      <div className="api-error-card">
                        <div className="api-error-header">
                          <AlertTriangle size={15} style={{ color: "#f59e0b", flexShrink: 0 }} />
                          <span>
                            Live AI Notice ({decision.apiErrorDetails.provider === "system" ? "System Settings" : "Google Gemini"})
                          </span>
                        </div>
                        <div className="api-error-body">
                          {decision.apiErrorDetails.message}
                        </div>
                        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "6px" }}>
                          {onOpenApiConfigModal && (
                            <button
                              type="button"
                              className="api-error-action-btn"
                              onClick={onOpenApiConfigModal}
                            >
                              <Settings size={13} />
                              <span>Configure AI Settings</span>
                            </button>
                          )}
                          <a
                            href={YOUTUBE_TUTORIAL_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="api-error-action-btn"
                            style={{
                              background: "rgba(239, 68, 68, 0.15)",
                              borderColor: "rgba(239, 68, 68, 0.35)",
                              color: "#fca5a5",
                              textDecoration: "none",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "6px",
                            }}
                          >
                            <Play size={12} fill="#fca5a5" />
                            <span>Watch Video Tutorial</span>
                          </a>
                        </div>
                      </div>
                    );
                  }

                  if (decision?.failureCase && decision.alternatives[0]) {
                    return (
                      <FailureCaseCard
                        failureCase={decision.failureCase}
                        alternative={decision.alternatives[0]}
                        onSelectAlternative={(alt: AlternativeCandidate) =>
                          onSubmit(`Tell me more about ${alt.item.name} from ${alt.item.shop}`)
                        }
                      />
                    );
                  }

                  if (decision?.type === "no_match_tradeoff") {
                    return (
                      <TradeoffCard
                        summaryText={decision.summaryText}
                        whyFitsList={decision.whyFitsList}
                        alternatives={decision.alternatives}
                        onSelectAlternative={(alt: AlternativeCandidate) =>
                          onSubmit(`Tell me more about ${alt.item.name} from ${alt.item.shop}`)
                        }
                        onFollowUp={onSubmit}
                      />
                    );
                  }

                  if (decision?.combination && (isExplicitComboRequest || !decision?.primaryItem)) {
                    return <SmartComboCard combination={decision.combination} />;
                  }

                  if (decision?.primaryItem) {
                    return (
                      <>
                        <RecommendationCard
                          candidate={decision.primaryItem}
                          whyFitsList={decision.whyFitsList}
                        />
                        {decision.alternatives && decision.alternatives.length > 0 && (
                          <MoreOptionsPanel
                            alternatives={decision.alternatives}
                            budget={decision.activePreferences?.budget}
                            totalMatchingCount={decision.totalMatchingOptionsCount}
                            requestedOptionCount={decision.requestedOptionCount}
                            defaultExpanded={Boolean(decision.showMultipleOptions)}
                            onSelectAlternative={(alt: AlternativeCandidate) =>
                              onSubmit(`Tell me more about ${alt.item.name} from ${alt.item.shop}`)
                            }
                            onRequestMore={() => onSubmit("Show me more options")}
                          />
                        )}
                      </>
                    );
                  }

                  return null;
                })()}

                {/* Subtle offline badge only when non-blocking fallback occurred in custom key mode */}
                {decision?.apiErrorDetails && !decision.apiErrorDetails.requiresApiKey && (
                  <div className="api-fallback-badge">
                    <ZapOff size={12} />
                    <span>Offline Menu Engine Active</span>
                    {onOpenApiConfigModal && (
                      <button
                        type="button"
                        className="api-fallback-link"
                        onClick={onOpenApiConfigModal}
                      >
                        {decision.apiErrorDetails.provider === "gemini" ? "(Check API Key)" : "(AI Settings)"}
                      </button>
                    )}
                  </div>
                )}

                {/* Contextual Follow-up Chips */}
                {decision?.suggestedFollowUps && decision.suggestedFollowUps.length > 0 && (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "8px",
                      marginTop: "4px",
                    }}
                  >
                    {decision.suggestedFollowUps.map((chipText, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="chip"
                        onClick={() => onSubmit(chipText)}
                      >
                        {chipText}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {/* Dynamic Multi-Statement AI Thinking Phase */}
        {isLoading && <AiThinkingPhase isAiMode={isAiMode} />}

        {/* Bottom clearance above floating composer */}
        <div
          style={{
            height: "16px",
            width: "100%",
            pointerEvents: "none",
          }}
        />
      </div>

      {/* Floating Bottom Question Box */}
      <div className="composer-fixed">
        <div className="composer-inner">
          <PromptInput
            onSubmit={onSubmit}
            isLoading={isLoading}
            placeholder="Ask a follow-up, change budget, or choose an alternative..."
            onOpenQuickOptions={onOpenQuickOptions}
            onOpenMenuModal={onOpenMenuModal}
          />
        </div>
      </div>
    </div>
  );
};
