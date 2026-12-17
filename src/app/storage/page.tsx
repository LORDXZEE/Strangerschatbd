import { AppHeader } from "@/components/chrome/AppHeader";
import { SiteFooter } from "@/components/chrome/SiteFooter";

/** Storage notice: the exact local keys and what each holds. */
export default function StoragePage() {
  return (
    <div className="app-shell">
      <AppHeader />
      <main className="page">
        <h1>Cookie and Storage Notice</h1>
        <p>
          Strangers.chat sets no advertising or tracking cookies. What follows is the complete list of
          browser storage the site uses, and nothing else is written to your device.
        </p>
        <ul>
          <li><strong>sc_session</strong> (sessionStorage, per tab): a random identifier for this
          tab's anonymous session. Closing the tab discards it.</li>
          <li><strong>sc_room</strong> (sessionStorage, per tab): the room identifier and one-time
          reconnect token used to restore your conversation if the tab reloads inside the grace
          window. Cleared when the conversation ends.</li>
          <li><strong>sc_ban</strong> (sessionStorage, per tab): the Ban ID shown if this session is
          restricted, so the notice survives a reload.</li>
          <li><strong>sc_prefs</strong> (localStorage): your selected interests, region, and
          language, so the form is filled in on your next visit. Clearing site data removes it.</li>
          <li><strong>sc_theme</strong> (localStorage): whether you picked the dark or light theme.</li>
        </ul>
        <p>
          This site uses no third-party cookies, no tracking pixels, and no analytics beacons. When
          deployed with Firebase live transport, the room session also holds a short-lived Firebase
          authentication token limited to that room, which expires within the hour.
        </p>
        <p>
          Clearing cookies and site storage in your browser removes every item above, with no effect
          other than losing your selections and any in-progress conversation.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
