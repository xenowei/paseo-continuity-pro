import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LABEL } from "../shared/labels";
import { DEFAULT_SETTINGS, type ChainEntry } from "../shared/settings";
import {
  allowsSameProvider,
  failoverBlockedByShortChain,
  runFailover,
  recoverPreferredTargets,
  resetCountsOnManualModelChanges,
} from "./failover";
import type { NativeSwitchRequest } from "./native-switch";
import { ContinuityState } from "./state";

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

const entry = (provider: string, model: string | null = null): ChainEntry => ({
  provider,
  model,
  modeId: null,
  thinkingOptionId: null,
});

const timeline: AgentTimelineItem[] = [
  { type: "user_message", text: "fix the login" },
  { type: "assistant_message", text: "narrowed it to the session cookie" },
];

const codexCatalog = {
  provider: "codex",
  enabled: true,
  status: "ready",
  models: [
    { id: "gpt-4", isDefault: true, isSelectable: true },
    { id: "gpt-5.4", isSelectable: true },
  ],
  modes: [{ id: "auto" }, { id: "plan" }],
  defaultModeId: "plan",
};

const claudeCatalog = {
  provider: "claude",
  enabled: true,
  status: "ready",
  models: [{ id: "sonnet", isDefault: true, isSelectable: true }],
  modes: [{ id: "default" }],
  defaultModeId: "default",
};

function harness(options: {
  cwd: string;
  model: string | null;
  provider?: string;
  status?: string;
  currentModeId: string | null;
  thinkingOptionId: string | null;
  labels?: Record<string, string>;
  entries: Array<Record<string, unknown>>;
  timelineItems?: AgentTimelineItem[];
}) {
  const created: Array<{
    idempotencyKey: string;
    config: { provider: string; modeId?: string; thinkingOptionId?: string };
    prompt: string;
    labels: Record<string, string>;
  }> = [];
  const switched: NativeSwitchRequest[] = [];
  const paseo = {
    agents: {
      ref: () => ({
        refresh: async () => ({
          agent: {
            labels: options.labels ?? {},
            provider: options.provider,
            status: options.status ?? "idle",
            cwd: options.cwd,
            model: options.model,
            currentModeId: options.currentModeId,
            thinkingOptionId: options.thinkingOptionId,
          },
        }),
        timeline: {
          append: async () => ({ seq: 1, epoch: "e" }),
          refetch: async () => ({
            entries: (options.timelineItems ?? timeline).map((item) => ({ item })),
          }),
        },
      }),
    },
    providers: {
      snapshot: async () => ({ entries: options.entries }),
      refresh: async () => ({}),
      listUsage: async (): Promise<{ providers: import("../shared/usage").UsageProvider[] }> => ({ providers: [] }),
    },
    workspaces: {
      ref: () => ({
        agents: {
          create: async (request: (typeof created)[number]) => {
            created.push(request);
            return { id: `new-${created.length}` };
          },
        },
      }),
    },
  };
  const nativeSwitch = async (request: NativeSwitchRequest) => { switched.push(request); };
  return { paseo, created, switched, nativeSwitch };
}

async function tempDir(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), "continuity-failover-"));
  directories.push(cwd);
  return cwd;
}

describe("same-provider gate", () => {
  it("refuses to keep the current provider on any automatic failover", () => {
    expect(
      allowsSameProvider({
        reason: "quota",
        sameProvider: true,
        targetProvider: "codex",
        currentProvider: "codex",
      }),
    ).toBe(false);
    expect(
      allowsSameProvider({ reason: "rate_limit", sameProvider: true, currentProvider: "codex" }),
    ).toBe(false);
    expect(
      allowsSameProvider({
        reason: "overloaded",
        targetProvider: "codex",
        currentProvider: "codex",
      }),
    ).toBe(false);
  });

  it("allows a manual compact onto the current provider, including a one-entry chain", () => {
    expect(allowsSameProvider({ reason: "manual", sameProvider: true, currentProvider: "codex" })).toBe(true);
    expect(
      allowsSameProvider({
        reason: "manual",
        targetProvider: "Codex",
        currentProvider: "codex",
      }),
    ).toBe(true);
    expect(
      allowsSameProvider({ reason: "manual", targetProvider: "claude", currentProvider: "codex" }),
    ).toBe(false);
    expect(failoverBlockedByShortChain(1, false)).toBe(true);
    expect(failoverBlockedByShortChain(1, false, "   ")).toBe(true);
    expect(failoverBlockedByShortChain(1, false, "claude")).toBe(false);
    expect(failoverBlockedByShortChain(0, true)).toBe(false);
    expect(failoverBlockedByShortChain(2, false)).toBe(false);
  });
});

describe("Antigravity fallback quota groups", () => {
  const catalog = {
    provider: "antigravity",
    enabled: true,
    status: "ready",
    models: [
      { id: "gemini-3-pro", isDefault: true, isSelectable: true },
      { id: "gemini-3-flash", isSelectable: true },
      { id: "claude-opus-4-6", isSelectable: true },
      { id: "gpt-oss-120b", isSelectable: true },
    ],
  };

  it("continues on Claude when Gemini runs out, then skips both cooling groups", async () => {
    const cwd = await tempDir();
    const live = {
      cwd,
      model: "gemini-3-pro",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [catalog, codexCatalog],
    };
    const { paseo, switched, nativeSwitch } = harness(live);
    const now = 1_759_000_000_000;
    const resetAt = now + 58_635_000;
    const state = new ContinuityState(() => now);
    const settings = {
      ...DEFAULT_SETTINGS,
      // An existing ungrouped entry still uses the catalog default.
      chain: [entry("codex"), entry("antigravity"), entry("antigravity/claude-gpt")],
    };
    const request = {
      agent: {
        id: "agent-12345678",
        workspaceId: "ws",
        provider: "antigravity",
        cwd,
        title: "Keep going",
      },
      turnId: null,
      timeline,
      reason: "quota" as const,
      evidence: "Individual quota reached",
      resetAt,
    };

    expect((await runFailover(paseo, settings, state, request, nativeSwitch)).status).toBe("created");
    expect(switched[0]).toMatchObject({ provider: "antigravity", model: "claude-opus-4-6", agentId: request.agent.id });
    expect(state.isCoolingDown("antigravity/gemini-3-flash")).toBe(true);
    expect(state.isCoolingDown("antigravity/gpt-oss-120b")).toBe(false);

    live.model = "claude-opus-4-6";
    const secondSettings = { ...settings, chain: [
      entry("antigravity/claude-gpt"), entry("antigravity/gemini", "gemini-3-flash"), entry("codex"),
    ] };
    expect((await runFailover(paseo, secondSettings, state, {
      ...request,
      agent: { ...request.agent, model: "claude-opus-4-6" },
    }, nativeSwitch)).status).toBe("created");
    expect(switched[1]).toMatchObject({ provider: "codex", model: "gpt-4", agentId: request.agent.id });
    expect(state.isCoolingDown("antigravity/gpt-oss-120b")).toBe(true);
  });

  it("honors an explicit manual move from GPT to the Gemini group", async () => {
    const cwd = await tempDir();
    const { paseo, switched, nativeSwitch } = harness({
      cwd,
      model: "gpt-oss-120b",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [catalog],
    });
    const result = await runFailover(paseo, {
      ...DEFAULT_SETTINGS,
      chain: [entry("antigravity/gemini", "gemini-3-flash")],
    }, new ContinuityState(), {
      agent: { id: "agent-12345678", workspaceId: "ws", provider: "antigravity", cwd, title: null },
      turnId: null,
      timeline,
      reason: "manual",
      evidence: "",
      targetProvider: "antigravity/gemini",
    }, nativeSwitch);
    expect(result.status).toBe("created");
    expect(switched[0]).toMatchObject({ provider: "antigravity", model: "gemini-3-flash" });
  });
});

describe("multiple models in one fallback provider", () => {
  it("skips exhausted models without switching to them or spending the switch budget", async () => {
    const cwd = await tempDir();
    const models = ["service-a/model", "service-b/model", "service-c/model", "service-d/model"];
    const { paseo, created, switched, nativeSwitch } = harness({
      cwd,
      provider: "opencode",
      model: models[0]!,
      currentModeId: null,
      thinkingOptionId: null,
      entries: [{ provider: "opencode", enabled: true, status: "ready", models: models.map(id => ({ id })) }],
    });
    paseo.providers.listUsage = async () => ({ providers: [{
      providerId: "opencode",
      status: "available",
      windows: models.slice(1).map((model, index) => ({ id: model, label: model, remainingPct: index === 2 ? 40 : 0 })),
    }] });
    const state = new ContinuityState();
    const agentId = "agent-12345678";
    const result = await runFailover(paseo, {
      ...DEFAULT_SETTINGS,
      chain: models.map(model => entry("opencode", model)),
      maxSwitchesPerChain: 1,
    }, state, {
      agent: { id: agentId, provider: "opencode", model: models[0]!, workspaceId: "ws", cwd, title: null },
      turnId: "turn-1",
      timeline,
      reason: "quota",
      evidence: "Individual quota reached",
    }, nativeSwitch);
    expect(result).toMatchObject({ status: "created", newAgentId: agentId });
    expect(switched).toHaveLength(1);
    expect(switched[0]).toMatchObject({ provider: "opencode", model: models[3], agentId });
    expect(created).toHaveLength(0);
    expect(state.recentFailovers()).toBe(1);
    expect(state.automaticSwitches.get(agentId)?.position.sequence).toBe(1);
    expect(state.isCoolingDown(`opencode/${models[0]}`)).toBe(true);
    expect(state.isCoolingDown(`opencode/${models[3]}`)).toBe(false);
  });

  it("skips exhausted opencode-go/* entries using the opencode-go usage report", async () => {
    const cwd = await tempDir();
    const goModels = ["opencode-go/deepseek-v4.1-flash", "opencode-go/muse-ember-1.1-free"];
    const opencodeCatalog = {
      provider: "opencode",
      enabled: true,
      status: "ready",
      models: goModels.map((id) => ({ id, isSelectable: true })),
    };
    const { paseo, created, switched, nativeSwitch } = harness({
      cwd,
      provider: "claude",
      model: "sonnet",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [claudeCatalog, opencodeCatalog, codexCatalog],
    });
    paseo.providers.listUsage = async () => ({
      providers: [
        {
          providerId: "opencode-go",
          status: "available",
          windows: [{ id: "rolling", label: "Rolling", remainingPct: 0 }],
        },
        {
          providerId: "codex",
          status: "available",
          windows: [{ id: "weekly", label: "Weekly", remainingPct: 90 }],
        },
      ],
    });
    const state = new ContinuityState();
    const agentId = "agent-opencode-go-skip";
    const result = await runFailover(
      paseo,
      {
        ...DEFAULT_SETTINGS,
        chain: [
          entry("claude", "sonnet"),
          entry("opencode", goModels[0]!),
          entry("opencode", goModels[1]!),
          entry("codex"),
        ],
        maxSwitchesPerChain: 1,
      },
      state,
      {
        agent: { id: agentId, provider: "claude", model: "sonnet", workspaceId: "ws", cwd, title: null },
        turnId: "turn-1",
        timeline,
        reason: "quota",
        evidence: "out of quota",
      },
      nativeSwitch,
    );
    expect(result).toMatchObject({ status: "created", newAgentId: agentId });
    expect(switched).toHaveLength(1);
    expect(switched[0]).toMatchObject({ provider: "codex", model: "gpt-4", agentId });
    expect(created).toHaveLength(0);
    expect(state.recentFailovers()).toBe(1);
    expect(state.automaticSwitches.get(agentId)?.position.sequence).toBe(1);
  });

  it("treats a manual selection of another model on the same provider as an in-place move", async () => {
    const cwd = await tempDir();
    const { paseo, created, switched, nativeSwitch } = harness({
      cwd, provider: "codex", model: "gpt-4", currentModeId: null, thinkingOptionId: null, entries: [codexCatalog],
    });
    const agentId = "agent-12345678";
    const result = await runFailover(paseo, {
      ...DEFAULT_SETTINGS,
      chain: [entry("codex"), entry("codex", "gpt-5.4")],
    }, new ContinuityState(), {
      agent: { id: agentId, provider: "codex", workspaceId: "ws", cwd, title: null },
      targetProvider: "codex/gpt-5.4",
      turnId: null,
      timeline,
      reason: "manual",
      evidence: "",
    }, nativeSwitch);
    expect(result).toMatchObject({ status: "created", newAgentId: agentId });
    expect(switched[0]).toMatchObject({ provider: "codex", model: "gpt-5.4" });
    expect(created).toHaveLength(0);
  });

  it("supports multiple models on Antigravity: manual move between Gemini models, group cooldown skip on quota failure, and recovery", async () => {
    const cwd = await tempDir();
    const antigravityMulti = {
      provider: "antigravity",
      enabled: true,
      status: "ready",
      models: [
        { id: "gemini-3-pro", isDefault: true, isSelectable: true },
        { id: "gemini-3-flash", isSelectable: true },
        { id: "claude-opus-4-6", isSelectable: true },
        { id: "claude-sonnet-4-6", isSelectable: true },
      ],
    };
    const live = {
      cwd,
      provider: "antigravity",
      model: "gemini-3-pro",
      status: "idle",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [antigravityMulti],
    };
    const { paseo, created, switched, nativeSwitch } = harness(live);
    let now = 1_759_000_000_000;
    const state = new ContinuityState(() => now);
    const agentId = "agent-antigravity-multi";
    const chain = [
      entry("antigravity", "gemini-3-pro"),
      entry("antigravity", "gemini-3-flash"),
      entry("antigravity", "claude-opus-4-6"),
      entry("antigravity", "claude-sonnet-4-6"),
    ];
    const settings = { ...DEFAULT_SETTINGS, chain };

    // Manual move between two models in the same Antigravity group keeps the same chat.
    const manual = await runFailover(paseo, settings, state, {
      agent: { id: agentId, provider: "antigravity", model: "gemini-3-pro", workspaceId: "ws", cwd, title: null },
      targetProvider: "antigravity/gemini-3-flash",
      turnId: null,
      timeline,
      reason: "manual",
      evidence: "",
    }, nativeSwitch);
    expect(manual).toMatchObject({ status: "created", newAgentId: agentId });
    expect(switched[0]).toMatchObject({ provider: "antigravity", model: "gemini-3-flash" });

    // Quota failure on gemini-3-pro cools down the whole Gemini group, skips gemini-3-flash, and picks claude-opus-4-6 in 1 switch.
    const auto = await runFailover(paseo, settings, state, {
      agent: { id: agentId, provider: "antigravity", model: "gemini-3-pro", workspaceId: "ws", cwd, title: null },
      turnId: "turn-1",
      timeline,
      reason: "quota",
      evidence: "Individual quota reached",
      resetAt: now + 60_000,
    }, nativeSwitch);
    expect(auto).toMatchObject({ status: "created", newAgentId: agentId });
    expect(switched[1]).toMatchObject({ provider: "antigravity", model: "claude-opus-4-6" });
    expect(state.isCoolingDown("antigravity/gemini-3-flash")).toBe(true);
    expect(state.automaticSwitches.get(agentId)?.position.sequence).toBe(1);

    // Once Gemini cooldown expires, automatic recovery restores the highest-priority entry (gemini-3-pro).
    live.model = "claude-opus-4-6";
    now += 61_000;
    await recoverPreferredTargets(paseo, settings, state, () => false, nativeSwitch);
    expect(switched[2]).toMatchObject({ agentId, provider: "antigravity", model: "gemini-3-pro" });
    expect(created).toHaveLength(0);
  });

  it("switches in-place between multiple Claude models when the first model's quota hits 0%", async () => {
    const cwd = await tempDir();
    const claudeMulti = {
      provider: "claude",
      enabled: true,
      status: "ready",
      models: [
        { id: "claude-opus-4-6", isDefault: true, isSelectable: true },
        { id: "claude-sonnet-4-6", isSelectable: true },
      ],
    };
    const { paseo, created, switched, nativeSwitch } = harness({
      cwd,
      provider: "claude",
      model: "claude-opus-4-6",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [claudeMulti],
    });
    paseo.providers.listUsage = async () => ({
      providers: [{
        providerId: "claude",
        status: "available",
        windows: [
          { label: "Opus · Weekly", remainingPct: 0 },
          { label: "Sonnet · Weekly", remainingPct: 60 },
        ],
      }],
    });
    const state = new ContinuityState();
    const agentId = "agent-claude-multi";
    const result = await runFailover(paseo, {
      ...DEFAULT_SETTINGS,
      chain: [entry("claude", "claude-opus-4-6"), entry("claude", "claude-sonnet-4-6")],
    }, state, {
      agent: { id: agentId, provider: "claude", model: "claude-opus-4-6", workspaceId: "ws", cwd, title: null },
      turnId: "turn-1",
      timeline,
      reason: "quota",
      evidence: "Opus limit reached",
    }, nativeSwitch);
    expect(result).toMatchObject({ status: "created", newAgentId: agentId });
    expect(switched).toHaveLength(1);
    expect(switched[0]).toMatchObject({ provider: "claude", model: "claude-sonnet-4-6", agentId });
    expect(state.isCoolingDown("claude/claude-opus-4-6")).toBe(true);
    expect(state.isCoolingDown("claude/claude-sonnet-4-6")).toBe(false);
    expect(created).toHaveLength(0);
  });
});

describe("preferred provider recovery", () => {
  const backup = {
    provider: "opencode",
    enabled: true,
    status: "ready",
    models: [{ id: "model", isDefault: true }],
  };
  const settings = { ...DEFAULT_SETTINGS, chain: [entry("codex"), entry("claude"), entry("opencode")] };
  const agentId = "agent-12345678";

  it("waits while the chat is busy and restores the highest ready target in the same chat", async () => {
    const live = {
      cwd: await tempDir(),
      provider: "opencode",
      model: "model",
      status: "running",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [codexCatalog, claudeCatalog, backup],
    };
    const { paseo, created, switched, nativeSwitch } = harness(live);
    let now = 20_000;
    const state = new ContinuityState(() => now);
    state.coolDown("codex", 30_000);
    state.automaticSwitches.set(agentId, {
      provider: live.provider,
      model: live.model,
      userTurns: 1,
      position: { chainId: agentId, sequence: 1, consecutive: 0 },
    });

    await recoverPreferredTargets(paseo, settings, state, () => false, nativeSwitch);
    expect(switched).toHaveLength(0);
    live.status = "idle";
    await recoverPreferredTargets(paseo, settings, state, () => false, nativeSwitch);
    expect(switched[0]).toMatchObject({ agentId, provider: "claude", model: "sonnet" });
    live.provider = "claude";
    live.model = "sonnet";
    now = 31_000;
    await recoverPreferredTargets(paseo, settings, state, () => false, nativeSwitch);
    expect(switched[1]).toMatchObject({ agentId, provider: "codex", model: "gpt-4" });
    expect(created).toHaveLength(0);
  });

  it("does not restore an exhausted model and stops watching after a manual move", async () => {
    const live = {
      cwd: await tempDir(),
      provider: "opencode",
      model: "model",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [codexCatalog, claudeCatalog, backup],
    };
    const { paseo, switched, nativeSwitch } = harness(live);
    const state = new ContinuityState();
    state.automaticSwitches.set(agentId, {
      provider: live.provider,
      model: live.model,
      userTurns: 1,
      position: { chainId: agentId, sequence: 1, consecutive: 1 },
    });
    paseo.providers.listUsage = async () => ({ providers: [
      { providerId: "codex", status: "available", windows: [{ label: "Weekly", remainingPct: 0 }] },
    ] });
    await recoverPreferredTargets(paseo, settings, state, () => false, nativeSwitch);
    expect(switched[0]?.provider).toBe("claude");
    live.provider = "claude";
    live.model = "sonnet";
    const result = await runFailover(paseo, settings, state, {
      agent: { id: agentId, provider: live.provider, model: live.model, workspaceId: "ws", cwd: live.cwd, title: null },
      turnId: null,
      timeline,
      reason: "manual",
      evidence: "",
      targetProvider: "opencode",
    }, nativeSwitch);
    expect(result.newAgentId).toBe(agentId);
    expect(state.automaticSwitches.has(agentId)).toBe(false);
    await recoverPreferredTargets(paseo, settings, state, () => false, nativeSwitch);
    expect(switched.map(({ provider }) => provider)).toEqual(["claude", "opencode"]);
  });

  it("counts recovery switches toward loop protection when enabled", async () => {
    const live = {
      cwd: await tempDir(),
      provider: "opencode",
      model: "model",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [codexCatalog, claudeCatalog, backup],
    };
    const { paseo, switched, nativeSwitch } = harness(live);
    const state = new ContinuityState();
    state.automaticSwitches.set(agentId, {
      provider: live.provider,
      model: live.model,
      userTurns: 1,
      position: { chainId: agentId, sequence: 1, consecutive: 0 },
    });
    await recoverPreferredTargets(paseo, settings, state, () => false, nativeSwitch);
    expect(switched[0]).toMatchObject({ agentId, provider: "codex", model: "gpt-4" });
    expect(state.automaticSwitches.get(agentId)).toMatchObject({
      provider: "codex",
      model: "gpt-4",
      position: { chainId: agentId, sequence: 2, consecutive: 1 },
      userTurns: 1,
    });
    expect(state.recentFailovers()).toBe(1);
  });

  it("resets the consecutive streak on recovery after user progress and blocks recovery at the limit", async () => {
    const progressTimeline: AgentTimelineItem[] = [
      { type: "user_message", text: "first" },
      { type: "assistant_message", text: "answer" },
      { type: "user_message", text: "second" },
      { type: "assistant_message", text: "answer" },
      { type: "user_message", text: "third" },
    ];
    const live = {
      cwd: await tempDir(),
      provider: "opencode",
      model: "model",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [codexCatalog, claudeCatalog, backup],
      timelineItems: progressTimeline,
    };
    const { paseo, nativeSwitch } = harness(live);
    const state = new ContinuityState();
    state.automaticSwitches.set(agentId, {
      provider: live.provider,
      model: live.model,
      userTurns: 1,
      position: { chainId: agentId, sequence: 1, consecutive: 1 },
    });
    await recoverPreferredTargets(paseo, settings, state, () => false, nativeSwitch);
    expect(state.automaticSwitches.get(agentId)).toMatchObject({
      provider: "codex",
      model: "gpt-4",
      position: { sequence: 2, consecutive: 1 },
      userTurns: 3,
    });
    expect(state.recentFailovers()).toBe(1);

    const limitedLive = {
      cwd: await tempDir(),
      provider: "opencode",
      model: "model",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [codexCatalog, claudeCatalog, backup],
    };
    const limited = harness(limitedLive);
    const limitedState = new ContinuityState();
    const tracked = {
      provider: "opencode",
      model: "model",
      userTurns: 1,
      position: { chainId: agentId, sequence: 3, consecutive: 0 },
    };
    limitedState.automaticSwitches.set(agentId, tracked);
    await recoverPreferredTargets(limited.paseo, settings, limitedState, () => false, limited.nativeSwitch);
    expect(limited.switched).toHaveLength(0);
    expect(limitedState.automaticSwitches.get(agentId)).toBe(tracked);
    expect(limitedState.recentFailovers()).toBe(0);
  });

  it("leaves recovery switches out of loop protection when disabled", async () => {
    const live = {
      cwd: await tempDir(),
      provider: "opencode",
      model: "model",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [codexCatalog, claudeCatalog, backup],
    };
    const { paseo, switched, nativeSwitch } = harness(live);
    const state = new ContinuityState();
    const tracked = {
      provider: "opencode",
      model: "model",
      userTurns: 1,
      position: { chainId: agentId, sequence: 1, consecutive: 1 },
    };
    state.automaticSwitches.set(agentId, tracked);
    await recoverPreferredTargets(
      paseo,
      { ...settings, recoveryCountsAsSwitch: false },
      state,
      () => false,
      nativeSwitch,
    );
    expect(switched[0]).toMatchObject({ agentId, provider: "codex", model: "gpt-4" });
    expect(state.automaticSwitches.get(agentId)).toMatchObject({
      provider: "codex",
      model: "gpt-4",
      position: tracked.position,
    });
    expect(state.recentFailovers()).toBe(0);
  });

  it("detects a native model change and resets counters and the exhausted latch", async () => {
    const live = {
      cwd: await tempDir(),
      provider: "opencode",
      model: "model",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [codexCatalog, claudeCatalog, backup],
    };
    const { paseo } = harness(live);
    const state = new ContinuityState();
    state.automaticSwitches.set(agentId, {
      provider: "opencode",
      model: "model",
      userTurns: 1,
      position: { chainId: agentId, sequence: 2, consecutive: 2 },
    });
    state.markChainExhausted(agentId, { provider: "opencode", model: "model" });
    await resetCountsOnManualModelChanges(paseo, state, () => false);
    expect(state.automaticSwitches.has(agentId)).toBe(true);
    expect(state.isChainExhausted(agentId)).toBe(true);

    live.provider = "claude";
    live.model = "sonnet";
    await resetCountsOnManualModelChanges(paseo, state, () => false);
    expect(state.automaticSwitches.has(agentId)).toBe(false);
    expect(state.isChainExhausted(agentId)).toBe(false);
  });

  it("lets an automatic failover proceed after a native model change reset the breaker", async () => {
    const cwd = await tempDir();
    const live = {
      cwd,
      provider: "codex",
      model: "gpt-4",
      currentModeId: null,
      thinkingOptionId: null,
      entries: [codexCatalog, claudeCatalog, backup],
    };
    const { paseo, switched, nativeSwitch } = harness(live);
    const state = new ContinuityState();
    state.automaticSwitches.set(agentId, {
      provider: "claude",
      model: "sonnet",
      userTurns: 1,
      position: { chainId: agentId, sequence: 3, consecutive: 2 },
    });
    state.markChainExhausted(agentId, { provider: "claude", model: "sonnet" });
    const result = await runFailover(
      paseo,
      settings,
      state,
      {
        agent: { id: agentId, provider: "codex", model: "gpt-4", workspaceId: "ws", cwd, title: null },
        turnId: "turn-1",
        timeline,
        reason: "quota",
        evidence: "limit reached",
      },
      nativeSwitch,
    );
    expect(result).toMatchObject({ status: "created", newAgentId: agentId });
    expect(switched[0]).toMatchObject({ agentId, provider: "claude", model: "sonnet" });
    expect(state.automaticSwitches.get(agentId)?.position).toEqual({
      chainId: agentId,
      sequence: 1,
      consecutive: 1,
    });
    expect(state.recentFailovers()).toBe(1);
  });
});

describe("runFailover same-model compact", () => {
  it("opens a new chat on the current model even when the chain has one entry and the breaker is already tripped", async () => {
    const cwd = await tempDir();
    const { paseo, created } = harness({
      cwd,
      model: "gpt-5.4",
      currentModeId: "auto",
      thinkingOptionId: "high",
      labels: {
        [LABEL.chainId]: "chain-1",
        [LABEL.sequence]: "3",
        [LABEL.consecutive]: "2",
      },
      entries: [codexCatalog],
    });
    const state = new ContinuityState();
    for (let index = 0; index < 5; index += 1) state.recordFailover();
    const settings = { ...DEFAULT_SETTINGS, chain: [entry("codex")] };
    const request = {
      agent: {
        id: "agent-12345678",
        workspaceId: "ws",
        provider: "codex/gpt-5.4",
        cwd,
        title: "Keep going",
      },
      turnId: null,
      timeline,
      reason: "manual" as const,
      evidence: "",
      sameProvider: true,
      targetProvider: "codex",
      handoff: "file" as const,
    };

    const first = await runFailover(paseo, settings, state, request);
    const second = await runFailover(paseo, settings, state, request);

    expect(first.status).toBe("created");
    expect(second.status).toBe("created");
    expect(created).toHaveLength(2);
    expect(created[0]?.config).toEqual({
      provider: "codex/gpt-5.4",
      modeId: "auto",
      thinkingOptionId: "high",
    });
    expect(created[0]?.prompt).toContain(".paseo/continuity-pro/handoff-");
    expect(created[0]?.labels[LABEL.sequence]).toBe("3");
    expect(created[0]?.labels[LABEL.consecutive]).toBe("0");
    expect(created[0]?.idempotencyKey).not.toBe(created[1]?.idempotencyKey);
    expect(state.recentFailovers()).toBe(5);
    expect(state.isChainExhausted("chain-1")).toBe(false);
  });

  it("does not loop automatic failover back onto the only configured provider", async () => {
    const cwd = await tempDir();
    const { paseo, created } = harness({
      cwd,
      model: "gpt-5.4",
      currentModeId: "auto",
      thinkingOptionId: "high",
      entries: [codexCatalog],
    });
    const state = new ContinuityState();
    const result = await runFailover(paseo, { ...DEFAULT_SETTINGS, chain: [entry("codex")] }, state, {
      agent: {
        id: "agent-12345678",
        workspaceId: "ws",
        provider: "codex",
        cwd,
        title: "Keep going",
      },
      turnId: "turn-1",
      timeline,
      reason: "quota",
      evidence: "usage limit reached",
      sameProvider: true,
      targetProvider: "codex",
      handoff: "inline",
    });
    expect(result.status).toBe("exhausted");
    expect(result.newAgentId).toBeNull();
    expect(created).toHaveLength(0);
    expect(state.isChainExhausted("agent-12345678")).toBe(true);
    expect(state.recentFailovers()).toBe(0);
  });

  it("keeps automatic failover on the next provider when sameProvider is set by mistake", async () => {
    const cwd = await tempDir();
    const { paseo, switched, nativeSwitch } = harness({
      cwd,
      model: "gpt-5.4",
      currentModeId: "auto",
      thinkingOptionId: null,
      entries: [codexCatalog, claudeCatalog],
    });
    const state = new ContinuityState();
    const result = await runFailover(
      paseo,
      { ...DEFAULT_SETTINGS, chain: [entry("codex"), entry("claude", "sonnet")] },
      state,
      {
        agent: {
          id: "agent-12345678",
          workspaceId: "ws",
          provider: "codex",
          cwd,
          title: "Keep going",
        },
        turnId: "turn-1",
        timeline,
        reason: "rate_limit",
        evidence: "429",
        sameProvider: true,
        handoff: "inline",
      },
      nativeSwitch,
    );
    expect(result.status).toBe("created");
    expect(switched[0]).toMatchObject({ agentId: "agent-12345678", provider: "claude", model: "sonnet" });
    expect(result.newAgentId).toBe("agent-12345678");
    expect(state.recentFailovers()).toBe(1);
  });

  it("follows an explicit manual target that is a different provider", async () => {
    const cwd = await tempDir();
    const { paseo, switched, nativeSwitch } = harness({
      cwd,
      model: "gpt-5.4",
      currentModeId: "auto",
      thinkingOptionId: null,
      entries: [codexCatalog, claudeCatalog],
    });
    const result = await runFailover(
      paseo,
      { ...DEFAULT_SETTINGS, chain: [entry("codex"), entry("claude", "sonnet")] },
      new ContinuityState(),
      {
        agent: {
          id: "agent-12345678",
          workspaceId: "ws",
          provider: "codex",
          cwd,
          title: "Keep going",
        },
        turnId: null,
        timeline,
        reason: "manual",
        evidence: "",
        targetProvider: "claude",
        handoff: "inline",
      },
      nativeSwitch,
    );
    expect(result.status).toBe("created");
    expect(switched[0]).toMatchObject({ agentId: "agent-12345678", provider: "claude", model: "sonnet" });
  });

  it("allows same-model compact even when the fallback chain is completely empty", async () => {
    const cwd = await tempDir();
    const { paseo, created } = harness({
      cwd,
      model: "gpt-5.4",
      currentModeId: "auto",
      thinkingOptionId: null,
      entries: [codexCatalog],
    });
    const result = await runFailover(paseo, { ...DEFAULT_SETTINGS, chain: [] }, new ContinuityState(), {
      agent: {
        id: "agent-empty-chain",
        workspaceId: "ws",
        provider: "codex/gpt-5.4",
        cwd,
        title: "Empty chain compact",
      },
      turnId: null,
      timeline,
      reason: "manual",
      evidence: "",
      sameProvider: true,
      handoff: "file",
    });
    expect(result.status).toBe("created");
    expect(created).toHaveLength(1);
    expect(created[0]?.config.provider).toBe("codex/gpt-5.4");
  });
});
