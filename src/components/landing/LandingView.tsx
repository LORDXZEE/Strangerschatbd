"use client";

import { useState } from "react";
import { INTEREST_TAGS, type InterestTag } from "@/lib/types";
import { SegmentedControl } from "@/components/shared/SegmentedControl";
import { TurnstileBox } from "@/components/shared/TurnstileBox";
import { LiquidLight } from "@/components/fx/LiquidLight";

export interface Prefs {
  tags: string[];
  region: string;
  language: string;
}

/**
 * The above-the-fold surface: interests, region, language, and one primary
 * action. No marketing filler; every control is functional.
 */
export function LandingView({
  prefs,
  onPrefs,
  onJoin,
  joining,
  onPractice,
  practiceAvailable,
  turnstileSiteKey,
}: {
  prefs: Prefs;
  onPrefs: (prefs: Prefs) => void;
  onJoin: (turnstileToken?: string) => void;
  joining: boolean;
  onPractice: () => void;
  practiceAvailable: boolean;
  turnstileSiteKey: string | null;
}) {
  const [token, setToken] = useState<string | null>(null);

  const toggleTag = (tag: InterestTag) => {
    const active = prefs.tags.includes(tag);
    const tags = active ? prefs.tags.filter((entry) => entry !== tag) : [...prefs.tags, tag].slice(0, 6);
    onPrefs({ ...prefs, tags });
  };

  return (
    <main>
      <section className="hero">
        <LiquidLight />
        <h1>Talk with a stranger, no account needed</h1>
        <p>
          Pick a couple of interests if you want a better match, then start chatting. Conversations are
          temporary and disappear when both people leave.
        </p>

        <div className="panel" role="group" aria-label="Interests">
          <span className="seg-label">Interests (optional, up to six)</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {INTEREST_TAGS.map((tag) => (
              <Chip
                key={tag}
                label={tag}
                selected={prefs.tags.includes(tag)}
                onToggle={() => toggleTag(tag)}
              />
            ))}
          </div>
        </div>

        <div className="panel" style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 180px" }}>
            <SegmentedControl
              label="Region"
              value={prefs.region}
              options={[
                { value: "worldwide", label: "Worldwide" },
                { value: "bangladesh", label: "Bangladesh" },
              ]}
              onChange={(region) => onPrefs({ ...prefs, region })}
            />
          </div>
          <div style={{ flex: "1 1 220px" }}>
            <SegmentedControl
              label="Language"
              value={prefs.language}
              options={[
                { value: "any", label: "Any" },
                { value: "bangla", label: "Bangla" },
                { value: "english", label: "English" },
              ]}
              onChange={(language) => onPrefs({ ...prefs, language })}
            />
          </div>
        </div>

        {turnstileSiteKey !== null && (
          <div className="panel">
            <TurnstileBox siteKey={turnstileSiteKey} onToken={setToken} expired={() => setToken(null)} />
          </div>
        )}

        <div className="panel">
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={joining || (turnstileSiteKey !== null && !token)}
            onClick={() => onJoin(token ?? undefined)}
          >
            {joining ? "Joining" : "Start chat"}
          </button>
          {practiceAvailable && (
            <p style={{ margin: "14px 0 0", fontSize: 13, color: "var(--ink-faint)", textAlign: "center" }}>
              First time here?{" "}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ padding: "4px 6px", fontSize: 13 }}
                onClick={onPractice}
                disabled={joining}
              >
                Open a practice room with a scripted partner
              </button>
            </p>
          )}
        </div>
      </section>

      <section className="how" aria-label="How this works">
        <div className="how-row">
          <p>
            <strong>Start chat</strong> and we pair you with someone who is also looking to talk. Shared
            interests are matched first, then everyone else after a short wait.
          </p>
        </div>
        <div className="how-row">
          <p>
            <strong>Talk freely.</strong> Links, phone numbers, and contact handles are masked
            automatically so nobody can move the conversation off-platform.
          </p>
        </div>
        <div className="how-row">
          <p>
            <strong>Leave whenever</strong> with Next stranger or Close. Nothing is kept: rooms are purged
            once both people are gone, and no accounts exist to trace you.
          </p>
        </div>
      </section>
    </main>
  );
}

/**
 * Interest chip with a delete-collapse exit: an unselected chip first
 * collapses to zero width, then leaves the layout.
 */
function Chip({
  label,
  selected,
  onToggle,
}: {
  label: string;
  selected: boolean;
  onToggle: () => void;
}) {
  const [exiting, setExiting] = useState(false);

  const handleClick = () => {
    if (selected) {
      setExiting(true);
      window.setTimeout(onToggle, 170);
    } else {
      onToggle();
    }
  };

  return (
    <button
      type="button"
      className={`chip${exiting ? " collapse-exit" : ""}`}
      data-on={selected && !exiting}
      aria-pressed={selected}
      onClick={handleClick}
    >
      {label}
    </button>
  );
}
