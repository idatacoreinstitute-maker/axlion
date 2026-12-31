// Public pages (SmartScreen fix, four-of-four 2026-12-30): the root
// page explains what Axlion is with NO code field, so a first-time
// visitor (or a browser safety scanner) does not meet a bare code
// prompt. The owner's lock screen lives at /unlock. These pages are
// public information only — no app data, no gate bypass; gated APIs
// still refuse without the code.

export const PUBLIC_PATHS = ['/', '/about', '/privacy', '/contact'] as const;
export type PublicPath = (typeof PUBLIC_PATHS)[number];

export const PROJECT_EMAIL = 'officiaxlion@atomicmail.io';

export const SELFHOST_RELEASE =
  'https://github.com/idatacoreinstitute-maker/axlion-selfhost/releases/tag/v0.2.0';
export const DMG_DOWNLOAD =
  'https://github.com/idatacoreinstitute-maker/axlion-selfhost/releases/download/v0.2.0/Axlion-Self-Host-0.2.0.dmg';
export const WINDOWS_DOWNLOAD =
  'https://github.com/idatacoreinstitute-maker/axlion-selfhost/releases/download/v0.2.0/Axlion-Self-Host-0.1.0-win.zip';

export function publicPathFor(pathname: string): PublicPath | null {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return (PUBLIC_PATHS as readonly string[]).includes(clean)
    ? (clean as PublicPath)
    : null;
}

function Nav({ current }: { current: PublicPath }) {
  const links: Array<[PublicPath, string]> = [
    ['/', 'Home'],
    ['/about', 'About'],
    ['/privacy', 'Privacy'],
    ['/contact', 'Contact'],
  ];
  return (
    <header className="public-nav">
      <a className="public-brand" href="/">Axlion</a>
      <nav aria-label="Public pages">
        {links.map(([href, label]) => (
          <a key={href} href={href} aria-current={href === current ? 'page' : undefined}>
            {label}
          </a>
        ))}
        <a href="/#updates">Updates</a>
        <a className="public-open" href="/unlock">Open Axlion</a>
      </nav>
    </header>
  );
}

function Footer() {
  return (
    <footer className="public-footer">
      <p>
        Axlion is a private personal app. It never asks for payment, phone
        calls, or remote access. The only downloads are the official
        Axlion Self-Host builds linked in Updates above.
      </p>
      <p>
        <a href="/about">About</a> · <a href="/privacy">Privacy</a> ·{' '}
        <a href="/contact">Contact</a>
      </p>
    </footer>
  );
}

export default function PublicSite({ path }: { path: PublicPath }) {
  return (
    <div className="public-site">
      <Nav current={path} />
      <main className="public-main">
        {path === '/' && (
          <>
            <h1>Axlion — a private personal AI app</h1>
            <p className="public-lede">
              Axlion is a calm, minimal AI workspace: chat with branded
              models, small tools and files, agents that build websites,
              and Grolo video generation — in the browser, and now also
              as Axlion Self-Host downloads for Windows and macOS.
            </p>
            <p>
              The app itself is private and locked. The owner opens it at{' '}
              <a href="/unlock">/unlock</a> with their own security code,
              asked every time Axlion loads. This public page has no code
              field on purpose: it only explains what Axlion is.
            </p>
            <ul className="public-points">
              <li>Chat, research, coding, and decision models in one place</li>
              <li>Ironits agents that draft websites and previews</li>
              <li>Grolo video and Vono voice tools</li>
              <li>Browser, files, terminal, and small everyday tools</li>
            </ul>
            <p>
              <a className="public-cta" href="/unlock">Open Axlion</a>
            </p>

            <section id="updates" className="public-updates" aria-label="Updates">
              <h2>
                Updates <span className="public-new">ITS NEW!!!</span>
              </h2>
              <p>
                <strong>Axlion Self-Host is here.</strong> Your machine,
                your brain: run Axlion on your own computer with a local
                Ollama model or Axlion BYOK (bring your own key). No
                account, no gate code. Axlion Cloud is a placeholder for
                now — it still needs Stripe or Apple IAP — so BYOK is the
                lane until then. The web app above needs no install at
                all; Self-Host is optional, for running Axlion on your
                own machine.
              </p>
              <div className="public-downloads">
                <a className="public-download" href={DMG_DOWNLOAD}>
                  <strong>Download for macOS</strong>
                  <span>
                    Axlion-Self-Host-0.2.0.dmg · version 0.2.0, native
                    Swift, universal Intel + Apple Silicon, macOS 13+,
                    543 KB. Always DMG, never Mac App Store. Ad-hoc
                    signed, not notarized: right-click → Open the first
                    time. Built and smoke-tested on GitHub's Mac; not yet
                    GUI-tested on a real Mac. SHA-256:
                    81be222de9ff58814319202dd64ac5453eb4264617e99474b5ef2fa80142e35d
                  </span>
                  <span className="public-download-btn">Download DMG ↓</span>
                </a>
                <a className="public-download" href={WINDOWS_DOWNLOAD}>
                  <strong>Download for Windows</strong>
                  <span>
                    Axlion-Self-Host-0.1.0-win.zip · version 0.1.0,
                    portable, unzip and run, 106 MB. Unsigned:
                    SmartScreen may warn — More info → Run anyway.
                    SHA-256:
                    de3bf530e236eb4aef4a53fe16ad044e7ecce0b6b23628fdf3a64d8686c9428b
                  </span>
                  <span className="public-download-btn">Download ZIP ↓</span>
                </a>
              </div>
              <p className="public-updates-note">
                Both builds are free and MIT licensed, from the official{' '}
                <a href={SELFHOST_RELEASE}>Axlion Self-Host v0.2.0 release</a>.
                If a download claiming to be Axlion comes from anywhere
                else, it is not this app.
              </p>
            </section>
          </>
        )}
        {path === '/about' && (
          <>
            <h1>About Axlion</h1>
            <p className="public-lede">
              Axlion is a personal AI app built by its owner, not a public
              product launch. It is a private workspace for chat, tools,
              files, website-building agents, and Grolo video.
            </p>
            <p>
              Everything inside the app sits behind the owner's security
              code, entered fresh on every load at{' '}
              <a href="/unlock">/unlock</a>. There are no public accounts
              and no sign-up. The free Axlion Self-Host downloads for
              Windows and macOS live in{' '}
              <a href="/#updates">Updates</a> on the home page.
            </p>
            <p>
              Axlion never asks for payment, phone calls, or remote
              access. If a page claiming to be Axlion asks for any of
              those, it is not this app.
            </p>
          </>
        )}
        {path === '/privacy' && (
          <>
            <h1>Axlion privacy</h1>
            <p className="public-lede">
              Axlion is private by design: the app is locked behind the
              owner's security code, and this public site collects no
              account information.
            </p>
            <ul className="public-points">
              <li>The security code is asked on every fresh load and is not stored in cookies or browser storage.</li>
              <li>App APIs refuse requests without the code.</li>
              <li>Chats and files inside the app belong to the owner and are not published on these public pages.</li>
              <li>No payment details or phone numbers are ever requested.</li>
            </ul>
            <p>
              Questions about privacy can go to the project mailbox on the{' '}
              <a href="/contact">contact page</a>.
            </p>
          </>
        )}
        {path === '/contact' && (
          <>
            <h1>Contact Axlion</h1>
            <p className="public-lede">
              For questions about this site — including safety or
              false-positive reports — use the project mailbox:
            </p>
            <p>
              <a href={`mailto:${PROJECT_EMAIL}`}>{PROJECT_EMAIL}</a>
            </p>
            <p>
              That is a project alias, not a personal address. Please do
              not send passwords, security codes, or payment information;
              Axlion will never ask for them.
            </p>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
