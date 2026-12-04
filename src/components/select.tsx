"use client";
/* eslint-disable @next/next/no-img-element -- a choice's own small picture */
import * as S from "@radix-ui/react-select";
import { Icon, type IconName } from "./icon";

/**
 * The one select of the app (shadcn's pattern on Radix): a trigger that looks like an input, and a list drawn on top of everything — never
 * cut off by a modal or a scrolling card — with arrows, type-ahead, Enter and Esc. A choice can carry a small picture (a product) or an
 * icon, and a line under its name. Works in a form too: give it a `name` and it submits like a native select.
 * For long lists people need to search (products, campaigns), use Combo.
 */
export type SelectItem = { value: string; label: string; sub?: string; image?: string | null; icon?: IconName; disabled?: boolean };

// Radix keeps "" for "nothing picked", so an empty value (e.g. "All products") travels under a stand-in.
const EMPTY = "__none__";
const enc = (v: string) => (v === "" ? EMPTY : v), dec = (v: string) => (v === EMPTY ? "" : v);

export function Select({ items, value, defaultValue, onChange, label, placeholder = "Choose…", name, size = "md", width, disabled, variant = "input", prefix }: {
  items: SelectItem[]; value?: string; defaultValue?: string; onChange?: (v: string) => void; label: string; placeholder?: string;
  name?: string; size?: "sm" | "md"; width?: number | string; disabled?: boolean;
  variant?: "input" | "chip"; prefix?: React.ReactNode; // chip: a filter pill ("Status · Paid"); prefix sits before the value
}) {
  const state = value !== undefined ? { value: enc(value) } : defaultValue !== undefined ? { defaultValue: enc(defaultValue) } : {};
  return (
    <S.Root {...state} onValueChange={(v) => onChange?.(dec(v))} name={name} disabled={disabled}>
      <S.Trigger className={`sel${size === "sm" ? " sel-sm" : ""}${variant === "chip" ? " sel-chip" : ""}`} aria-label={label} style={width != null ? { width } : undefined}>
        {prefix != null && <span className="sel-pre">{prefix}</span>}
        <S.Value className="sel-val" placeholder={placeholder} />
        <S.Icon className="sel-chev"><Icon name="updown" size={13} color="var(--ink-3)" /></S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content className="sel-pop" position="popper" sideOffset={6} collisionPadding={12}>
          <S.ScrollUpButton className="sel-scroll"><Icon name="chev-d" size={12} style={{ transform: "rotate(180deg)" }} /></S.ScrollUpButton>
          <S.Viewport className="sel-list">
            {items.map((it) => (
              <S.Item key={it.value} value={enc(it.value)} disabled={it.disabled} className="sel-item">
                <span className="col" style={{ minWidth: 0, gap: 1 }}>
                  <S.ItemText>
                    <span className="sel-name">
                      {it.image ? <img src={it.image} alt="" className="sel-pic" /> : it.icon ? <Icon name={it.icon} size={14} color="var(--ink-3)" /> : null}
                      <span className="ell">{it.label}</span>
                    </span>
                  </S.ItemText>
                  {it.sub && <span className="xs i3 ell" style={{ paddingLeft: it.image ? 28 : it.icon ? 22 : 0 }}>{it.sub}</span>}
                </span>
                <S.ItemIndicator className="sel-check"><Icon name="check" size={13} /></S.ItemIndicator>
              </S.Item>))}
          </S.Viewport>
          <S.ScrollDownButton className="sel-scroll"><Icon name="chev-d" size={12} /></S.ScrollDownButton>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
