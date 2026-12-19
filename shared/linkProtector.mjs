// Axlion link protector — heuristic danger check before a link opens.
//
// Honest scope: this never fetches the URL and is NOT an antivirus
// scan. It scores the link itself (host, scheme, path, download type,
// brand impersonation, obfuscation tricks) and warns before opening
// when the pattern looks like phishing / malware delivery. A clean
// score means "no red flags in the link", never "guaranteed safe".

const BRANDS = {
  paypal: ['paypal.com'],
  google: ['google.com', 'youtube.com', 'gmail.com'],
  apple: ['apple.com', 'icloud.com'],
  microsoft: ['microsoft.com', 'live.com', 'outlook.com', 'office.com'],
  amazon: ['amazon.com', 'amazon.co.uk', 'amazon.ca', 'amazon.de'],
  netflix: ['netflix.com'],
  facebook: ['facebook.com', 'fb.com', 'meta.com'],
  instagram: ['instagram.com'],
  whatsapp: ['whatsapp.com'],
  discord: ['discord.com', 'discord.gg'],
  roblox: ['roblox.com'],
  steam: ['steampowered.com', 'steamcommunity.com'],
  github: ['github.com'],
  binance: ['binance.com'],
  coinbase: ['coinbase.com'],
  chase: ['chase.com'],
  wellsfargo: ['wellsfargo.com'],
  bankofamerica: ['bankofamerica.com'],
};

const SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly',
  'rebrand.ly', 'cutt.ly', 'shorturl.at', 'rb.gy', 's.id', 'v.gd',
]);

const RISKY_TLDS = new Set([
  'zip', 'mov', 'top', 'xyz', 'click', 'link', 'icu', 'buzz', 'gq', 'tk',
  'ml', 'cf', 'ga', 'work', 'rest', 'quest', 'sbs', 'cfd', 'lol', 'monster',
]);

const EXECUTABLE_EXTS = new Set([
  'exe', 'msi', 'dmg', 'pkg', 'apk', 'bat', 'cmd', 'ps1', 'scr', 'com',
  'vbs', 'jse', 'wsf', 'jar', 'hta', 'reg', 'dll', 'sh', 'deb', 'rpm',
  'iso', 'img', 'bin', 'run', 'appimage',
]);

const LURE_WORDS = [
  'login', 'log-in', 'signin', 'sign-in', 'verify', 'verification',
  'secure', 'security-check', 'account-update', 'update-account',
  'confirm', 'password', 'wallet', 'free-gift', 'gift-card', 'winner',
  'prize', 'claim', 'bonus', 'airdrop', 'giveaway', 'urgent',
  'suspended', 'unlock', 'recover-account', 'billing-update',
];

const TWO_PART_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'com.au', 'net.au', 'co.nz', 'com.br', 'co.in',
  'com.mx', 'co.jp', 'com.sg', 'com.hk', 'co.za',
]);

function registrableDomain(host) {
  const labels = host.split('.').filter(Boolean);
  if (labels.length <= 2) return host;
  const lastTwo = labels.slice(-2).join('.');
  return TWO_PART_SUFFIXES.has(lastTwo)
    ? labels.slice(-3).join('.')
    : lastTwo;
}

function isOfficialHost(host) {
  return Object.values(BRANDS).flat().some(
    (d) => host === d || host.endsWith(`.${d}`),
  );
}

function deLeet(text) {
  return text
    .toLowerCase()
    .replace(/0/g, 'o').replace(/1/g, 'l').replace(/3/g, 'e')
    .replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't')
    .replace(/\$/g, 's').replace(/@/g, 'a');
}

function looksRandom(label) {
  if (label.length < 14) return false;
  const letters = label.replace(/[^a-z]/g, '');
  if (!letters) return false;
  const vowels = (letters.match(/[aeiou]/g) || []).length;
  const digits = (label.match(/\d/g) || []).length;
  return vowels / letters.length < 0.22 || digits / label.length > 0.35;
}

/**
 * Score a link before opening it.
 * Returns { url, host, score (0-100), level, shouldWarn, reasons }
 * where reasons are { code, points, text } in plain language.
 */
export function assessLink(raw) {
  const input = String(raw ?? '').trim();
  const reasons = [];
  const add = (code, points, text) => reasons.push({ code, points, text });
  const finish = (url, host) => {
    const score = Math.max(0, Math.min(100,
      reasons.reduce((sum, r) => sum + r.points, 0)));
    const level = score >= 55 ? 'danger' : score >= 25 ? 'caution' : 'safe';
    return {
      url, host, score, level,
      shouldWarn: level !== 'safe',
      reasons: [...reasons].sort((a, b) => b.points - a.points),
    };
  };

  if (!input) {
    add('empty', 100, 'Empty link — nothing to open.');
    return finish(input, '');
  }

  // Dangerous schemes run code or read local files; never open silently.
  const scheme = input.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (scheme && !['http', 'https'].includes(scheme)) {
    add('scheme', 100,
      `"${scheme}:" links can run code or read files on the device instead of opening a web page.`);
    return finish(input, '');
  }

  let url;
  try {
    url = new URL(scheme ? input : `https://${input}`);
  } catch {
    add('unparseable', 60, 'This link is malformed and cannot be checked.');
    return finish(input, '');
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const domain = registrableDomain(host);
  const official = isOfficialHost(host);
  const pathAndQuery = `${url.pathname}${url.search}`.toLowerCase();
  const hostAndPath = `${host}${pathAndQuery}`;

  if (url.username || url.password || input.includes('@') && !official) {
    add('credentials', 45,
      'The link hides the real destination behind an "@" / embedded login trick.');
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    add('ip-host', 35,
      'The link goes to a raw IP address instead of a named website — common for throwaway scam/malware servers.');
  }
  if (host.includes('xn--')) {
    add('punycode', 35,
      'The domain uses punycode (xn--), which can disguise look-alike letters to fake a real site.');
  }
  if (/[^\x00-\x7f]/.test(host)) {
    add('unicode-host', 30,
      'The domain contains look-alike non-English letters that can fake a real site name.');
  }

  // Brand impersonation: brand name present, but the real domain is not theirs.
  if (!official) {
    for (const [brand, domains] of Object.entries(BRANDS)) {
      const inHost = deLeet(host).includes(brand);
      const inPath = deLeet(pathAndQuery).includes(brand);
      if (inHost) {
        add('brand-impersonation', 55,
          `It uses the name "${brand}" but the real domain is ${domain}, not ${domains[0]}. Classic fake-login pattern.`);
        break;
      }
      if (inPath && LURE_WORDS.some((w) => hostAndPath.includes(w))) {
        add('brand-in-path', 30,
          `It mentions "${brand}" with login/verify wording, but the real domain is ${domain}, not ${domains[0]}.`);
        break;
      }
    }
  }

  // Download that can install/run something = virus delivery pattern.
  const fileName = url.pathname.split('/').filter(Boolean).pop() || '';
  const exts = fileName.toLowerCase().split('.').slice(1);
  const lastExt = exts[exts.length - 1];
  if (EXECUTABLE_EXTS.has(lastExt)) {
    add('executable-download', 55,
      `This link downloads a ".${lastExt}" file that can install or run programs — the main way viruses arrive. Only open it if you asked for this exact file from a source you trust.`);
    if (exts.length >= 2) {
      add('double-extension', 25,
        `The file name "${fileName}" hides its real type behind a double extension.`);
    }
  }

  if (SHORTENERS.has(domain)) {
    add('shortener', 30,
      'This is a shortened link — the real destination is hidden until it opens.');
  }
  const tld = host.split('.').pop();
  if (RISKY_TLDS.has(tld) && !official) {
    add('risky-tld', 15,
      `The ".${tld}" ending is heavily abused by scam and malware sites.`);
  }
  if (url.protocol === 'http:') {
    const sensitive = LURE_WORDS.some((w) => hostAndPath.includes(w));
    add('http', sensitive ? 35 : 15, sensitive
      ? 'It asks for login/account stuff over plain http — anything typed can be read or changed in transit.'
      : 'Plain http, not https — the connection is not encrypted.');
  }
  if (url.port && !['80', '443'].includes(url.port)) {
    add('odd-port', 15, `It connects on unusual port ${url.port} instead of the normal web port.`);
  }

  const labels = host.split('.').filter(Boolean);
  if (labels.length >= 5) {
    add('many-subdomains', 15,
      'The address stacks many subdomains, a trick to bury the real domain where nobody looks.');
  }
  if ((host.match(/-/g) || []).length >= 3 && !official) {
    add('many-hyphens', 10, 'The domain is stuffed with hyphens, typical of throwaway fake sites.');
  }
  if (labels.some(looksRandom) && !official) {
    add('random-host', 15, 'Part of the domain looks randomly generated, like auto-created scam infrastructure.');
  }
  const lures = LURE_WORDS.filter((w) => hostAndPath.includes(w));
  if (lures.length >= 2 && !official) {
    add('lure-words', 20,
      `It piles on pressure words (${lures.slice(0, 3).join(', ')}) — phishing pages do this to rush you.`);
  } else if (lures.length === 1 && !official && RISKY_TLDS.has(tld)) {
    add('lure-words', 10, `It uses pressure wording ("${lures[0]}") on a risky domain ending.`);
  }
  if (input.length > 220) {
    add('very-long', 10, 'The link is unusually long, which can hide the real destination and tracking payloads.');
  }
  if ((input.match(/%[0-9a-f]{2}/gi) || []).length >= 6) {
    add('heavy-encoding', 10, 'The link is heavily percent-encoded, which obscures where it really goes.');
  }
  for (const key of ['url', 'redirect', 'redirect_url', 'next', 'return', 'target', 'goto']) {
    const v = url.searchParams.get(key);
    if (v && /^https?:\/\//i.test(v)) {
      add('open-redirect', 20,
        `It bounces through this site to another address (${v.slice(0, 80)}…) via a "${key}" parameter.`);
      break;
    }
  }

  // A verified official domain with no download/scheme red flags is
  // trusted: drop weak signals so real Google/PayPal never nags.
  if (official) {
    const strong = reasons.filter((r) =>
      ['executable-download', 'double-extension', 'scheme'].includes(r.code));
    reasons.length = 0;
    reasons.push(...strong);
  }

  return finish(url.toString(), host);
}

export const LINK_PROTECTOR_NOTE =
  'Heuristic check of the link itself — not an antivirus scan. No red flags does not guarantee a page is safe; never type passwords or run downloads from a page you did not expect.';
