import type { Metadata } from "next";
import Link from "next/link";
import styles from "./privacy.module.css";

export const metadata: Metadata = {
  title: "Privacy Policy | TrustHub Connect",
  description:
    "Learn how TrustHub Connect collects, uses, and protects information when you use our service.",
};

export default function PrivacyPage() {
  return (
    <main className={styles.page}>
      <article className={styles.policy}>
        <header className={styles.header}>
          <Link className={styles.brand} href="/">
            TrustHub Connect
          </Link>
          <p className={styles.eyebrow}>Privacy</p>
          <h1>Privacy Policy</h1>
          <p className={styles.updated}>Effective December 18, 2026</p>
          <p className={styles.introduction}>
            This policy explains what information TrustHub Connect may receive
            when you use our service, how we use it, and the choices available
            to you.
          </p>
        </header>

        <div className={styles.sections}>
          <section>
            <h2>1. About TrustHub Connect</h2>
            <p>
              TrustHub Connect is a community connection service that helps
              people find information and connect around local needs and
              resources. You may interact with the service through WhatsApp
              and other interfaces we make available.
            </p>
          </section>

          <section>
            <h2>2. Information we collect</h2>
            <p>
              The information we receive depends on how you use TrustHub
              Connect. It may include:
            </p>
            <ul>
              <li>
                <strong>Account and profile information</strong>, such as
                information you provide to identify yourself or manage a
                profile.
              </li>
              <li>
                <strong>WhatsApp information</strong>, such as your WhatsApp
                identifier or phone number as made available through WhatsApp,
                and the messages, requests, replies, or other content you send
                when you interact with TrustHub Connect there.
              </li>
              <li>
                <strong>Location and community information</strong>, such as a
                place, area, community, or local need that you choose to share
                or that is included in your request.
              </li>
              <li>
                <strong>Technical and log information</strong>, such as
                information about requests to our service, timestamps,
                diagnostic events, and device or connection details made
                available when you use our web experience.
              </li>
            </ul>
            <p>
              Please avoid sending sensitive personal information unless it is
              necessary for your interaction.
            </p>
          </section>

          <section>
            <h2>3. How we use information</h2>
            <p>We may use information to:</p>
            <ul>
              <li>provide the service and respond to your messages or requests;</li>
              <li>help identify relevant local information or connections;</li>
              <li>maintain, troubleshoot, and improve the service;</li>
              <li>protect the service, prevent misuse, and keep appropriate records; and</li>
              <li>meet legal obligations and enforce applicable terms.</li>
            </ul>
            <p>
              We use information for these purposes and do not sell personal
              information.
            </p>
          </section>

          <section>
            <h2>4. WhatsApp and Meta</h2>
            <p>
              If you contact TrustHub Connect through WhatsApp, your
              communications are transmitted through WhatsApp and processed by
              Meta under its own terms and privacy policies. We receive
              information needed to handle your interaction, which may include
              your WhatsApp identifier and message content. We use it to
              provide the service, reply, and support the community features
              you request.
            </p>
            <p>
              WhatsApp and Meta operate their own services and may process
              information under their own policies. Their handling of
              information is not controlled by this policy.
            </p>
          </section>

          <section>
            <h2>5. Business listings, reviews and scam reports</h2>
            <p>
              TrustHub lists businesses so people can find and review them.
              Listings come from business owners, from our users, and from
              public, openly licensed business directories (Overture Maps
              Foundation open data and OpenStreetMap). A listing holds business
              details only: the business name, category, town or address and
              business phone number. A business can correct or remove its
              listing at any time by choosing &quot;Wrong details?&quot; on WhatsApp
              or by contacting us.
            </p>
            <p>
              Reviews are checked before they are published. Scam reports
              about a phone number are never shown as a warning until a person
              at TrustHub has reviewed them. Businesses can reply to reviews
              and claim their page.
            </p>
          </section>

          <section>
            <h2>6. Service providers and where your data is kept</h2>
            <p>
              Your information is stored outside Zimbabwe, in a database in
              Frankfurt, Germany (European Union), which is protected by the
              EU&apos;s General Data Protection Regulation. We use these providers,
              each under a data processing agreement or their business terms:
            </p>
            <ul>
              <li>Supabase: our database, in Frankfurt, Germany;</li>
              <li>Vercel: runs our website and WhatsApp service, in Frankfurt, Germany;</li>
              <li>Meta (WhatsApp Business): delivers WhatsApp messages, under Meta&apos;s own terms;</li>
              <li>
                AI providers (through OpenRouter, in the United States): write
                the assistant&apos;s replies. They receive your message and the
                business listings needed to answer it, not your own phone
                number.
              </li>
            </ul>
            <p>
              We will tell the Postal and Telecommunications Regulatory
              Authority of Zimbabwe (POTRAZ) before using a new country or
              provider. We do not sell personal information or share it for
              advertising. We may disclose information when the law requires
              it or to protect people from harm.
            </p>
          </section>

          <section>
            <h2>7. How long we keep information</h2>
            <p>
              We keep WhatsApp messages and system logs for up to 12 months,
              then delete them. Reviews and listings are kept while the
              business is listed. You can ask us to remove your information at
              any time; we will do so unless the law requires us to keep it.
            </p>
          </section>

          <section>
            <h2>8. Security</h2>
            <p>
              We use encrypted connections and encrypted storage, limit
              database access to authorised TrustHub staff, mask phone numbers
              in internal reports, and check the system daily. If a breach
              affects your information, we will notify POTRAZ within 24 hours
              and tell affected people as the law requires. No system is
              completely secure.
            </p>
          </section>

          <section>
            <h2>9. Your rights and data requests</h2>
            <p>
              Under Zimbabwe&apos;s Cyber and Data Protection Act you can ask to see,
              correct or delete your personal information, or object to how we
              use it. Message TrustHub Connect on WhatsApp and say what you
              want; we answer within 30 days. You can also stop using the
              service at any time. If you are not satisfied, you can complain
              to POTRAZ, Zimbabwe&apos;s Data Protection Authority.
            </p>
          </section>

          <section>
            <h2>10. Children’s privacy</h2>
            <p>
              TrustHub Connect is not directed to children under 13, and we do
              not knowingly collect personal information from children under
              13. If you believe a child has provided us with personal
              information, contact us through the TrustHub Connect WhatsApp
              conversation so we can review the request.
            </p>
          </section>

          <section>
            <h2>11. Changes to this policy</h2>
            <p>
              We may update this policy as the service or our practices change.
              We will post the updated version on this page and revise the
              effective date above. Please check back periodically.
            </p>
          </section>

          <section>
            <h2>12. Contact</h2>
            <p>
              For questions, privacy requests, or data deletion requests,
              contact TrustHub Connect by sending a message through the
              WhatsApp conversation where you use the service. Our Data
              Protection Officer can be reached through the same channel.
            </p>
          </section>
        </div>
      </article>
    </main>
  );
}
