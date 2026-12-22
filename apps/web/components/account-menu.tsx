"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";

/** The member's own pages and settings behind their initials. Closes on Escape, on a choice and on a click elsewhere. */
export function AccountMenu({ label, face, children }: { label: string; face: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="grid size-11 place-items-center rounded-full"
      >
        {face}
        <span className="sr-only">{label}</span>
      </button>
      <div
        id={id}
        hidden={!open}
        onClick={(event) => {
          if ((event.target as Element).closest("a")) setOpen(false);
        }}
        className="absolute end-0 top-full z-20 mt-1 max-h-[calc(100dvh-9rem)] w-64 overflow-y-auto rounded-2xl border border-line bg-surface p-2 shadow-lg"
      >
        {children}
      </div>
    </div>
  );
}
