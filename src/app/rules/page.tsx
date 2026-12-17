import { AppHeader } from "@/components/chrome/AppHeader";
import { SiteFooter } from "@/components/chrome/SiteFooter";

/** The rules visitors agree to by using the service. */
export default function RulesPage() {
  return (
    <div className="app-shell">
      <AppHeader />
      <main className="page">
        <h1>Community Rules</h1>
        <p>
          These rules keep the service usable for everyone. They apply to every conversation, and
          moderators enforce them with the tools described in the{" "}
          <a href="/privacy">privacy policy</a>. Breaking them restricts access for the session
          involved, and serious cases are restricted permanently.
        </p>
        <ul>
          <li>No harassment, threats, hate speech, or targeted abuse of any kind.</li>
          <li>No sexual content involving minors under any circumstance. This means an immediate
          restriction and a report to the relevant authorities.</li>
          <li>No spam, advertising, scams, phishing, or repeated unwanted advances.</li>
          <li>No sharing of other people's personal information, and no pressuring anyone for theirs.</li>
          <li>No attempts to move people to external platforms, links, or contact details. Masking
          handles most of this automatically, and deliberate evasion counts as a violation.</li>
          <li>No ban evasion. Circumventing a restriction is itself a rule violation.</li>
          <li>You must be an adult in your jurisdiction, or use the service under a guardian's
          supervision. It is not designed for children.</li>
        </ul>
        <h2>What happens when a rule is broken</h2>
        <p>
          Anyone can file a report from inside a conversation. The report captures a short window of
          the recent, already-masked messages for review. A moderator may then restrict the reported
          session for a fixed period or permanently. Restrictions carry a Ban ID that can be
          appealed through <a href="/appeal">the appeals page</a>.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
