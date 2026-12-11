// What the builder hands to StorefrontHome while staff edit: selecting a block, the tools around it and typing straight on the page. null = the real app (nothing of this exists there).
import { createContext, createElement, type ReactNode, useContext, useEffect, useRef } from 'react';
import type { Block } from './model';

export interface EditApi {
  selected: string | null;
  /** the banner or card being edited: the slideshow stands still on it */
  item: string | null;
  /** draws the frame and the tools around a block */
  frame: (b: Block, content: ReactNode, shown: boolean) => ReactNode;
  /** changes a text of a block (`item` = of one banner or card) typed on the page */
  setText: (block: string, item: string | null, key: string, value: string) => void;
  hint: (key: string) => string;
}
export const EditCtx = createContext<EditApi | null>(null);
export const useEdit = () => useContext(EditCtx);

/** A text of a block. In the app: plain text. In the builder, on the selected block: type on it (Enter or leaving it keeps the text, Escape puts the old one back). */
export function Words({ as = 'span', block, item = null, name, value, fallback, className }: { as?: 'span' | 'b' | 'h3' | 'p'; block: string; item?: string | null; name: string; value: string; fallback?: string; className?: string }) {
  const edit = useEdit(), ref = useRef<HTMLElement>(null);
  const on = !!edit && edit.selected === block && (item === null || edit.item === item);
  // the browser owns the text while somebody types; it is written back only when it changed elsewhere (undo, the form)
  useEffect(() => { const el = ref.current; if (on && el && el.textContent !== value && el.ownerDocument.activeElement !== el) el.textContent = value; }, [on, value]);
  if (!on) return value || fallback ? createElement(as, { className }, value || fallback) : null;
  return createElement(as, {
    ref, className: `${className ?? ''} sf-type`, contentEditable: 'plaintext-only', suppressContentEditableWarning: true, role: 'textbox', 'aria-label': edit.hint(name), 'data-hint': fallback || edit.hint(name), 'data-words': name, spellCheck: false,
    onClick: (e: MouseEvent) => e.stopPropagation(),
    onKeyDown: (e: KeyboardEvent) => {
      const el = ref.current!;
      e.stopPropagation();
      if (e.key === 'Enter' && (name !== 'text' || item)) { e.preventDefault(); el.blur(); }
      if (e.key === 'Escape') { el.textContent = value; el.blur(); }
    },
    onBlur: () => { const v = (ref.current?.innerText ?? '').replace(/ /g, ' ').trim(); if (v !== value) edit.setText(block, item, name, v); },
  });
}
