/** Browser fixture for the public host bridge; production always uses Amble's host components. */
import { createElement, useEffect, useRef, type ReactNode } from "react";
import { icons } from "lucide-react";
export { TextInput, ScrollView } from "react-native-web";
export async function copyText(text: string) {
  await navigator.clipboard.writeText(text);
}
export function Icon({ name, size, color }: { name: string; size: number; color: string }) {
  const component = icons[name as keyof typeof icons];
  return component ? createElement(component, { size, color, "aria-hidden": true }) : null;
}
function HostModal({
  open,
  title,
  onOpenChange,
  children,
}: {
  open: boolean;
  title: string;
  onOpenChange(open: boolean): void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onOpenChange(false);
      }}
      style={{
        border: "1px solid GrayText",
        borderRadius: 8,
        width: "min(440px, calc(100vw - 48px))",
        background: "Canvas",
        color: "CanvasText",
        padding: 24,
      }}
    >
      <h2 style={{ fontSize: 18, marginTop: 0 }}>{title}</h2>
      {children}
    </dialog>
  );
}
export const Modal = Object.assign(HostModal, {
  Content: ({ children }: { children: ReactNode }) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>{children}</div>
  ),
});
