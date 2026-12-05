import type { Metadata } from "next";
import { SectionShell } from "@/components/SectionShell";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "Pulse NYC privacy policy for the website and the iOS and Android apps: what we collect, why, who processes it, and how to delete it.",
  alternates: { canonical: "/privacy" },
  openGraph: {
    title: "Privacy Policy",
    description: "Pulse NYC privacy policy for the website and the iOS and Android apps.",
    url: "/privacy",
  },
  twitter: {
    card: "summary_large_image",
    title: "Privacy Policy",
    description: "Pulse NYC privacy policy for the website and the iOS and Android apps.",
  },
};

const LAST_UPDATED = "December 5, 2026";

export default function PrivacyPage() {
  return (
    <SectionShell
      icon="🔒"
      title="Privacy Policy"
      description={`Last updated ${LAST_UPDATED}`}
      accentColor="rgba(91,156,245,.10)"
    >
      <div className="max-w-3xl mx-auto space-y-6 text-[13px] text-dim leading-relaxed">

        <Section title="The short version">
          <ul className="space-y-1.5">
            {[
              "You can use Pulse NYC, on the web and in the app, without an account.",
              "We never sell your data, show ads, or use third-party ad or tracking SDKs.",
              "Your location is used to find food near you and is not stored on our servers.",
              "If you create an account, you can delete it and its data at any time from inside the app.",
            ].map(item => (
              <li key={item} className="flex gap-2">
                <span className="text-hp-green flex-shrink-0 mt-0.5">✓</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Who we are">
          <p>
            Pulse NYC (&ldquo;we&rdquo;) runs pulsenyc.app and the Pulse NYC mobile app for iOS and Android.
            Pulse NYC helps you find affordable, high-protein meals within walking distance in New York City,
            and also publishes NYC public health data. This policy covers the website and the apps.
          </p>
        </Section>

        <Section title="What we collect and why">
          <Item title="Location (app and website, optional)">
            When you allow it, your device&apos;s location is sent to our server to rank nearby restaurants
            and to look up neighborhood data. It is used to answer that request and is not saved with your
            account or shared for advertising. To find nearby venues, our server may send an approximate
            location (rounded to a city block) to Google, and caches the results by that rounded area, not by user. You can say no and browse from a
            default neighborhood instead.
          </Item>
          <Item title="Account (optional)">
            If you sign up, we store your email address and a password hash with our authentication provider,
            Supabase. Your account lets your food log and goals sync between devices.
          </Item>
          <Item title="Food log, goals and profile">
            Meals you log, your calorie and macro goals, and profile details you enter (name, neighborhood,
            height, weight) are stored on your device. If you are signed in, your food log and profile are
            also saved to your account so they survive a reinstall.
          </Item>
          <Item title="Camera and photos (optional)">
            The camera is used to scan barcodes and to photograph menus. Barcodes are looked up in Open Food
            Facts and USDA FoodData Central; only the barcode number is sent. Menu photos you choose to submit
            are sent to our server, read by an AI model (Anthropic&apos;s Claude) to extract menu items and
            nutrition, and, for &ldquo;Verify this spot&rdquo; submissions, stored in a private storage bucket
            with the capture time and your distance from the venue so a person can review them. If you are
            signed in, the submission is linked to your account; anonymous submissions are credited to
            &ldquo;a local&rdquo;.
          </Item>
          <Item title="Notifications (optional)">
            If you turn on notifications, we store your device&apos;s push token and your notification
            preferences so we can send meal nudges and air quality alerts. Notifications are off until you opt in.
          </Item>
          <Item title="Reports you send">
            When you report a closed venue or a data error, we store the report and the venue it is about.
          </Item>
          <Item title="Usage counts (website)">
            The website records cookieless event counts (for example, a search or a card tap) with no
            personal identifiers, to see which features are used.
          </Item>
          <Item title="Email digest (website, optional)">
            If you subscribe to the weekly digest, we store your email address and send it through Resend.
            You can unsubscribe from any digest or by emailing{" "}
            <a href="mailto:unsubscribe@pulsenyc.app" className="text-hp-blue hover:underline">unsubscribe@pulsenyc.app</a>.
          </Item>
          <Item title="Server logs">
            Our host, Vercel, keeps standard request logs (IP address, browser or device type, time, page)
            for security and reliability, for up to 30 days.
          </Item>
        </Section>

        <Section title="Who processes your data">
          <ul className="space-y-1.5">
            {[
              ["Supabase", "accounts, synced food logs, submissions and photo storage"],
              ["Vercel", "website and API hosting"],
              ["Anthropic", "reading menu photos you submit"],
              ["Google Maps Platform", "venue status, hours and nearby places (we send venue names and approximate areas, never your identity)"],
              ["Open Food Facts and USDA", "barcode nutrition lookups"],
              ["Expo / Apple / Google push services", "delivering notifications you opt in to"],
              ["Resend", "the optional email digest"],
            ].map(([name, use]) => (
              <li key={name} className="flex gap-2">
                <span className="text-hp-blue flex-shrink-0">•</span>
                <span><strong className="text-text">{name}</strong> — {use}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2">We do not sell or rent personal data, and we do not share it for advertising.</p>
        </Section>

        <Section title="Deleting your data">
          <p>
            In the app, go to <strong className="text-text">Profile → Delete Account</strong>. This permanently
            deletes your account, your synced food log, your profile and your push tokens, and removes your
            name from any menu photos you submitted. Data stored only on your device is removed when you
            delete the app. You can also email{" "}
            <a href="mailto:privacy@pulsenyc.app" className="text-hp-blue hover:underline">privacy@pulsenyc.app</a>{" "}
            and we will delete your account within 30 days.
          </p>
        </Section>

        <Section title="Health information">
          <p>
            Pulse NYC is a general wellness tool, not a medical service. Calorie and macro figures are often
            estimates (marked &ldquo;est.&rdquo;) and should not be used for medical decisions. The app does not
            read from or write to Apple Health or Health Connect.
          </p>
        </Section>

        <Section title="Public data sources">
          <p>
            Restaurant inspection grades and neighborhood statistics come from public sources, including the
            NYC Department of Health and Mental Hygiene, NYC Open Data, the U.S. Census Bureau, CDC PLACES and
            EPA AirNow. No personal health information is involved.
          </p>
        </Section>

        <Section title="Children">
          <p>
            Pulse NYC is not directed at children under 13, and we do not knowingly collect personal
            information from them. If you believe a child has created an account, email us and we will delete it.
          </p>
        </Section>

        <Section title="Changes to this policy">
          <p>
            If we make material changes, we will update the date at the top of this page and, for significant
            changes, tell you in the app.
          </p>
        </Section>

        <Section title="Contact">
          <p>
            Questions or requests? Email{" "}
            <a href="mailto:privacy@pulsenyc.app" className="text-hp-blue hover:underline">
              privacy@pulsenyc.app
            </a>
          </p>
        </Section>

      </div>
    </SectionShell>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-surface border border-border rounded-xl p-5">
      <h2 className="text-[14px] font-bold text-text mb-3">{title}</h2>
      <div className="text-[13px] text-dim leading-relaxed">{children}</div>
    </div>
  );
}

function Item({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-3 first:mt-0">
      <h3 className="text-[13px] font-semibold text-text mb-1">{title}</h3>
      <p>{children}</p>
    </div>
  );
}
