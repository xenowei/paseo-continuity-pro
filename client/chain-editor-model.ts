import {
  antigravityQuotaGroup,
  configuredQuotaGroup,
  fallbackTargetKey,
  quotaGroupLabel,
} from "../shared/fallback-target";
import { providerIdOf } from "../shared/labels";
import type { ChainEntry } from "../shared/settings";
import { modelIdOf } from "../shared/usage";

export interface ProviderSnapshotModel {
  id: string;
  label?: string;
  isDefault?: boolean;
  isSelectable?: boolean;
}

export interface ProviderSnapshotMode {
  id: string;
  label?: string;
}

export interface ProviderSnapshotEntry {
  provider: string;
  status: string;
  enabled?: boolean;
  label?: string;
  models?: readonly ProviderSnapshotModel[];
  modes?: readonly ProviderSnapshotMode[];
}

export interface ChainEditorChainItem {
  providerId: string;
  target: string;
  defaultModelId: string | null;
  chainEntry: ChainEntry;
  snapshotEntry: ProviderSnapshotEntry | undefined;
  chainIndex: number;
  label: string;
  isUnknown: boolean;
}

export interface ChainEditorAvailableItem {
  providerId: string;
  label: string;
  showSwitch: boolean;
  availableModels: ProviderSnapshotModel[];
  snapshotEntry: ProviderSnapshotEntry;
}

/** Filters a snapshot entry down to selectable models with non-empty IDs. */
export function selectableModelsOf(entry: ProviderSnapshotEntry | undefined): ProviderSnapshotModel[] {
  return (entry?.models ?? []).filter((model) => model.isSelectable !== false && Boolean(model.id));
}

/** Resolves the default model ID for an entry, honoring legacy Antigravity quota groups when present. */
export function defaultModelFor(
  entry: ProviderSnapshotEntry | undefined,
  legacyGroup: string | null = null,
): string | null {
  const selectable = selectableModelsOf(entry);
  if (legacyGroup) {
    const groupModels = selectable.filter((model) => antigravityQuotaGroup(model.id) === legacyGroup);
    const groupDefault = groupModels.find((model) => model.isDefault) ?? groupModels[0];
    if (groupDefault) return groupDefault.id;
  }
  return selectable.find((model) => model.isDefault)?.id ?? selectable[0]?.id ?? null;
}

/** Builds ordered chain rows and remaining available provider rows uniformly across all providers. */
export function buildChainEditorItems(
  chain: readonly ChainEntry[],
  snapshotEntries: readonly ProviderSnapshotEntry[],
): { chainItems: ChainEditorChainItem[]; availableItems: ChainEditorAvailableItem[] } {
  const entriesByProvider = new Map(
    snapshotEntries.map((entry) => [providerIdOf(entry.provider), entry]),
  );

  const chainItems: ChainEditorChainItem[] = chain.map((chainEntry, chainIndex) => {
    const providerId = providerIdOf(chainEntry.provider);
    const snapshotEntry = entriesByProvider.get(providerId);
    const legacyGroup = configuredQuotaGroup(chainEntry.provider);
    const defaultModelId = defaultModelFor(snapshotEntry, legacyGroup);
    const effectiveModel = chainEntry.model ?? defaultModelId;
    const target = snapshotEntry
      ? fallbackTargetKey(providerId, effectiveModel)
      : fallbackTargetKey(chainEntry.provider, chainEntry.model);
    const baseLabel = snapshotEntry?.label ?? providerId;
    const groupLabel = legacyGroup && !chainEntry.model ? quotaGroupLabel(chainEntry.provider) : null;
    return {
      providerId,
      target,
      defaultModelId,
      chainEntry,
      snapshotEntry,
      chainIndex,
      label: groupLabel ? `${baseLabel} · ${groupLabel}` : baseLabel,
      isUnknown: !snapshotEntry,
    };
  });

  const usedTargets = new Set(chainItems.map((item) => item.target));
  const availableItems: ChainEditorAvailableItem[] = snapshotEntries
    .filter((entry) => entry.enabled !== false && entry.status === "ready")
    .flatMap((entry) => {
      const providerId = providerIdOf(entry.provider);
      const selectable = selectableModelsOf(entry);
      const remainingModels = selectable.filter(
        (model) => !usedTargets.has(fallbackTargetKey(providerId, model.id)),
      );
      const hasEntry = chainItems.some((item) => item.providerId === providerId);
      if (hasEntry && remainingModels.length === 0) return [];
      return [
        {
          providerId,
          label: entry.label ?? entry.provider,
          showSwitch: !hasEntry,
          availableModels: remainingModels,
          snapshotEntry: entry,
        },
      ];
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  return { chainItems, availableItems };
}

/** Lists selectable models for one chain row, excluding models already claimed by sibling rows. */
export function selectableModelsForChainItem(
  item: ChainEditorChainItem,
  chainItems: readonly ChainEditorChainItem[],
): ProviderSnapshotModel[] {
  return selectableModelsOf(item.snapshotEntry).filter((model) => {
    const target = fallbackTargetKey(item.providerId, model.id);
    return !chainItems.some((other) => other.chainIndex !== item.chainIndex && other.target === target);
  });
}

/**
 * Adds a provider (default model when `modelId === null`) or specific model to the chain,
 * pinning any existing unpinned default entry for that provider so targets stay distinct.
 */
export function addModelToChain(
  chain: readonly ChainEntry[],
  chainItems: readonly ChainEditorChainItem[],
  providerId: string,
  modelId: string | null = null,
): ChainEntry[] {
  if (modelId === null) {
    return [...chain, { provider: providerId, model: null, modeId: null, thinkingOptionId: null }];
  }
  const existing = chain.map((entry, index) => {
    if (providerIdOf(entry.provider) !== providerId || entry.model) return entry;
    const embedded = configuredQuotaGroup(entry.provider) ? null : modelIdOf(entry.provider);
    const nextModel = embedded ?? chainItems[index]?.defaultModelId ?? null;
    return nextModel ? { ...entry, provider: providerId, model: nextModel } : entry;
  });
  const targetKey = fallbackTargetKey(providerId, modelId);
  if (existing.some((entry) => fallbackTargetKey(entry.provider, entry.model) === targetKey)) {
    return existing;
  }
  return [...existing, { provider: providerId, model: modelId, modeId: null, thinkingOptionId: null }];
}

/** Updates one chain row's model and normalizes legacy group-scoped provider IDs to the base provider ID. */
export function patchChainModel(
  chain: readonly ChainEntry[],
  index: number,
  providerId: string,
  model: string | null,
  multipleModels: boolean,
  defaultModelId: string | null,
): ChainEntry[] {
  return chain.map((entry, currentIndex) =>
    currentIndex === index
      ? {
          ...entry,
          provider: providerId,
          model: model ?? (multipleModels ? defaultModelId : null),
        }
      : entry,
  );
}
