import { describe, it, expect } from "vitest";
import { processUserDecision } from "../engine";
import { isFoodRelatedQuery, isStandardTestStatement } from "../services/hybridRouter";

describe("Multiple Options & Budget Exploration", () => {
  it("returns multiple diverse in-budget alternatives for standard budget queries like 'I want something under 50'", () => {
    const { response } = processUserDecision("I want something under 50");

    expect(response.type).toBe("recommendation");
    expect(response.primaryItem).toBeDefined();
    expect(response.primaryItem!.selectedPrice).toBeLessThanOrEqual(50);

    // Must provide multiple alternatives (not just 1 or 2) across outlets
    expect(response.alternatives.length).toBeGreaterThanOrEqual(4);
    expect(response.totalMatchingOptionsCount).toBeGreaterThan(response.alternatives.length + 1);

    const seenIds = new Set<string>([response.primaryItem!.item.id]);
    const shops = new Set<string>([response.primaryItem!.item.shop]);
    for (const alt of response.alternatives) {
      expect(alt.selectedPrice).toBeLessThanOrEqual(50);
      expect(seenIds.has(alt.item.id)).toBe(false);
      seenIds.add(alt.item.id);
      shops.add(alt.item.shop);
    }
    expect(shops.size).toBeGreaterThanOrEqual(2);
  });

  it("handles explicit multi-option queries like 'show me more options under 50' with expanded options", () => {
    const { response, nextState } = processUserDecision("show me more options under 50");

    expect(response.type).toBe("recommendation");
    expect(response.showMultipleOptions).toBe(true);
    expect(response.primaryItem).toBeDefined();
    expect(response.primaryItem!.selectedPrice).toBeLessThanOrEqual(50);
    expect(response.alternatives.length).toBeGreaterThanOrEqual(6);
    expect(nextState.budget).toBe(50);

    for (const alt of response.alternatives) {
      expect(alt.selectedPrice).toBeLessThanOrEqual(50);
    }
    expect(response.summaryText.toLowerCase()).toContain("matching options");
    expect(response.summaryText).toContain("₹50");
  });

  it("supports multi-turn 'more options' follow-up while preserving budget and surfacing fresh items", () => {
    const turn1 = processUserDecision("I have ₹50");
    expect(turn1.response.primaryItem).toBeDefined();
    const firstPrimaryId = turn1.response.primaryItem!.item.id;

    const turn2 = processUserDecision(
      "more options",
      turn1.nextState,
      turn1.response.primaryItem
    );

    expect(turn2.response.type).toBe("recommendation");
    expect(turn2.response.showMultipleOptions).toBe(true);
    expect(turn2.nextState.budget).toBe(50);
    expect(turn2.response.primaryItem).toBeDefined();
    expect(turn2.response.primaryItem!.item.id).not.toBe(firstPrimaryId);
    expect(turn2.response.primaryItem!.selectedPrice).toBeLessThanOrEqual(50);
    expect(turn2.response.alternatives.length).toBeGreaterThanOrEqual(6);
    for (const alt of turn2.response.alternatives) {
      expect(alt.selectedPrice).toBeLessThanOrEqual(50);
    }
  });

  it("handles 'multiple options vegetarian under 80' strictly respecting vegetarian diet", () => {
    const { response } = processUserDecision("give me multiple vegetarian options under 80");

    expect(response.type).toBe("recommendation");
    expect(response.showMultipleOptions).toBe(true);
    expect(response.primaryItem!.item.dietary).toBe("vegetarian");
    expect(response.primaryItem!.selectedPrice).toBeLessThanOrEqual(80);
    expect(response.alternatives.length).toBeGreaterThanOrEqual(5);

    for (const alt of response.alternatives) {
      expect(alt.item.dietary).toBe("vegetarian");
      expect(alt.selectedPrice).toBeLessThanOrEqual(80);
    }
  });

  it("recognizes multi-option queries in hybridRouter food guard and fast-path", () => {
    expect(isFoodRelatedQuery("more options")).toBe(true);
    expect(isFoodRelatedQuery("show me more options")).toBe(true);
    expect(isFoodRelatedQuery("what are my options under 50")).toBe(true);
    expect(isFoodRelatedQuery("give me multiple options under 50")).toBe(true);
    expect(isStandardTestStatement("more options")).toBe(true);
    expect(isStandardTestStatement("show more options")).toBe(true);
  });
});
