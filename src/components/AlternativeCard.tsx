import React from "react";
import { AlternativeCandidate } from "../data/types";
import { formatShopWithFloor } from "../data/menuService";
import { ArrowUpRight, Clock } from "lucide-react";

interface AlternativeCardProps {
  alternative: AlternativeCandidate;
  onSelectAlternative?: (alt: AlternativeCandidate) => void;
}

export const AlternativeCard: React.FC<AlternativeCardProps> = ({
  alternative,
  onSelectAlternative,
}) => {
  const { item, selectedPortion, selectedPrice, reason, type } = alternative;

  const portionLabel =
    selectedPortion && selectedPortion !== "standard"
      ? ` (${selectedPortion === "half" ? "Half" : "Full"})`
      : "";

  const badgeText =
    type === "cheaper"
      ? "Budget Alternative"
      : type === "other_shop"
      ? "Other Canteen Shop"
      : type === "unavailable_substitute"
      ? "Available Substitute"
      : "Matching Option";

  const dietaryLabel =
    item.dietary === "vegetarian"
      ? "Veg"
      : item.dietary === "contains_egg"
      ? "Egg"
      : "Non-Veg";

  return (
    <div className="alt-card">
      <div className="alt-card-top">
        <span className="alt-badge">{badgeText}</span>
        <span className="alt-price">₹{selectedPrice}</span>
      </div>

      <h4 className="alt-title">
        {item.name}
        {portionLabel}
      </h4>

      <p className="alt-shop">
        {formatShopWithFloor(item.shop, item.floor)}
      </p>

      <div className="alt-meta-row">
        <span className="alt-meta-pill">{dietaryLabel}</span>
        {item.estimatedPreparationTime && (
          <span className="alt-meta-pill">
            <Clock size={10} />
            <span>~{item.estimatedPreparationTime}m</span>
          </span>
        )}
      </div>

      <p className="alt-reason">{reason}</p>

      {onSelectAlternative && (
        <div className="alt-card-actions">
          <button
            type="button"
            className="chip alt-select-btn"
            onClick={() => onSelectAlternative(alternative)}
          >
            <span>Ask about this</span>
            <ArrowUpRight size={12} />
          </button>
        </div>
      )}
    </div>
  );
};
