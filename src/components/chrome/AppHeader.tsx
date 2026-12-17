"use client";

import Link from "next/link";
import { DecodeText } from "@/components/fx/DecodeText";
import { ThemeToggle } from "@/components/fx/ThemeToggle";

/**
 * Shell header: wordmark (decoded once on the landing view), theme wipe,
 * and a help link that is always reachable.
 */
export function AppHeader({ decode = false }: { decode?: boolean }) {
  return (
    <header className="app-header">
      <Link href="/" className="wordmark" aria-label="Strangers.chat home">
        {decode ? <DecodeText text="Strangers.chat" /> : "Strangers.chat"}
      </Link>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <Link href="/help" className="btn btn-ghost btn-sm">
          Help
        </Link>
        <ThemeToggle />
      </div>
    </header>
  );
}
