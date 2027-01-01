"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { createPortal } from "react-dom";
import { LoadingOverlay } from "./LoadingOverlay";

function NavigationProgress() {
  const { pending } = useLinkStatus();
  return pending ? createPortal(<LoadingOverlay />, document.body) : null;
}

export function NavigationLink({ children, ...props }: React.ComponentProps<typeof Link>) {
  const pathname = usePathname();
  const current = props.className !== "brand" && props.href === pathname;
  return (
    <Link aria-current={current ? "page" : undefined} {...props}>
      {children}
      <NavigationProgress />
    </Link>
  );
}
