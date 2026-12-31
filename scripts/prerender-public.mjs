// Per-route static fallback for the public pages (approved
// 2026-12-30): /, /about, /privacy, /contact used to serve
// byte-identical no-JS HTML (the SPA shell), so a crawler that does
// not render JS saw four copies of the landing page. After
// `vite build`, this writes dist/about/index.html,
// dist/privacy/index.html and dist/contact/index.html from the built
// shell with distinct title/meta/canonical and real static content
// for that route. The JS bundle still boots on top and renders the
// same page (src/PublicSite.tsx); the gate at /unlock is untouched.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

const NAV =
  '<p><a href="/">Home</a> · <a href="/about">About</a> · ' +
  '<a href="/privacy">Privacy</a> · <a href="/contact">Contact</a> · ' +
  '<a href="/unlock">Open Axlion</a></p>';
const STYLE =
  'font-family:system-ui,sans-serif;max-width:42rem;margin:4rem auto;' +
  'padding:0 1rem;line-height:1.6;color:#1f2321';

export const PUBLIC_PAGES = [
  {
    route: 'about',
    title: 'About Axlion — private personal AI app',
    description:
      'About Axlion: a personal AI app built by its owner — chat, tools, files, website-building agents, and Grolo video, locked behind a security code. No public accounts; free Self-Host downloads for Windows and macOS are in Updates on the home page.',
    body:
      '<h1>About Axlion</h1>' +
      '<p>Axlion is a personal AI app built by its owner, not a public product launch. It is a private workspace for chat, tools, files, website-building agents, and Grolo video.</p>' +
      '<p>Everything inside the app sits behind the owner\'s security code, entered fresh on every load at <a href="/unlock">/unlock</a>. There are no public accounts, no sign-up. The free Axlion Self-Host downloads for Windows and macOS live in <a href="/#updates">Updates</a> on the home page.</p>' +
      '<p>Axlion never asks for payment, phone calls, or remote access. If a page claiming to be Axlion asks for any of those, it is not this app.</p>',
  },
  {
    route: 'privacy',
    title: 'Axlion privacy — private by design',
    description:
      'Axlion privacy: the app is locked behind the owner\'s security code on every fresh load, APIs refuse requests without it, and the public site collects no account information.',
    body:
      '<h1>Axlion privacy</h1>' +
      '<p>Axlion is private by design: the app is locked behind the owner\'s security code, and this public site collects no account information.</p>' +
      '<ul>' +
      '<li>The security code is asked on every fresh load and is not stored in cookies or browser storage.</li>' +
      '<li>App APIs refuse requests without the code.</li>' +
      '<li>Chats and files inside the app belong to the owner and are not published on these public pages.</li>' +
      '<li>No payment details or phone numbers are ever requested.</li>' +
      '</ul>' +
      '<p>Questions about privacy can go to the project mailbox on the <a href="/contact">contact page</a>.</p>',
  },
  {
    route: 'contact',
    title: 'Contact Axlion — project mailbox',
    description:
      'Contact Axlion through the project mailbox for questions about this site, including safety or false-positive reports. A project alias, not a personal address.',
    body:
      '<h1>Contact Axlion</h1>' +
      '<p>For questions about this site — including safety or false-positive reports — use the project mailbox:</p>' +
      '<p><a href="mailto:officiaxlion@atomicmail.io">officiaxlion@atomicmail.io</a></p>' +
      '<p>That is a project alias, not a personal address. Please do not send passwords, security codes, or payment information; Axlion will never ask for them.</p>',
  },
];

function setMeta(html, attr, name, value) {
  const re = new RegExp(`(<meta ${attr}="${name}" content=")[^"]*(")`);
  if (!re.test(html)) throw new Error(`meta ${name} not found in shell`);
  return html.replace(re, `$1${value}$2`);
}

export function renderPublicPage(shellHtml, page) {
  const url = `https://axlion.vercel.app/${page.route}`;
  let html = shellHtml;
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${page.title}</title>`);
  html = setMeta(html, 'name', 'description', page.description);
  html = setMeta(html, 'property', 'og:title', page.title);
  html = setMeta(html, 'property', 'og:description', page.description);
  html = setMeta(html, 'property', 'og:url', url);
  html = setMeta(html, 'name', 'twitter:title', page.title);
  html = setMeta(html, 'name', 'twitter:description', page.description);
  html = html.replace(
    /<link rel="canonical" href="[^"]*" \/>/,
    `<link rel="canonical" href="${url}" />`,
  );
  // Absolute asset paths: this file is served at /<route> (and must
  // also work if a host serves it at /<route>/), where the shell's
  // relative ./assets would resolve one level too deep.
  html = html.replaceAll('"./assets/', '"/assets/');
  html = html.replaceAll('"./favicon.svg"', '"/favicon.svg"');
  const fallback =
    `<div id="root">\n      <!-- Static ${page.route} fallback ` +
    `(replaced when the app boots): distinct no-JS content for ` +
    `/${page.route}, no code field. The owner's lock screen is ` +
    `at /unlock. -->\n      <main style="${STYLE}">${page.body}${NAV}</main>\n    </div>`;
  if (!/<div id="root">[\s\S]*?<\/div>\s*<noscript>/.test(html)) {
    throw new Error('root fallback block not found in shell');
  }
  html = html.replace(/<div id="root">[\s\S]*?<\/div>(\s*<noscript>)/, `${fallback}$1`);
  html = html.replace(
    /<noscript>[\s\S]*?<\/noscript>/,
    `<noscript><main style="${STYLE}">${page.body}${NAV}` +
      '<p>Axlion needs JavaScript to run the app itself.</p></main></noscript>',
  );
  return html;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const shell = readFileSync(join(dist, 'index.html'), 'utf8');
  for (const page of PUBLIC_PAGES) {
    const dir = join(dist, page.route);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), renderPublicPage(shell, page));
    console.log(`prerendered /${page.route} -> dist/${page.route}/index.html`);
  }
}
