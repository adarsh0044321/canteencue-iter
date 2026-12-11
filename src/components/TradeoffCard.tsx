import React from "react";
import { AlternativeCandidate } from "../data/types";
import { formatShopWithFloor } from "../data/menuService";
import { AlertCircle, ArrowRight } from "lucide-react";

interface TradeoffCardProps {
  summaryText: string;
  whyFitsList: string[];
  alternatives: AlternativeCandidate[];
  onSelectAlternative?: (alt: AlternativeCandidate) => void;
  onFollowUp: (query: string) => void;
}

export const TradeoffCard: React.FC<TradeoffCardProps> = ({
  summaryText,
  whyFitsList,
  alternatives,
  onSelectAlternative,
  onFollowUp,
}) => {
  return (
    <div
      className="rec-card"
      style={{
        borderLeft: "4px solid #eab308",
        background: "rgba(22, 28, 25, 0.72)",
      }}
    >
      <div
        className="rec-badge-tag"
        style={{ background: "linear-gradient(135deg, #eab308, #ca8a04)", color: "#ffffff" }}
      >
        <AlertCircle size={12} />
        <span>Trade-off Analysis</span>
      </div>

      <h3 className="rec-title" style={{ fontSize: "18px", marginBottom: "8px", color: "#ffffff" }}>
        No Exact Match Satisfies All Constraints
      </h3>

      <p style={{ margin: "0 0 12px", fontSize: "14.5px", color: "#cbd5e1", lineHeight: 1.5 }}>
        {summaryText}
      </p>

      {whyFitsList.length > 0 && (
        <ul className="rec-why-list" style={{ marginBottom: "14px" }}>
          {whyFitsList.map((item, idx) => (
            <li key={idx} className="rec-why-item" style={{ fontSize: "13px", color: "#e2e8f0" }}>
              <span style={{ color: "#facc15", fontWeight: 700 }}>•</span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      )}

      {alternatives.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "6px" }}>
          {alternatives.slice(0, 3).map((alt, idx) => (
            <div
              key={`${alt.item.id}-${idx}`}
              style={{
                padding: "10px 12px",
                borderRadius: "10px",
                background: "rgba(255, 255, 255, 0.04)",
                border: "1px solid rgba(255, 255, 255, 0.1)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "10px",
                flexWrap: "wrap",
              }}
            >
              <div style={{ fontSize: "13px", color: "#e2e8f0" }}>
                <span style={{ color: "#94a3b8", fontWeight: 600 }}>
                  {idx === 0 ? "Closest option: " : "Another option: "}
                </span>
                <strong>{alt.item.name}</strong> ({formatShopWithFloor(alt.item.shop, alt.item.floor)}) — ₹{alt.selectedPrice}
              </div>
              {onSelectAlternative && (
                <button
                  type="button"
                  className="chip"
                  onClick={() => onSelectAlternative(alt)}
                >
                  <span>Try {alt.item.name}</span>
                  <ArrowRight size={12} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <div style={{ marginTop: "14px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
        <button
          type="button"
          className="chip"
          onClick={() => onFollowUp("Increase my budget")}
        >
          Increase budget
        </button>
        <button
          type="button"
          className="chip"
          onClick={() => onFollowUp("Show vegetarian options instead")}
        >
          Keep budget & switch to vegetarian
        </button>
        <button
          type="button"
          className="chip"
          onClick={() => onFollowUp("Start a new decision")}
        >
          Start new decision
        </button>
      </div>
    </div>
  );
};
