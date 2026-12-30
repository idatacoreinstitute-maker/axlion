// Public pages (SmartScreen fix, four-of-four 2026-12-30): the root
// page explains what Axlion is with NO code field, so a first-time
// visitor (or a browser safety scanner) does not meet a bare code
// prompt. The owner's lock screen lives at /unlock. These pages are
// public information only — no app data, no gate bypass; gated APIs
// still refuse without the code.

export const PUBLIC_PATHS = ['/', '/about', '/privacy', '/contact'] as const;
export type PublicPath = (typeof PUBLIC_PATHS)[number];

export const PROJECT_EMAIL = 'officiaxlion@atomicmail.io';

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
        calls, remote access, or software installs.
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
              and Grolo video generation — all in the browser, with
              nothing to download or install.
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
              <a href="/unlock">/unlock</a>. There are no public accounts,
              no sign-up, and nothing to buy or install.
            </p>
            <p>
              Axlion never asks for payment, phone calls, remote access,
              or software installs. If a page claiming to be Axlion asks
              for any of those, it is not this app.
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
              <li>No payment details, phone numbers, or installs are ever requested.</li>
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
