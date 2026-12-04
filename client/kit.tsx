import type { PluginTheme } from "@getpaseo/plugin";
import { defineTranslations, useRpc, useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { completePathRpc } from "../shared/contracts";
import { usePluginState, usePluginStateSync } from "./data";
import { type Lang, resolveLang, type Translate, translator } from "./i18n";

type Colors = PluginTheme["colors"];

export interface Kit {
  colors: Colors;
  compact: boolean;
  lang: Lang;
  t: Translate;
  home: string;
}

const hostMessages = defineTranslations({
  resources: { en: { name: "Skill Library" } },
});

const KitContext = createContext<Kit | null>(null);
let lastKit: Kit | null = null;

export function KitProvider({
  theme,
  compact,
  children,
}: {
  theme: PluginTheme;
  compact: boolean;
  children: ReactNode;
}) {
  usePluginStateSync();
  const state = usePluginState();
  const { locale } = useTranslation(hostMessages);
  const lang = resolveLang(state.data?.config.language, locale);
  const home = state.data?.home ?? "";
  const value = useMemo<Kit>(
    () => ({ colors: theme.colors, compact, lang, t: translator(lang), home }),
    [theme, compact, lang, home],
  );
  lastKit = value;
  return <KitContext.Provider value={value}>{children}</KitContext.Provider>;
}

export function useKit(): Kit {
  const kit = useContext(KitContext) ?? lastKit;
  if (!kit) throw new Error("KitProvider is missing");
  return kit;
}

export function Sheet({
  title,
  icon,
  open,
  scrollable = true,
  onClose,
  children,
}: {
  title: string;
  icon?: string;
  open: boolean;
  scrollable?: boolean;
  onClose(): void;
  children: ReactNode;
}) {
  const kit = useKit();
  return (
    <Modal
      title={title}
      icon={icon ? <Icon name={icon} size={18} color={kit.colors.foreground} /> : undefined}
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Modal.Content scrollable={scrollable}>
        <KitContext.Provider value={kit}>{children}</KitContext.Provider>
      </Modal.Content>
    </Modal>
  );
}

export const MONO = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
});

export function Wash({ color, opacity }: { color: string; opacity: number }) {
  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: color, opacity, zIndex: -1, pointerEvents: "none" },
      ]}
    />
  );
}

type Tone = "default" | "primary" | "danger";

export function Button({
  label,
  icon,
  tone = "default",
  disabled,
  onPress,
}: {
  label: string;
  icon?: string;
  tone?: Tone;
  disabled?: boolean;
  onPress(): void;
}) {
  const { colors } = useKit();
  const primary = tone === "primary";
  const fg = primary
    ? colors.accentForeground
    : tone === "danger"
      ? colors.statusDanger
      : colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        height: 30,
        paddingHorizontal: 10,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: primary ? colors.accent : colors.border,
        backgroundColor: primary ? colors.accent : pressed ? colors.surface2 : colors.surface1,
        opacity: disabled ? 0.5 : pressed && primary ? 0.85 : 1,
      })}
    >
      {icon ? <Icon name={icon} size={14} color={fg} /> : null}
      <Text numberOfLines={1} style={{ color: fg, fontSize: 13, fontWeight: "500" }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function IconButton({
  icon,
  label,
  disabled,
  color,
  onPress,
}: {
  icon: string;
  label: string;
  disabled?: boolean;
  color?: string;
  onPress(): void;
}) {
  const { colors } = useKit();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        width: 30,
        height: 30,
        borderRadius: 7,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? colors.surface2 : "transparent",
        opacity: disabled ? 0.45 : 1,
      })}
    >
      <Icon name={icon} size={16} color={color ?? colors.foregroundMuted} />
    </Pressable>
  );
}

export type BadgeTone = "muted" | "info" | "success" | "warning" | "danger";

export function Badge({
  label,
  icon,
  tone = "muted",
}: {
  label: string;
  icon?: string;
  tone?: BadgeTone;
}) {
  const { colors } = useKit();
  const accent =
    tone === "success"
      ? colors.statusSuccess
      : tone === "warning"
        ? colors.statusWarning
        : tone === "danger"
          ? colors.statusDanger
          : tone === "info"
            ? colors.accent
            : colors.foregroundMuted;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 8,
        height: 22,
        borderRadius: 11,
        borderWidth: 1,
        borderColor: colors.border,
        overflow: "hidden",
      }}
    >
      <Wash color={tone === "muted" ? colors.surface2 : accent} opacity={tone === "muted" ? 0.9 : 0.14} />
      {icon ? <Icon name={icon} size={11} color={accent} /> : null}
      <Text numberOfLines={1} style={{ color: accent, fontSize: 11, fontWeight: "600" }}>
        {label}
      </Text>
    </View>
  );
}

export function Banner({
  tone = "info",
  icon,
  text,
  action,
}: {
  tone?: "info" | "warning" | "danger" | "success";
  icon: string;
  text: string;
  action?: ReactNode;
}) {
  const { colors } = useKit();
  const accent =
    tone === "danger"
      ? colors.statusDanger
      : tone === "warning"
        ? colors.statusWarning
        : tone === "success"
          ? colors.statusSuccess
          : colors.accent;
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: accent,
        overflow: "hidden",
      }}
    >
      <Wash color={accent} opacity={0.12} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 180 }}>
        <Icon name={icon} size={16} color={accent} />
        <Text style={{ color: colors.foreground, fontSize: 13, flex: 1 }}>{text}</Text>
      </View>
      {action}
    </View>
  );
}

export function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress(): void;
}) {
  const { colors } = useKit();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        height: 26,
        paddingHorizontal: 10,
        borderRadius: 13,
        borderWidth: 1,
        borderColor: active ? colors.accent : colors.border,
        backgroundColor: active ? colors.surface2 : colors.surface1,
      }}
    >
      {active ? <Icon name="Check" size={12} color={colors.accent} /> : null}
      <Text
        numberOfLines={1}
        style={{
          color: active ? colors.foreground : colors.foregroundMuted,
          fontSize: 12,
          fontWeight: active ? "600" : "500",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon: string;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  const { colors } = useKit();
  return (
    <View
      style={{
        alignItems: "center",
        justifyContent: "center",
        padding: 28,
        gap: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <Icon name={icon} size={26} color={colors.foregroundMuted} />
      <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: "600", textAlign: "center" }}>
        {title}
      </Text>
      {hint ? (
        <Text
          style={{
            color: colors.foregroundMuted,
            fontSize: 13,
            textAlign: "center",
            maxWidth: 420,
          }}
        >
          {hint}
        </Text>
      ) : null}
      {action ? <View style={{ marginTop: 4 }}>{action}</View> : null}
    </View>
  );
}

export function PathInput({
  value,
  onChangeText,
  placeholder,
  disabled,
}: {
  value: string;
  onChangeText(next: string): void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const { colors } = useKit();
  const completePath = useRpc(completePathRpc);
  const [focused, setFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  useEffect(() => {
    if (!focused || disabled) return;
    const trimmed = value.trim();
    if (!trimmed) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const handle = setTimeout(() => {
      void completePath({ path: trimmed })
        .then((res) => {
          if (!cancelled) {
            setSuggestions(res.dirs.filter((dir) => dir !== trimmed).slice(0, 6));
          }
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [value, focused, disabled, completePath]);

  return (
    <View style={{ gap: 6 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          borderRadius: 8,
          borderWidth: 1,
          borderColor: focused ? colors.accent : colors.border,
          backgroundColor: colors.surface2,
          paddingHorizontal: 10,
          minHeight: 36,
          gap: 8,
        }}
      >
        <Icon name="FolderOpen" size={14} color={colors.foregroundMuted} />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setTimeout(() => setFocused(false), 160);
          }}
          editable={!disabled}
          placeholder={placeholder}
          placeholderTextColor={colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={{
            flex: 1,
            color: colors.foreground,
            fontSize: 13,
            fontFamily: MONO,
            paddingVertical: 6,
          }}
        />
        {value && !disabled ? (
          <IconButton icon="X" label="Clear" onPress={() => onChangeText("")} />
        ) : null}
      </View>

      {focused && suggestions.length > 0 ? (
        <View
          style={{
            borderRadius: 8,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            overflow: "hidden",
          }}
        >
          {suggestions.map((dir, index) => (
            <Pressable
              key={dir}
              accessibilityRole="button"
              onPress={() => {
                onChangeText(dir);
                setSuggestions([]);
              }}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingHorizontal: 10,
                paddingVertical: 7,
                borderTopWidth: index > 0 ? 1 : 0,
                borderTopColor: colors.border,
                backgroundColor: pressed ? colors.surface2 : "transparent",
              })}
            >
              <Icon name="FolderOpen" size={13} color={colors.foregroundMuted} />
              <Text
                numberOfLines={1}
                style={{ color: colors.foreground, fontSize: 12, fontFamily: MONO, flex: 1 }}
              >
                {dir}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function formatInstalls(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

export function shortSha(sha: string | null | undefined): string {
  if (!sha) return "—";
  return sha.slice(0, 7);
}

export function tildify(path: string, home: string): string {
  if (!home || !path) return path;
  const normHome = home.replace(/[\\/]+$/, "");
  if (path === normHome) return "~";
  if (path.startsWith(`${normHome}/`) || path.startsWith(`${normHome}\\`)) {
    return `~/${path.slice(normHome.length + 1).replace(/\\/g, "/")}`;
  }
  return path;
}

export function formatRelativeTime(iso: string | null | undefined, t: Translate): string {
  if (!iso) return t("common.never");
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return t("common.never");
  const diffMin = Math.round((Date.now() - ms) / 60_000);
  if (diffMin <= 0) return t("common.justNow");
  if (diffMin < 60) return t("common.minutesAgo", { count: diffMin });
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return t("common.hoursAgo", { count: diffHours });
  return t("common.daysAgo", { count: Math.round(diffHours / 24) });
}

export function formatFutureTime(iso: string | null | undefined, t: Translate): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffMin = Math.max(1, Math.round((ms - Date.now()) / 60_000));
  if (diffMin < 60) return t("common.inMinutes", { count: diffMin });
  return t("common.inHours", { count: Math.round(diffMin / 60) });
}
