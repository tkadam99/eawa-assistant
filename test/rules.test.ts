import { describe, expect, it } from "vitest";
import type { Label } from "../src/labels.js";
import { createRulesClassifier, loadRules } from "../src/rules/index.js";
import type { Rule } from "../src/rules/index.js";

function rule(overrides: Partial<Rule> = {}): Rule {
  return {
    name: "VPN rule",
    keywords: "vpn",
    intent: "incident",
    order: 10,
    active: true,
    minimum_confidence: 0,
    ...overrides,
  };
}

describe("rules classifier", () => {
  it("loads the real seed rules and matches a known phrase for every label", async () => {
    const classify = createRulesClassifier(await loadRules());
    const phrases = {
      incident: "CONNECTION TIMEOUT",
      access_request: "role assignment",
      ticket_status: "case status",
      knowledge: "configuration guide",
      clarification_needed: "more details",
      unsupported: "vendor payment",
    } satisfies Record<Label, string>;

    for (const [label, phrase] of Object.entries(phrases)) {
      expect(classify(phrase), phrase).toMatchObject({ matched: true, label });
    }
  });

  it("normalizes input, ignores inactive rules, and scores the longest phrase", () => {
    const classify = createRulesClassifier([
      rule({ keywords: "VPN, REMOTE DESKTOP,  VPN SESSION ENDED " }),
      rule({ name: "Access", intent: "access_request", keywords: "new login" }),
      rule({ active: false, keywords: "my vpn session ended", order: 0 }),
    ]);
    expect(classify("  My VPN session ended. New login?  ")).toEqual({
      label: "incident",
      matched: true,
      confidence: 0.9,
      rule: "VPN rule",
    });
  });

  it("does not sum scores for multiple shorter matches", () => {
    const classify = createRulesClassifier([
      rule({ keywords: "vpn, login, error" }),
      rule({ intent: "knowledge", keywords: "vpn login", order: 20 }),
    ]);
    expect(classify("vpn login error")).toMatchObject({
      matched: true,
      label: "knowledge",
    });
  });

  it("breaks ties by lowest order regardless of source order", () => {
    const classify = createRulesClassifier([
      rule({ order: 20 }),
      rule({ intent: "access_request", order: 10 }),
    ]);
    expect(classify("vpn")).toMatchObject({
      matched: true,
      label: "access_request",
    });
  });

  it("checks only the winning rule's threshold", () => {
    const classify = createRulesClassifier([
      rule({ keywords: "vpn login", minimum_confidence: "0.9" }),
      rule({ intent: "access_request", minimum_confidence: 0.7 }),
    ]);
    expect(classify("vpn login")).toEqual({
      matched: false,
      confidence: 0,
    });
  });

  it.each(["", "not a number"])(
    "skips the threshold when minimum_confidence is %j",
    (minimum_confidence) => {
      const classify = createRulesClassifier([rule({ minimum_confidence })]);
      expect(classify("vpn")).toMatchObject({
        matched: true,
        label: "incident",
        confidence: 0.7,
      });
    },
  );

  it("skips rows without keywords", () => {
    const classify = createRulesClassifier([
      rule({ keywords: "", order: 0 }),
      rule({ intent: "access_request" }),
    ]);
    expect(classify("vpn")).toMatchObject({
      matched: true,
      label: "access_request",
    });
  });

  it("caps confidence and accepts a score equal to the threshold", () => {
    const classify = createRulesClassifier([
      rule({
        keywords: "vpn stopped working this morning",
        minimum_confidence: 0.95,
      }),
    ]);
    expect(classify("vpn stopped working this morning")).toMatchObject({
      matched: true,
      confidence: 0.95,
    });
  });

  it("returns matched=false for no match and retains substring behavior", () => {
    const classify = createRulesClassifier([rule({ keywords: " app, , " })]);
    expect(classify("other")).toEqual({
      matched: false,
      confidence: 0,
    });
    expect(classify("happy").matched).toBe(true);
  });
});
