"use client";

import { useFormStatus } from "react-dom";
import { createPortal } from "react-dom";
import { LoadingOverlay } from "./LoadingOverlay";

export function SubmitButton({ children, className }: { children: React.ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending}>
      {children}
      {pending && createPortal(<LoadingOverlay />, document.body)}
    </button>
  );
}
