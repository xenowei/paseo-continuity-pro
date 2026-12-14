import { providerIdOf } from "./labels";
import { modelFamilyMatches, modelIdOf } from "./usage";

export const ANTIGRAVITY_QUOTA_GROUPS = ["gemini", "claude-gpt"] as const;

export function isAntigravity(provider: string): boolean {
  const id = providerIdOf(provider);
  return id === "antigravity" || id === "antigravity-cli";
}

export function antigravityQuotaGroup(model?: string | null) {
  if (!model) return null;
  if (modelFamilyMatches(model, "gemini")) return "gemini";
  if (modelFamilyMatches(model, "claude") || modelFamilyMatches(model, "gpt")) return "claude-gpt";
  return null;
}

/** Explicit group on a chain entry, independent of its optional model override. */
export function configuredQuotaGroup(provider: string) {
  if (!isAntigravity(provider)) return null;
  const suffix = modelIdOf(provider);
  return ANTIGRAVITY_QUOTA_GROUPS.find((group) => group === suffix) ?? null;
}

export function fallbackTargetKey(provider: string, model?: string | null): string {
  const id = providerIdOf(provider);
  const selected = modelIdOf(provider, model);
  return selected ? `${id}/${selected}` : id;
}

/** Groups Antigravity targets by shared quota bucket while cooling other providers per model. */
export function cooldownKey(provider: string, model?: string | null): string {
  const id = providerIdOf(provider);
  const selected = modelIdOf(provider, model);
  if (isAntigravity(id)) {
    const group = configuredQuotaGroup(provider) ?? antigravityQuotaGroup(selected);
    if (group) return `${id}/${group}`;
  }
  return selected ? `${id}/${selected}` : id;
}

/**
 * With an unknown model, conservatively treat the whole provider as current.
 * Legacy unpinned Antigravity group entries (e.g. "antigravity/gemini") also match models in that group.
 */
export function isCurrentFallbackTarget(current: string, candidate: string): boolean {
  if (current === candidate || current === providerIdOf(candidate) || candidate === providerIdOf(current)) {
    return true;
  }
  if (providerIdOf(current) !== providerIdOf(candidate)) return false;
  const currentGroup = configuredQuotaGroup(current);
  const candidateGroup = configuredQuotaGroup(candidate);
  if (currentGroup && antigravityQuotaGroup(modelIdOf(candidate)) === currentGroup) return true;
  if (candidateGroup && antigravityQuotaGroup(modelIdOf(current)) === candidateGroup) return true;
  return false;
}

export function quotaGroupLabel(target: string): string | null {
  const group = configuredQuotaGroup(target);
  if (group === "gemini") return "Gemini";
  if (group === "claude-gpt") return "Claude / GPT";
  return null;
}
