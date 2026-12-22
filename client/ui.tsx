import type { PluginTheme } from "@amble/plugin";
import { Icon } from "@amble/plugin/client/react-native";
import { Pressable, Text, StyleSheet, View } from "react-native";
import type { ReactNode } from "react";

export function styles(theme: PluginTheme) {
  const c = theme.colors;
  return StyleSheet.create({
    root: { flex: 1, minWidth: 0, backgroundColor: c.surface0 },
    split: { flex: 1, minWidth: 0, flexDirection: "row" },
    sidebar: {
      width: 224,
      backgroundColor: c.surface1,
      borderRightWidth: 1,
      borderColor: c.border,
      padding: 16,
      gap: 24,
    },
    list: { width: 304, borderRightWidth: 1, borderColor: c.border, backgroundColor: c.surface0 },
    fill: { flex: 1, minWidth: 0 },
    row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
    toolbar: { padding: 16, borderBottomWidth: 1, borderColor: c.border, gap: 12 },
    content: { padding: 24, gap: 16, flexGrow: 1 },
    editorContent: {
      padding: 24,
      gap: 16,
      width: "100%",
      maxWidth: 800,
      alignSelf: "center",
      flexGrow: 1,
    },
    heading: { color: c.foreground, fontSize: 24, lineHeight: 32, fontWeight: "600" },
    title: { color: c.foreground, fontSize: 14, lineHeight: 20, fontWeight: "600" },
    text: { color: c.foreground, fontSize: 14, lineHeight: 24 },
    body: { color: c.foreground, fontSize: 16, lineHeight: 28 },
    muted: { color: c.foregroundMuted, fontSize: 12, lineHeight: 20 },
    section: {
      color: c.foregroundMuted,
      fontSize: 12,
      lineHeight: 20,
      paddingHorizontal: 16,
      paddingTop: 24,
      paddingBottom: 8,
    },
    error: { color: c.statusDanger, fontSize: 14, lineHeight: 20 },
    notice: { padding: 16, gap: 8, borderBottomWidth: 1, borderColor: c.border },
    selected: { backgroundColor: c.surface2 },
    noteRow: { padding: 16, gap: 4, borderBottomWidth: 1, borderColor: c.border, minHeight: 104 },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 8,
      backgroundColor: c.surface1,
      color: c.foreground,
      padding: 12,
      minHeight: 44,
      fontSize: 14,
    },
    titleInput: {
      color: c.foreground,
      fontSize: 24,
      lineHeight: 32,
      fontWeight: "600",
      padding: 0,
      minHeight: 44,
    },
    editor: {
      color: c.foreground,
      fontSize: 16,
      lineHeight: 28,
      padding: 0,
      minHeight: 320,
      textAlignVertical: "top",
      flex: 1,
    },
    button: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 8,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-start",
      gap: 8,
      maxWidth: "100%",
    },
    primary: { backgroundColor: c.accent },
    buttonText: { color: c.foreground, fontSize: 14, lineHeight: 20, flexShrink: 1 },
    primaryText: { color: c.accentForeground, fontSize: 14, lineHeight: 20 },
    disabled: { opacity: 0.5 },
    code: {
      backgroundColor: c.surface2,
      color: c.foreground,
      fontFamily: "monospace",
      fontSize: 14,
      lineHeight: 24,
      padding: 12,
      borderRadius: 8,
    },
    empty: { flex: 1, justifyContent: "center", alignItems: "center", padding: 32, gap: 12 },
  });
}
export type Styles = ReturnType<typeof styles>;
export function Button({
  label,
  icon,
  onPress,
  s,
  theme,
  primary = false,
  disabled = false,
  selected = false,
  iconOnly = false,
}: {
  label: string;
  icon?: string;
  onPress(): void;
  s: Styles;
  theme: PluginTheme;
  primary?: boolean;
  disabled?: boolean;
  selected?: boolean;
  iconOnly?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        selected && s.selected,
        primary && s.primary,
        (disabled || pressed) && s.disabled,
      ]}
    >
      {icon && (
        <Icon
          name={icon}
          size={16}
          color={primary ? theme.colors.accentForeground : theme.colors.foregroundMuted}
        />
      )}
      {!iconOnly && (
        <Text numberOfLines={2} style={primary ? s.primaryText : s.buttonText}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}
export function NoteRow({
  children,
  label,
  selected,
  onPress,
  s,
}: {
  children: ReactNode;
  label: string;
  selected: boolean;
  onPress(): void;
  s: Styles;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [s.noteRow, (selected || pressed) && s.selected]}
    >
      {children}
    </Pressable>
  );
}
export function Empty({
  title,
  detail,
  children,
  s,
}: {
  title: string;
  detail?: string;
  children?: ReactNode;
  s: Styles;
}) {
  return (
    <View style={s.empty}>
      <Text style={s.title}>{title}</Text>
      {detail && <Text style={s.muted}>{detail}</Text>}
      {children}
    </View>
  );
}
