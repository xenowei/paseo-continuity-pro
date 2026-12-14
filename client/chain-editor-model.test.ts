import { describe, expect, it } from "vitest";
import type { ChainEntry } from "../shared/settings";
import {
  addModelToChain,
  buildChainEditorItems,
  patchChainModel,
  selectableModelsForChainItem,
  type ProviderSnapshotEntry,
} from "./chain-editor-model";

const entry = (provider: string, model: string | null = null): ChainEntry => ({
  provider,
  model,
  modeId: null,
  thinkingOptionId: null,
});

const antigravitySnapshot: ProviderSnapshotEntry = {
  provider: "antigravity",
  label: "Antigravity",
  enabled: true,
  status: "ready",
  models: [
    { id: "gemini-4-neon", label: "Gemini 4 Neon", isDefault: true, isSelectable: true },
    { id: "gemini-4-carbon", label: "Gemini 4 Carbon", isSelectable: true },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", isSelectable: true },
    { id: "internal-hidden", label: "Hidden", isSelectable: false },
  ],
};

const claudeSnapshot: ProviderSnapshotEntry = {
  provider: "claude",
  label: "Claude",
  enabled: true,
  status: "ready",
  models: [
    { id: "claude-opus-5-5", label: "Opus 5.5", isDefault: true, isSelectable: true },
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5", isSelectable: true },
  ],
};

const codexSnapshot: ProviderSnapshotEntry = {
  provider: "codex",
  label: "Codex",
  enabled: true,
  status: "ready",
  models: [
    { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", isDefault: true, isSelectable: true },
    { id: "gpt-6-luna", label: "GPT-6-Luna", isSelectable: true },
  ],
};

const opencodeSnapshot: ProviderSnapshotEntry = {
  provider: "opencode",
  label: "OpenCode",
  enabled: true,
  status: "ready",
  models: [
    { id: "opencode/big-pickle", label: "Big Pickle", isDefault: true, isSelectable: true },
    { id: "magpie/auto/gemini-4-neon", label: "Gemini 4 Neon", isSelectable: true },
  ],
};

const customSnapshot: ProviderSnapshotEntry = {
  provider: "my-custom",
  label: "Custom Provider",
  enabled: true,
  status: "ready",
  models: [
    { id: "custom-a", label: "Custom A", isDefault: true, isSelectable: true },
    { id: "custom-b", label: "Custom B", isSelectable: true },
  ],
};

describe("chain-editor-model", () => {
  it("supports adding models uniformly across Antigravity, Claude, Codex, OpenCode, and custom providers", () => {
    const snapshots = [antigravitySnapshot, claudeSnapshot, codexSnapshot, opencodeSnapshot, customSnapshot];
    const { chainItems, availableItems } = buildChainEditorItems([], snapshots);
    expect(chainItems).toEqual([]);
    expect(availableItems.map((item) => item.providerId)).toEqual([
      "antigravity",
      "claude",
      "codex",
      "my-custom",
      "opencode",
    ]);
    for (const item of availableItems) {
      expect(item.showSwitch).toBe(true);
      expect(item.availableModels.length).toBeGreaterThan(1);
    }
    expect(availableItems[0]?.availableModels.map((m) => m.id)).toEqual([
      "gemini-4-neon",
      "gemini-4-carbon",
      "claude-opus-5-5",
    ]);

    const directAdded = addModelToChain([], chainItems, "antigravity", "claude-opus-5-5");
    expect(directAdded).toEqual([entry("antigravity", "claude-opus-5-5")]);
  });

  it("pins existing default entries (including legacy Antigravity group entries) and avoids duplicates", () => {
    const snapshots = [antigravitySnapshot, claudeSnapshot];
    const initialChain = [entry("claude"), entry("antigravity/claude-gpt")];
    const initialView = buildChainEditorItems(initialChain, snapshots);

    expect(initialView.chainItems[1]).toMatchObject({
      providerId: "antigravity",
      defaultModelId: "claude-opus-5-5",
      target: "antigravity/claude-opus-5-5",
      label: "Antigravity · Claude / GPT",
    });

    const withSecondClaude = addModelToChain(initialChain, initialView.chainItems, "claude", "claude-sonnet-5-5");
    expect(withSecondClaude).toEqual([
      entry("claude", "claude-opus-5-5"),
      entry("antigravity/claude-gpt"),
      entry("claude", "claude-sonnet-5-5"),
    ]);

    // Picking the already-pinned default model does not duplicate the entry.
    const dupCheck = addModelToChain(initialChain, initialView.chainItems, "claude", "claude-opus-5-5");
    expect(dupCheck).toEqual([
      entry("claude", "claude-opus-5-5"),
      entry("antigravity/claude-gpt"),
    ]);

    const viewAfterClaude = buildChainEditorItems(withSecondClaude, snapshots);
    const withSecondAntigravity = addModelToChain(
      withSecondClaude,
      viewAfterClaude.chainItems,
      "antigravity",
      "gemini-4-neon",
    );
    expect(withSecondAntigravity).toEqual([
      entry("claude", "claude-opus-5-5"),
      entry("antigravity", "claude-opus-5-5"),
      entry("claude", "claude-sonnet-5-5"),
      entry("antigravity", "gemini-4-neon"),
    ]);
  });

  it("excludes used models from availableItems and sibling rows, and restores them when removed", () => {
    const snapshots = [claudeSnapshot];
    const oneModel = [entry("claude", "claude-opus-5-5")];
    const viewOne = buildChainEditorItems(oneModel, snapshots);
    expect(viewOne.availableItems).toHaveLength(1);
    expect(viewOne.availableItems[0]?.showSwitch).toBe(false);
    expect(viewOne.availableItems[0]?.availableModels.map((m) => m.id)).toEqual(["claude-sonnet-5-5"]);

    const allModels = [entry("claude", "claude-opus-5-5"), entry("claude", "claude-sonnet-5-5")];
    const viewAll = buildChainEditorItems(allModels, snapshots);
    expect(viewAll.availableItems).toEqual([]);
    expect(selectableModelsForChainItem(viewAll.chainItems[0]!, viewAll.chainItems).map((m) => m.id)).toEqual([
      "claude-opus-5-5",
    ]);
    expect(selectableModelsForChainItem(viewAll.chainItems[1]!, viewAll.chainItems).map((m) => m.id)).toEqual([
      "claude-sonnet-5-5",
    ]);

    const afterRemoval = allModels.filter((_, idx) => idx !== 1);
    const viewAfterRemoval = buildChainEditorItems(afterRemoval, snapshots);
    expect(viewAfterRemoval.availableItems).toHaveLength(1);
    expect(viewAfterRemoval.availableItems[0]?.availableModels.map((m) => m.id)).toEqual(["claude-sonnet-5-5"]);
  });

  it("normalizes legacy Antigravity group provider IDs when changing models via patchChainModel", () => {
    const snapshots = [antigravitySnapshot];
    const chain = [entry("antigravity/gemini")];
    const { chainItems } = buildChainEditorItems(chain, snapshots);
    const item = chainItems[0]!;
    expect(selectableModelsForChainItem(item, chainItems).map((m) => m.id)).toEqual([
      "gemini-4-neon",
      "gemini-4-carbon",
      "claude-opus-5-5",
    ]);

    const patched = patchChainModel(chain, 0, item.providerId, "claude-opus-5-5", false, item.defaultModelId);
    expect(patched).toEqual([entry("antigravity", "claude-opus-5-5")]);

    const multiChain = [entry("antigravity", "gemini-4-neon"), entry("antigravity", "gemini-4-carbon")];
    const cleared = patchChainModel(multiChain, 0, "antigravity", null, true, "gemini-4-neon");
    expect(cleared[0]?.model).toBe("gemini-4-neon");
  });
});
