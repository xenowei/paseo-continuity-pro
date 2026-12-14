import React, { useMemo, useState } from "react";
import { ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { t, type Locale } from "../shared/i18n";
import { useLocale } from "./locale-store";

export interface DropdownOption {
  value: string | null;
  label: string;
}

interface DropdownProps {
  options: readonly DropdownOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  theme: PluginTheme;
  /** Shown when `value` matches no option. */
  fallbackLabel?: string;
  locale?: Locale;
  compact?: boolean;
  fullWidth?: boolean;
}

/** Inline dropdown; shows a filter box once the list is long enough to need one. */
export function Dropdown({
  options,
  value,
  onChange,
  theme,
  fallbackLabel,
  locale: localeProp,
  compact = false,
  fullWidth = false,
}: DropdownProps) {
  const activeLocale = useLocale();
  const locale = localeProp ?? activeLocale;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const current = options.find((option) => option.value === value)?.label ?? value ?? fallbackLabel ?? t(locale, "common.default");
  const searchable = options.length > 8;

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter(
      (option) => option.label.toLowerCase().includes(needle) || option.value?.toLowerCase().includes(needle),
    );
  }, [options, query]);

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  return (
    <View
      style={{
        minWidth: fullWidth ? 0 : compact ? 132 : 160,
        width: fullWidth ? "100%" : undefined,
        maxWidth: "100%",
        flexShrink: 1,
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => (open ? close() : setOpen(true))}
        style={{
          minHeight: compact ? 40 : undefined,
          paddingHorizontal: 12,
          paddingVertical: compact ? 9 : 6,
          borderRadius: 6,
          backgroundColor: theme.colors.surface2,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <Text
          style={{ color: theme.colors.foreground, fontSize: compact ? 13 : 12, flexShrink: 1 }}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {current}
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: compact ? 13 : 12 }}>{open ? "▴" : "▾"}</Text>
      </Pressable>
      {open ? (
        <View
          style={{
            marginTop: 4,
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: 6,
            backgroundColor: theme.colors.surface1,
          }}
        >
          {searchable ? (
            <TextInput
              autoFocus={!compact}
              value={query}
              onChangeText={setQuery}
              placeholder={t(locale, "common.filterOptions", { count: options.length })}
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                color: theme.colors.foreground,
                fontSize: compact ? 14 : 12,
                paddingHorizontal: 10,
                paddingVertical: compact ? 10 : 8,
              }}
            />
          ) : null}
          <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {visible.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: compact ? 13 : 12, padding: 10 }}>
                {t(locale, "common.noMatches")}
              </Text>
            ) : (
              visible.map((option) => (
                <Pressable
                  key={option.value ?? "__default"}
                  onPress={() => {
                    onChange(option.value);
                    close();
                  }}
                  style={{
                    minHeight: compact ? 40 : undefined,
                    paddingHorizontal: compact ? 12 : 8,
                    paddingVertical: compact ? 10 : 8,
                    justifyContent: "center",
                    backgroundColor: option.value === value ? theme.colors.surface2 : "transparent",
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: compact ? 13 : 12 }}>{option.label}</Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}
