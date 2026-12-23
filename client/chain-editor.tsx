import React, { useMemo } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { usePaseo } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import type { ChainEntry } from "../shared/settings";
import { t } from "../shared/i18n";
import { providerBadge, providerIdOf } from "../shared/labels";
import {
  addModelToChain,
  buildChainEditorItems,
  patchChainModel,
  selectableModelsForChainItem,
  type ProviderSnapshotEntry,
} from "./chain-editor-model";
import { providerSnapshotEntries } from "../shared/provider-snapshot";
import { Dropdown } from "./dropdown";
import { useLocale } from "./locale-store";

interface ChainEditorProps {
  chain: ChainEntry[];
  onChainChange: (chain: ChainEntry[]) => void;
  theme: PluginTheme;
  compact?: boolean;
}

export function ChainEditor({ chain, onChainChange, theme, compact = false }: ChainEditorProps) {
  const paseo = usePaseo();
  const locale = useLocale();

  const { data: snapshotResult, isLoading, error } = useQuery({
    queryKey: ["continuity-pro-providers-snapshot"],
    queryFn: async () => await paseo.providers.snapshot(),
  });

  const { chainItems, availableItems } = useMemo(
    () => buildChainEditorItems(chain, providerSnapshotEntries(snapshotResult) as readonly ProviderSnapshotEntry[]),
    [chain, snapshotResult],
  );

  const handleRemove = (index: number) => {
    onChainChange(chain.filter((_, i) => i !== index));
  };

  const handleMoveUp = (index: number) => {
    if (index <= 0) return;
    const newChain = [...chain];
    [newChain[index - 1], newChain[index]] = [newChain[index], newChain[index - 1]];
    onChainChange(newChain);
  };

  const handleMoveDown = (index: number) => {
    if (index >= chain.length - 1) return;
    const newChain = [...chain];
    [newChain[index + 1], newChain[index]] = [newChain[index], newChain[index + 1]];
    onChainChange(newChain);
  };

  const handlePatch = (index: number, patch: Partial<ChainEntry>) => {
    const newChain = [...chain];
    newChain[index] = { ...newChain[index]!, ...patch };
    onChainChange(newChain);
  };

  if (isLoading) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.surface1 }]}>
        <ActivityIndicator color={theme.colors.accent} />
        <Text style={{ color: theme.colors.foregroundMuted, marginTop: 8 }}>{t(locale, "chainEditor.loading")}</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.surface1 }]}>
        <Text style={{ color: theme.colors.statusDanger }}>{t(locale, "chainEditor.loadError")}</Text>
      </View>
    );
  }

  const isEmpty = chainItems.length === 0 && availableItems.length === 0;

  return (
    <View style={styles.container}>
      {chain.length < 2 && (
        <View style={styles.warningBox}>
          <Text style={{ color: theme.colors.statusWarning, fontSize: 13 }}>
            {t(locale, "chainEditor.shortWarning")}
          </Text>
        </View>
      )}

      <View style={[styles.list, { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border }]}>
        {isEmpty ? (
          <Text style={{ color: theme.colors.foregroundMuted, padding: 16, textAlign: "center" }}>
            {t(locale, "chainEditor.empty")}
          </Text>
        ) : (
          <>
            {chainItems.map((item, i) => {
              const isLastRow = i === chainItems.length - 1 && availableItems.length === 0;
              const isFirstChecked = item.chainIndex === 0;
              const isLastChecked = item.chainIndex === chain.length - 1;
              const models = selectableModelsForChainItem(item, chainItems);
              const multipleModels =
                chain.filter((entry) => providerIdOf(entry.provider) === item.providerId).length > 1;
              const modes = item.snapshotEntry?.modes ?? [];
              const badge = providerBadge(item.providerId, item.chainEntry.model);

              const showModelDropdown = models.length > 1 || Boolean(item.chainEntry.model);
              const showModeDropdown = modes.length > 1;
              const orderControls = (
                <View style={[styles.orderControls, compact && styles.orderControlsCompact]}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={isFirstChecked}
                    hitSlop={compact ? 4 : 0}
                    onPress={() => handleMoveUp(item.chainIndex)}
                    style={[
                      styles.iconBtn,
                      compact && styles.iconBtnCompact,
                      { backgroundColor: isFirstChecked ? "transparent" : theme.colors.surface2 },
                    ]}
                  >
                    <Text
                      style={{
                        color: isFirstChecked ? theme.colors.foregroundMuted : theme.colors.foreground,
                      }}
                    >
                      ↑
                    </Text>
                  </Pressable>

                  <Pressable
                    accessibilityRole="button"
                    disabled={isLastChecked}
                    hitSlop={compact ? 4 : 0}
                    onPress={() => handleMoveDown(item.chainIndex)}
                    style={[
                      styles.iconBtn,
                      compact && styles.iconBtnCompact,
                      { backgroundColor: isLastChecked ? "transparent" : theme.colors.surface2 },
                    ]}
                  >
                    <Text
                      style={{
                        color: isLastChecked ? theme.colors.foregroundMuted : theme.colors.foreground,
                      }}
                    >
                      ↓
                    </Text>
                  </Pressable>
                </View>
              );

              return (
                <View
                  key={`chain-${item.chainIndex}-${item.target}`}
                  style={[
                    styles.row,
                    { borderBottomColor: theme.colors.border },
                    isLastRow && { borderBottomWidth: 0 },
                  ]}
                >
                  <View style={styles.mainContent}>
                    <Switch
                      value
                      onValueChange={() => handleRemove(item.chainIndex)}
                      trackColor={{ true: theme.colors.accent, false: theme.colors.surface2 }}
                    />

                    <View style={styles.labelContainer}>
                      <Text
                        style={{
                          color: item.isUnknown ? theme.colors.statusWarning : theme.colors.foreground,
                          fontWeight: "500",
                        }}
                      >
                        {badge.badge} {item.label}
                      </Text>
                      {item.isUnknown && (
                        <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>
                          {t(locale, "chainEditor.unknownProvider")}
                        </Text>
                      )}
                    </View>

                    {compact ? orderControls : null}
                  </View>

                  {!compact || showModelDropdown || showModeDropdown ? (
                    <View style={compact ? styles.actionsContentCompact : styles.actionsContent}>
                      {showModelDropdown && (
                        <Dropdown
                          theme={theme}
                          locale={locale}
                          compact={compact}
                          fullWidth={compact}
                          fallbackLabel={t(locale, "common.defaultModel")}
                          value={
                            multipleModels
                              ? (item.chainEntry.model ?? item.defaultModelId)
                              : (item.chainEntry.model ?? null)
                          }
                          options={[
                            ...(multipleModels ? [] : [{ value: null, label: t(locale, "common.defaultModel") }]),
                            ...models.map((model) => ({ value: model.id, label: model.label ?? model.id })),
                          ]}
                          onChange={(model) =>
                            onChainChange(
                              patchChainModel(
                                chain,
                                item.chainIndex,
                                item.providerId,
                                model,
                                multipleModels,
                                item.defaultModelId,
                              ),
                            )
                          }
                        />
                      )}

                      {showModeDropdown && (
                        <Dropdown
                          theme={theme}
                          locale={locale}
                          compact={compact}
                          fullWidth={compact}
                          fallbackLabel={t(locale, "common.defaultMode")}
                          value={item.chainEntry.modeId ?? null}
                          options={[
                            { value: null, label: t(locale, "common.defaultMode") },
                            ...modes.map((mode) => ({ value: mode.id, label: mode.label ?? mode.id })),
                          ]}
                          onChange={(modeId) => handlePatch(item.chainIndex, { modeId })}
                        />
                      )}

                      {!compact ? orderControls : null}
                    </View>
                  ) : null}
                </View>
              );
            })}

            {availableItems.map((item, j) => {
              const isLastRow = j === availableItems.length - 1;
              const badge = providerBadge(item.providerId);

              return (
                <View
                  key={`available-${item.providerId}`}
                  style={[
                    styles.row,
                    { borderBottomColor: theme.colors.border },
                    isLastRow && { borderBottomWidth: 0 },
                  ]}
                >
                  <View style={styles.mainContent}>
                    {item.showSwitch && (
                      <Switch
                        value={false}
                        onValueChange={() =>
                          onChainChange(addModelToChain(chain, chainItems, item.providerId, null))
                        }
                        trackColor={{ true: theme.colors.accent, false: theme.colors.surface2 }}
                      />
                    )}

                    <View style={styles.labelContainer}>
                      <Text style={{ color: theme.colors.foreground, fontWeight: "500" }}>
                        {badge.badge} {item.label}
                      </Text>
                    </View>
                  </View>

                  {item.availableModels.length > 0 && (
                    <Dropdown
                      theme={theme}
                      locale={locale}
                      compact={compact}
                      fullWidth={compact}
                      fallbackLabel={t(locale, "chainEditor.addModel")}
                      value={null}
                      options={item.availableModels.map((model) => ({
                        value: model.id,
                        label: model.label ?? model.id,
                      }))}
                      onChange={(model) => {
                        if (model) {
                          onChainChange(addModelToChain(chain, chainItems, item.providerId, model));
                        }
                      }}
                    />
                  )}
                </View>
              );
            })}
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    gap: 12,
  },
  center: {
    padding: 24,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },
  warningBox: {
    padding: 8,
  },
  list: {
    borderWidth: 1,
    borderRadius: 8,
  },
  row: {
    padding: 12,
    borderBottomWidth: 1,
    flexDirection: "column",
    gap: 8,
  },
  mainContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  labelContainer: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
  },
  actionsContent: {
    flexDirection: "row",
    alignItems: "flex-start",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    maxWidth: "100%",
    gap: 8,
    paddingLeft: 44, // Align with text past the switch
  },
  actionsContentCompact: {
    flexDirection: "column",
    alignItems: "stretch",
    width: "100%",
    gap: 8,
  },
  orderControls: {
    flexDirection: "row",
    gap: 4,
    marginLeft: 8,
    flexShrink: 0,
  },
  orderControlsCompact: {
    gap: 6,
    marginLeft: 0,
  },
  iconBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
  },
  iconBtnCompact: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
});
