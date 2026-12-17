"use client";

import Link from "next/link";

/**
 * Footer links stay reachable from every screen, as required by the safety
 * posture: rules, terms, privacy, storage, appeals, and crisis support.
 */
export function SiteFooter() {
  return (
    <footer className="app-footer">
      <nav aria-label="Site information">
        <Link href="/rules">Community Rules</Link>
        <Link href="/terms">Terms of Service</Link>
        <Link href="/privacy">Privacy Policy</Link>
        <Link href="/storage">Cookie and Storage Notice</Link>
        <Link href="/appeal">Ban Appeals</Link>
        <Link href="/help">Get Help</Link>
      </nav>
    </footer>
  );
}
