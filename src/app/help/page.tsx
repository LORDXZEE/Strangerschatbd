import { AppHeader } from "@/components/chrome/AppHeader";
import { SiteFooter } from "@/components/chrome/SiteFooter";
import { CrisisCard } from "@/components/safety/CrisisResources";

/**
 * Get Help: crisis support resources in Bangladesh and beyond. Facts are
 * stated exactly as the services publish them; no invented numbers.
 */
export default function HelpPage() {
  return (
    <div className="app-shell">
      <AppHeader />
      <main className="page">
        <h1>Get help</h1>
        <p>
          If you or the person you are talking with is in danger, contact emergency services directly.
          If you need someone to talk with right now, the services below exist for exactly that.
        </p>

        <CrisisCard
          title="Emergency in Bangladesh"
          lines={[
            "Call 999 for police, ambulance, or fire services anywhere in Bangladesh.",
            "If someone is at immediate risk of harm, treat it as an emergency and call first.",
          ]}
        />

        <CrisisCard
          title="Kaan Pete Roi emotional support helpline"
          lines={[
            "Call 09612119911 to speak with a trained volunteer in Bangla or English.",
            "Kaan Pete Roi is Bangladesh's emotional support and suicide prevention helpline, run by volunteers since 2013.",
            "Hours can change, so check kaanpeteroi.org for the current schedule before calling.",
          ]}
        />

        <CrisisCard
          title="Outside Bangladesh"
          lines={[
            "Find a Helpline at findahelpline.com lists verified crisis lines by country and language.",
            "You deserve support wherever you are, and talking to a trained listener is a strong first step.",
          ]}
        />

        <h2>About talking here</h2>
        <p>
          Strangers.chat is a space for casual conversation, not a crisis service, and volunteers here
          are other members of the public rather than trained counselors. Reports submitted in a room
          are reviewed for rule violations only. For anything that feels heavier than a chat can carry,
          please use the services above.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
