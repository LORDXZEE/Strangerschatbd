import { AppHeader } from "@/components/chrome/AppHeader";
import { SiteFooter } from "@/components/chrome/SiteFooter";

/** Privacy policy: describes exactly what each datastore holds. */
export default function PrivacyPage() {
  return (
    <div className="app-shell">
      <AppHeader />
      <main className="page">
        <h1>Privacy Policy</h1>
        <p>
          This page describes what data Strangers.chat keeps, where it lives, and for how long. It is
          written to match what the running code actually does, because a privacy policy that
          overstates is worse than none.
        </p>

        <h2>What we never store</h2>
        <ul>
          <li>No accounts, names, e-mail addresses, or phone numbers.</li>
          <li>No raw IP addresses anywhere in the system. Network identifiers are stored only as
          salted SHA-256 hashes.</li>
          <li>No advertising or tracking pixels, no analytics SDKs, and no third-party trackers.</li>
          <li>No permanent message history. Routine chat messages are purged with the room.</li>
        </ul>

        <h2>What is stored, and where</h2>
        <ul>
          <li><strong>Matching state (short-lived):</strong> while you wait or chat, a queue or room
          entry holds a random session identifier, your chosen interests, region, language, timing
          stamps, and a one-time reconnect token. It is deleted when you leave or shortly after you
          stop responding, and it never outlives the conversation.</li>
          <li><strong>Live room data:</strong> current messages, typing state, and presence for the
          active room only. Rooms are deleted as soon as both participants have left or the reconnect
          grace window expires.</li>
          <li><strong>Moderation records (durable, low volume):</strong> when someone submits a
          report, a bounded window of the most recent already-masked messages is saved together with
          salted hashes identifying the two participants. Bans store the same salted hash form of the
          restricted identity. Appeals store what you submit in the form.</li>
        </ul>

        <h2>Salting and identifiers</h2>
        <p>
          Every identifier that persists is hashed with SHA-256 together with a server-side salt
          held in environment secrets. Hashes cannot be reversed into your IP address or session
          identifier, and rotating the salt invalidates the stored hashes entirely.
        </p>

        <h2>Processors</h2>
        <p>
          The service runs on infrastructure operated by Cloudflare (edge delivery and the D1
          database), Google (Firebase Realtime Database for live room delivery), Neon (durable
          moderation storage), and WorkOS (moderator sign-in). Each processes data only to operate its
          part of the service as described above. Moderation sign-in is limited to authorized staff.
        </p>

        <h2>Deletion and access</h2>
        <p>
          Conversation data needs no deletion request because it is purged automatically. To request
          deletion or a copy of any moderation record tied to a report reference or Ban ID, write to
          the contact published on this page's footer channel for your deployment. Appeals are
          resolved by moderators who can lift restrictions.
        </p>

        <h2>Children</h2>
        <p>
          The service is not for children. Minors in jurisdictions that allow supervised use do so
          under a guardian's responsibility; where the law does not permit that, the service must not
          be used.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
