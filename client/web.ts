import { Platform } from "react-native";

// Only web needs DOM events. Native editing uses the same visible toolbar.
declare const window: {
  addEventListener(type: string, listener: (event: ShortcutEvent) => void, capture?: boolean): void;
  removeEventListener(
    type: string,
    listener: (event: ShortcutEvent) => void,
    capture?: boolean,
  ): void;
};
interface ShortcutEvent {
  target: unknown;
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  defaultPrevented: boolean;
  preventDefault(): void;
}
export function shortcuts(root: unknown, onKey: (key: string, shift: boolean) => boolean) {
  if (Platform.OS !== "web") return () => {};
  const element = root as { contains?(target: unknown): boolean } | null;
  const listener = (e: ShortcutEvent) => {
    if (
      element?.contains?.(e.target) &&
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      !e.isComposing &&
      !e.defaultPrevented &&
      onKey(e.key.toLowerCase(), e.shiftKey)
    )
      e.preventDefault();
  };
  // Native Web TextInput stops bubbling; capture within this surface only.
  window.addEventListener("keydown", listener, true);
  return () => window.removeEventListener("keydown", listener, true);
}
