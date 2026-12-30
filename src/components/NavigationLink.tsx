"use client";

import Link, { useLinkStatus } from "next/link";
import { createPortal } from "react-dom";
import { LoadingOverlay } from "./LoadingOverlay";

function NavigationProgress() {
  const { pending } = useLinkStatus();
  return pending ? createPortal(<LoadingOverlay />, document.body) : null;
}

export function NavigationLink({ children, ...props }: React.ComponentProps<typeof Link>) {
  return (
    <Link {...props}>
      {children}
      <NavigationProgress />
    </Link>
  );
}
