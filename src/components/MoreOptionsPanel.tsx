import React, { useState } from "react";
import { AlternativeCandidate } from "../data/types";
import { AlternativeCard } from "./AlternativeCard";
import { ChevronDown, ChevronUp, Layers, Sparkles } from "lucide-react";

interface MoreOptionsPanelProps {
  alternatives: AlternativeCandidate[];
  budget?: number | null;
  totalMatchingCount?: number;
  requestedOptionCount?: number;
  defaultExpanded?: boolean;
  onSelectAlternative: (alt: AlternativeCandidate) => void;
  onRequestMore?: () => void;
}

const INITIAL_VISIBLE_COUNT = 3;

export const MoreOptionsPanel: React.FC<MoreOptionsPanelProps> = ({
  alternatives,
  budget,
  totalMatchingCount,
  requestedOptionCount,
  defaultExpanded = false,
  onSelectAlternative,
  onRequestMore,
}) => {
  const [isExpanded, setIsExpanded] = useState<boolean>(defaultExpanded);
  const [isPanelCollapsed, setIsPanelCollapsed] = useState<boolean>(false);

  if (!alternatives || alternatives.length === 0) {
    return null;
  }

  const hasExactCount = typeof requestedOptionCount === "number" && requestedOptionCount >= 2;
  const showAll = defaultExpanded || hasExactCount || isExpanded;
  const visibleAlternatives = showAll
    ? alternatives
    : alternatives.slice(0, INITIAL_VISIBLE_COUNT);
  const hiddenCount = Math.max(0, alternatives.length - visibleAlternatives.length);
  const hasMoreInCatalog =
    !hasExactCount &&
    typeof totalMatchingCount === "number" &&
    totalMatchingCount > 1 + visibleAlternatives.length;

  return (
    <section
      className="options-section"
      aria-label="More matching food options"
    >
      <div className="options-header">
        <div className="options-title-group">
          <Layers size={14} className="options-title-icon" />
          <span>
            {budget ? `More Options Under ₹${budget}` : "More Matching Options"}
          </span>
        </div>
        <div className="options-header-meta">
          <span className="options-count-badge">
            {!hasExactCount && totalMatchingCount && totalMatchingCount > 1
              ? `${1 + visibleAlternatives.length} of ${totalMatchingCount} matches`
              : `+${alternatives.length} ${alternatives.length === 1 ? "option" : "options"}`}
          </span>
          <button
            type="button"
            className="options-collapse-btn"
            onClick={() => setIsPanelCollapsed((prev) => !prev)}
            aria-expanded={!isPanelCollapsed}
            title={isPanelCollapsed ? "Show matching options" : "Hide extra options"}
          >
            {isPanelCollapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            <span>{isPanelCollapsed ? "Show" : "Hide"}</span>
          </button>
        </div>
      </div>

      {!isPanelCollapsed && (
        <>
          <div className="options-grid">
            {visibleAlternatives.map((alt) => (
              <AlternativeCard
                key={`${alt.item.id}-${alt.selectedPortion || "std"}`}
                alternative={alt}
                onSelectAlternative={onSelectAlternative}
              />
            ))}
          </div>

          {(hiddenCount > 0 || (isExpanded && !defaultExpanded && !hasExactCount && alternatives.length > INITIAL_VISIBLE_COUNT) || (onRequestMore && hasMoreInCatalog)) && (
            <div className="options-footer-actions">
              {hiddenCount > 0 && (
                <button
                  type="button"
                  className="chip options-toggle-btn"
                  onClick={() => setIsExpanded(true)}
                >
                  <ChevronDown size={14} />
                  <span>Show {hiddenCount} more {hiddenCount === 1 ? "option" : "options"}</span>
                </button>
              )}

              {isExpanded && !defaultExpanded && !hasExactCount && alternatives.length > INITIAL_VISIBLE_COUNT && (
                <button
                  type="button"
                  className="chip options-toggle-btn"
                  onClick={() => setIsExpanded(false)}
                >
                  <ChevronUp size={14} />
                  <span>Show fewer</span>
                </button>
              )}

              {onRequestMore && hasMoreInCatalog && (showAll || alternatives.length <= INITIAL_VISIBLE_COUNT) && (
                <button
                  type="button"
                  className="chip options-toggle-btn"
                  onClick={onRequestMore}
                >
                  <Sparkles size={13} />
                  <span>Explore other matches</span>
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
};
