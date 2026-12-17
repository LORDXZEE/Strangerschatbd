import { AppHeader } from "@/components/chrome/AppHeader";
import { SiteFooter } from "@/components/chrome/SiteFooter";

/** Terms of service: honest, plain, and matched to what the app does. */
export default function TermsPage() {
  return (
    <div className="app-shell">
      <AppHeader />
      <main className="page">
        <h1>Terms of Service</h1>
        <p>
          Strangers.chat provides anonymous, temporary, one-on-one text conversations with other
          visitors. By starting a conversation you accept these terms. The service is offered as-is,
          without any warranty of availability, matching quality, or fitness for a particular purpose.
        </p>

        <h2>Who may use it</h2>
        <p>
          You must be an adult in your jurisdiction, or supervised by a guardian who accepts these
          terms on your behalf. The service is not directed at children, and we do not knowingly
          allow anyone under thirteen to use it. If we learn of an account of a child using the
          service, access is restricted.
        </p>

        <h2>Conduct</h2>
        <p>
          The <a href="/rules">Community Rules</a> are part of these terms. Violations may lead to a
          restriction identified by a Ban ID, which can be appealed through{" "}
          <a href="/appeal">the appeals process</a>. We may preserve a bounded snapshot of reported
          conversations for moderation and, where legally required, for investigations by competent
          authorities.
        </p>

        <h2>Your content and other people</h2>
        <p>
          Messages you send exist only inside the temporary room and are purged when the room closes,
          except for the bounded window captured when someone files a report. You remain responsible
          for what you type. Do not send anything you would not say to a stranger in public, and do
          not rely on the platform to store anything.
        </p>

        <h2>Limitation of liability</h2>
        <p>
          To the maximum extent permitted by law, the operators are not liable for interactions
          between users, for content sent by users, or for indirect damages arising from use of the
          service. The service depends on third-party infrastructure, and outages can occur.
        </p>

        <h2>Changes</h2>
        <p>
          These terms may be updated as the service evolves. The version in effect is the one
          published on this page at the time you use the service.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
