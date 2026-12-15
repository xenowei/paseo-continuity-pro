import { describe, expect, it } from "vitest";
import { providerBadge } from "./labels";
import {
  formatQuotaWindowLabel,
  isLowQuota,
  modelIdOf,
  summarizeQuota,
  type UsageProvider,
} from "./usage";

const providers: UsageProvider[] = [
  {
    providerId: "codex",
    status: "available",
    windows: [
      { label: "5h", usedPct: 90 },
      { label: "Weekly", remainingPct: 60, resetsAt: "2026-10-05T00:00:00Z" },
    ],
  },
  { providerId: "claude", status: "error", windows: [{ label: "5h", remainingPct: 1 }] },
  {
    providerId: "antigravity",
    status: "available",
    windows: [
      {
        id: "gemini-weekly",
        label: "Gemini · Weekly",
        shortLabel: "Gemini wk",
        remainingPct: 49.2,
        resetsAt: "2026-12-08T10:46:24Z",
      },
      {
        id: "gemini-5h",
        label: "Gemini · 5h",
        shortLabel: "Gemini 5h",
        remainingPct: 88.5,
        resetsAt: "2026-12-05T22:39:04Z",
      },
      {
        id: "3p-weekly",
        label: "Claude and GPT · Weekly",
        shortLabel: "Claude and GPT wk",
        usedPct: 100,
        remainingPct: 0,
        resetsAt: "2026-12-07T16:55:33Z",
      },
      {
        id: "3p-5h",
        label: "Claude and GPT · 5h · Disabled",
        shortLabel: "Claude and GPT 5h",
        usedPct: null,
        remainingPct: null,
        resetsAt: null,
      },
    ],
  },
];

describe("modelIdOf", () => {
  it("prefers explicit model and falls back to provider/model suffix", () => {
    expect(modelIdOf("antigravity", "gemini-2.5-pro")).toBe("gemini-2.5-pro");
    expect(modelIdOf("antigravity/gemini-2.5-pro")).toBe("gemini-2.5-pro");
    expect(modelIdOf("antigravity")).toBeNull();
  });
});

describe("summarizeQuota", () => {
  it("picks the tightest window and derives remaining from used", () => {
    expect(summarizeQuota(providers, "codex/gpt-5")).toEqual({
      remainingPct: 10,
      windowLabel: "5h",
      resetsAt: null,
    });
  });

  it("returns null for unavailable or unknown providers", () => {
    expect(summarizeQuota(providers, "claude")).toBeNull();
    expect(summarizeQuota(providers, "gemini")).toBeNull();
  });

  it("matches Gemini buckets for gemini models without false alarm from Claude/GPT 0% bucket", () => {
    expect(summarizeQuota(providers, "antigravity", "gemini-2.5-pro")).toEqual({
      remainingPct: 49.2,
      windowLabel: "Gemini · Weekly",
      resetsAt: "2026-12-08T10:46:24Z",
    });
    expect(summarizeQuota(providers, "antigravity/gemini-2.5-pro")).toEqual({
      remainingPct: 49.2,
      windowLabel: "Gemini · Weekly",
      resetsAt: "2026-12-08T10:46:24Z",
    });
  });

  it("matches Claude and GPT buckets when running Claude or GPT on the same provider", () => {
    expect(summarizeQuota(providers, "antigravity", "claude-opus-4-6")).toEqual({
      remainingPct: 0,
      windowLabel: "Claude and GPT · Weekly",
      resetsAt: "2026-12-07T16:55:33Z",
    });
    expect(summarizeQuota(providers, "antigravity", "gpt-5.4")).toEqual({
      remainingPct: 0,
      windowLabel: "Claude and GPT · Weekly",
      resetsAt: "2026-12-07T16:55:33Z",
    });
  });

  it("returns null instead of misreporting a foreign family bucket when no matching or generic bucket exists", () => {
    const onlyClaudeGpt: UsageProvider[] = [
      {
        providerId: "antigravity",
        status: "available",
        windows: [{ id: "3p-weekly", label: "Claude and GPT · Weekly", remainingPct: 0 }],
      },
    ];
    expect(summarizeQuota(onlyClaudeGpt, "antigravity", "gemini-2.5-pro")).toBeNull();
  });

  it("excludes mismatched Claude subfamilies while keeping shared/global windows", () => {
    const claudeReport: UsageProvider[] = [
      {
        providerId: "claude",
        status: "available",
        windows: [
          { label: "5h", remainingPct: 80 },
          { label: "All models · Weekly", remainingPct: 60 },
          { label: "Sonnet · Weekly", remainingPct: 40 },
          { label: "Opus · Weekly", remainingPct: 0 },
        ],
      },
    ];
    expect(summarizeQuota(claudeReport, "claude", "claude-sonnet-4-6")).toEqual({
      remainingPct: 40,
      windowLabel: "Sonnet · Weekly",
      resetsAt: null,
    });
    expect(summarizeQuota(claudeReport, "claude", "claude-opus-4-6")).toEqual({
      remainingPct: 0,
      windowLabel: "Opus · Weekly",
      resetsAt: null,
    });
  });

  it("falls back to all windows when model is unknown or omitted", () => {
    expect(summarizeQuota(providers, "antigravity")).toEqual({
      remainingPct: 0,
      windowLabel: "Claude and GPT · Weekly",
      resetsAt: "2026-12-07T16:55:33Z",
    });
    expect(summarizeQuota(providers, "antigravity", "custom-model-x")).toEqual({
      remainingPct: 0,
      windowLabel: "Claude and GPT · Weekly",
      resetsAt: "2026-12-07T16:55:33Z",
    });
  });

  it("matches OpenCode Go usage reports for opencode-go/* models without leaking unrelated sources", () => {
    const opencodeProviders: UsageProvider[] = [
      {
        providerId: "magpie",
        status: "available",
        windows: [{ id: "free", label: "Free models", remainingPct: 100 }],
      },
      {
        providerId: "opencode-go",
        status: "available",
        windows: [
          { id: "rolling", label: "Rolling", remainingPct: 98.26, resetsAt: "2026-12-15T07:45:30Z" },
          { id: "weekly", label: "Weekly", remainingPct: 99.3, resetsAt: "2026-12-21T00:00:00Z" },
          { id: "monthly", label: "Monthly", remainingPct: 99.65, resetsAt: "2027-01-15T02:33:43Z" },
        ],
      },
    ];
    const siblingModels = [
      "opencode-go/deepseek-v4.1-flash",
      "opencode-go/muse-ember-1.1-free",
      "magpie/deepseek-chat",
    ];

    expect(summarizeQuota(opencodeProviders, "opencode", "opencode-go/deepseek-v4.1-flash")).toEqual({
      remainingPct: 98.26,
      windowLabel: "Rolling",
      resetsAt: "2026-12-15T07:45:30Z",
    });
    expect(
      summarizeQuota(
        opencodeProviders,
        "opencode/opencode-go/muse-ember-1.1-free",
        "opencode-go/muse-ember-1.1-free",
        siblingModels,
      ),
    ).toEqual({
      remainingPct: 98.26,
      windowLabel: "Rolling",
      resetsAt: "2026-12-15T07:45:30Z",
    });
    expect(summarizeQuota(opencodeProviders, "opencode", "OPENCODE-GO/deepseek-v4.1-flash")).toEqual({
      remainingPct: 98.26,
      windowLabel: "Rolling",
      resetsAt: "2026-12-15T07:45:30Z",
    });

    expect(summarizeQuota(opencodeProviders, "opencode", "opencode/big-pickle")).toBeNull();
    expect(summarizeQuota(opencodeProviders, "opencode", "magpie/deepseek-chat")).toBeNull();
    expect(summarizeQuota(opencodeProviders, "opencode")).toBeNull();
  });

  it("isolates errored or unavailable opencode-go reports and falls back to opencode when absent", () => {
    const withError: UsageProvider[] = [
      {
        providerId: "opencode",
        status: "available",
        windows: [{ id: "5h", label: "5h", remainingPct: 55 }],
      },
      {
        providerId: "opencode-go",
        status: "error",
        windows: [],
      },
    ];
    expect(summarizeQuota(withError, "opencode", "opencode-go/deepseek-v4.1-flash")).toBeNull();

    const opencodeOnly: UsageProvider[] = [
      {
        providerId: "opencode",
        status: "available",
        windows: [{ id: "5h", label: "5h", remainingPct: 55 }],
      },
    ];
    expect(summarizeQuota(opencodeOnly, "opencode", "opencode-go/deepseek-v4.1-flash")).toEqual({
      remainingPct: 55,
      windowLabel: "5h",
      resetsAt: null,
    });
  });
});

describe("isLowQuota", () => {
  it("compares against the threshold and ignores unknown usage", () => {
    expect(isLowQuota({ remainingPct: 15, windowLabel: "5h", resetsAt: null }, 15)).toBe(true);
    expect(isLowQuota({ remainingPct: 16, windowLabel: "5h", resetsAt: null }, 15)).toBe(false);
    expect(isLowQuota(null, 15)).toBe(false);
  });
});

describe("formatQuotaWindowLabel and providerBadge", () => {
  it("normalizes Claude and GPT and removes redundant leading family prefixes", () => {
    expect(formatQuotaWindowLabel("Gemini · 5h", "Gemini")).toBe("5h");
    expect(formatQuotaWindowLabel("Gemini · Weekly", "Antigravity")).toBe("Gemini · Weekly");
    expect(formatQuotaWindowLabel("Claude and GPT · Weekly", "Antigravity")).toBe(
      "Claude / GPT · Weekly",
    );
    expect(formatQuotaWindowLabel("Weekly", "Codex")).toBe("Weekly");
    expect(formatQuotaWindowLabel("  ")).toBe("");
  });

  it("renders a crisp star badge for Antigravity including non-Gemini models", () => {
    expect(providerBadge("antigravity", "claude-opus-5-5")).toEqual({
      badge: "✦",
      label: "Antigravity",
    });
    expect(providerBadge("antigravity", "gemini-pro-orchestrator-neon")).toEqual({
      badge: "✦",
      label: "Gemini",
    });
    expect(providerBadge("codex", "gpt-6.2-sol")).toEqual({
      badge: "●",
      label: "Codex",
    });
  });
});
