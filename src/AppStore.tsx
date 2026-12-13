import { useCallback, useEffect, useState } from 'react';
import { callFunction } from './lib';
import {
  isStoreAppInstalled,
  type InstalledStoreApp,
  type StoreAppDetail,
  type StoreAppSummary,
} from './appstore';
import {
  APPSTORE_CATEGORIES,
  APPSTORE_CREDIT,
  APPSTORE_LAUNCHER_LABEL,
  APPSTORE_LINUX_LABEL,
  APPSTORE_NO_HOMEPAGE_LABEL,
  flatpakInstallCommand,
  formatStoreBytes,
} from '../shared/appstore.mjs';
import { isLinuxTerminalRunning, sendLinuxCommand } from './linux';

// App Store window in AstraOS (Afraz 2026-12-13, "Back to the app
// store"). Real catalog data from Flathub — the Flatpak repository
// Fedora ships — through the gated /api/appstore proxy. Fedora /
// GNOME-Software-inspired layout in Axlion's white design with a
// Fedora blue accent; no Fedora/Flathub logos or assets.
//
// Install is two real, clearly labelled paths:
//  1. Install in AstraOS: a launcher icon on desktop/Start opening
//     the app's homepage/web version in the Browser. Not the binary.
//  2. Install in Linux: the real `flatpak install flathub <id>`
//     command for a real Linux machine (Fedora included),
//     copyable, and sendable to the Linux terminal when the guest
//     is booted — with the exact warning that it will fail inside
//     AstraOS Linux (32-bit Alpine; Flathub has no 32-bit builds).
//     The guest has its own graphical App Store (apk) + Browser
//     (Epiphany); guest installs need an internet mode on. Never
//     claims installed.

interface StoreListResponse { ok: boolean; apps: StoreAppSummary[] }
interface StoreDetailResponse { ok: boolean; app: StoreAppDetail }

type StoreSection = 'home' | 'installed' | string; // category name

export default function AppStore({
  installed,
  onInstall,
  onUninstall,
  onLaunch,
  onOpenLinux,
}: {
  installed: InstalledStoreApp[];
  onInstall: (app: StoreAppDetail) => void;
  onUninstall: (id: string) => void;
  onLaunch: (app: InstalledStoreApp) => void;
  onOpenLinux: () => void;
}) {
  const [section, setSection] = useState<StoreSection>('home');
  const [popular, setPopular] = useState<StoreAppSummary[]>([]);
  const [trending, setTrending] = useState<StoreAppSummary[]>([]);
  const [results, setResults] = useState<StoreAppSummary[] | null>(null);
  const [resultsTitle, setResultsTitle] = useState('');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<StoreAppDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadList = useCallback(async (body: Record<string, unknown>) => {
    const data = await callFunction<StoreListResponse>('appstore', { body });
    return data.apps;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.allSettled([
      loadList({ action: 'popular' }),
      loadList({ action: 'trending' }),
    ]).then(([pop, trend]) => {
      if (cancelled) return;
      if (pop.status === 'fulfilled') setPopular(pop.value);
      if (trend.status === 'fulfilled') setTrending(trend.value);
      if (pop.status === 'rejected' && trend.status === 'rejected') {
        setError(pop.reason instanceof Error ? pop.reason.message : String(pop.reason));
      }
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [loadList]);

  async function runSearch() {
    const q = query.trim();
    if (!q) return;
    setLoading(true);
    setError('');
    setDetail(null);
    try {
      setResults(await loadList({ action: 'search', query: q }));
      setResultsTitle(`Results for “${q}”`);
      setSection('search');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function openCategory(category: string) {
    setSection(category);
    setDetail(null);
    setError('');
    setLoading(true);
    try {
      setResults(await loadList({ action: 'category', category }));
      setResultsTitle(category);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function openDetail(id: string) {
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const data = await callFunction<StoreDetailResponse>('appstore', {
        body: { action: 'detail', appId: id },
      });
      setDetail(data.app);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function appCard(app: StoreAppSummary) {
    const isInstalled = isStoreAppInstalled(installed, app.id);
    return (
      <button
        key={app.id}
        type="button"
        className="store-card"
        onClick={() => void openDetail(app.id)}
        aria-label={`Open ${app.name} in App Store`}
      >
        {app.icon ? (
          <img className="store-card-icon" src={app.icon} alt="" loading="lazy" />
        ) : (
          <span className="store-card-icon store-card-icon-fallback" aria-hidden="true">▦</span>
        )}
        <span className="store-card-text">
          <strong>{app.name}</strong>
          <span className="muted small">{app.summary}</span>
          {isInstalled && <span className="store-installed-tag">Installed in AstraOS</span>}
        </span>
      </button>
    );
  }

  function detailView(app: StoreAppDetail) {
    const isInstalled = isStoreAppInstalled(installed, app.id);
    const command = flatpakInstallCommand(app.id);
    const linuxRunning = isLinuxTerminalRunning();
    return (
      <div className="store-detail">
        <button type="button" className="ghost-button" onClick={() => setDetail(null)}>
          ← Back to store
        </button>
        <div className="store-detail-head">
          {app.icon ? (
            <img className="store-detail-icon" src={app.icon} alt="" />
          ) : (
            <span className="store-detail-icon store-card-icon-fallback" aria-hidden="true">▦</span>
          )}
          <div>
            <h3>{app.name}</h3>
            <p className="muted">{app.summary}</p>
            <p className="muted small">
              {[app.developer, app.version && `Version ${app.version}`, app.license]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <p className="muted small">
              {[
                formatStoreBytes(app.downloadSize) && `Download ${formatStoreBytes(app.downloadSize)}`,
                formatStoreBytes(app.installedSize) && `Installed ${formatStoreBytes(app.installedSize)}`,
                app.id,
              ].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>

        {app.screenshots.length > 0 && (
          <div className="store-shots" aria-label={`${app.name} screenshots`}>
            {app.screenshots.map((src) => (
              <img key={src} src={src} alt="" loading="lazy" />
            ))}
          </div>
        )}
        {app.description && <p className="store-description">{app.description}</p>}

        <section className="store-install-box">
          <h4>Install in AstraOS</h4>
          <p className="honest-note">{APPSTORE_LAUNCHER_LABEL}</p>
          {!app.homepage && <p className="honest-note">{APPSTORE_NO_HOMEPAGE_LABEL}</p>}
          <div className="field-row">
            {isInstalled ? (
              <>
                <button
                  type="button"
                  className="primary-button"
                  disabled={!app.homepage}
                  onClick={() => {
                    const entry = installed.find((a) => a.id === app.id);
                    if (entry) onLaunch(entry);
                  }}
                >
                  Open launcher
                </button>
                <button type="button" className="ghost-button" onClick={() => onUninstall(app.id)}>
                  Uninstall launcher
                </button>
              </>
            ) : (
              <button type="button" className="primary-button" onClick={() => onInstall(app)}>
                Install in AstraOS
              </button>
            )}
          </div>
        </section>

        <section className="store-install-box">
          <h4>Install in Linux</h4>
          <p className="honest-note">{APPSTORE_LINUX_LABEL}</p>
          {command && <code className="store-command">{command}</code>}
          <div className="field-row">
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                if (!command) return;
                void navigator.clipboard?.writeText(command).then(
                  () => setNotice('Flatpak command copied.'),
                  () => setNotice('Copy failed — select the command text manually.'),
                );
              }}
            >
              Copy command
            </button>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                if (!command) return;
                if (sendLinuxCommand(command)) {
                  setNotice(
                    'Command sent to the Linux terminal. Expect it to fail there ' +
                    '(flatpak/Flathub has no 32-bit build for AstraOS Linux; ' +
                    'use the guest App Store (apk) with an internet mode on) — ' +
                    'that error is the honest state.',
                  );
                  onOpenLinux();
                } else {
                  setNotice('Linux is not running. Boot Linux first, then send the command.');
                  onOpenLinux();
                }
              }}
            >
              {linuxRunning ? 'Send to Linux terminal' : 'Open Linux to send command'}
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="panel-scroll">
      <section className="panel store-panel">
        <div className="panel-head">
          <div>
            <h2>App Store</h2>
            <p className="muted">{APPSTORE_CREDIT}</p>
          </div>
        </div>

        <form
          className="field-row store-search"
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch();
          }}
        >
          <input
            className="grow"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Linux apps…"
            aria-label="Search Linux apps"
            maxLength={80}
          />
          <button className="primary-button" type="submit" disabled={loading || !query.trim()}>
            Search
          </button>
        </form>

        <div className="store-chips" role="tablist" aria-label="App Store sections">
          <button
            type="button"
            role="tab"
            aria-selected={section === 'home'}
            className={`store-chip${section === 'home' ? ' active' : ''}`}
            onClick={() => { setSection('home'); setDetail(null); setResults(null); }}
          >
            Home
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'installed'}
            className={`store-chip${section === 'installed' ? ' active' : ''}`}
            onClick={() => { setSection('installed'); setDetail(null); }}
          >
            Installed ({installed.length})
          </button>
          {APPSTORE_CATEGORIES.map((category) => (
            <button
              key={category}
              type="button"
              role="tab"
              aria-selected={section === category}
              className={`store-chip${section === category ? ' active' : ''}`}
              onClick={() => void openCategory(category)}
            >
              {category}
            </button>
          ))}
        </div>

        {error && <p className="error-note">{error}</p>}
        {notice && <p className="honest-note" role="status">{notice}</p>}
        {loading && <p className="muted" role="status">Loading real catalog data from Flathub…</p>}

        {detail ? detailView(detail) : section === 'installed' ? (
          <>
            <h3>Installed in AstraOS</h3>
            <p className="honest-note">{APPSTORE_LAUNCHER_LABEL}</p>
            {installed.length === 0 ? (
              <p className="muted">Nothing installed yet. Pick an app and tap Install in AstraOS.</p>
            ) : (
              <div className="store-grid">
                {installed.map((app) => (
                  <div key={app.id} className="store-card store-installed-card">
                    {app.icon ? (
                      <img className="store-card-icon" src={app.icon} alt="" loading="lazy" />
                    ) : (
                      <span className="store-card-icon store-card-icon-fallback" aria-hidden="true">▦</span>
                    )}
                    <span className="store-card-text">
                      <strong>{app.name}</strong>
                      <span className="muted small">{app.summary}</span>
                      <span className="field-row">
                        <button
                          type="button"
                          className="primary-button"
                          disabled={!app.homepage}
                          onClick={() => onLaunch(app)}
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={() => void openDetail(app.id)}
                        >
                          Details
                        </button>
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={() => onUninstall(app.id)}
                        >
                          Uninstall
                        </button>
                      </span>
                      {!app.homepage && (
                        <span className="muted small">{APPSTORE_NO_HOMEPAGE_LABEL}</span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : results && section !== 'home' ? (
          <>
            <h3>{resultsTitle}</h3>
            {results.length === 0 && !loading ? (
              <p className="muted">No apps found. Try another search.</p>
            ) : (
              <div className="store-grid">{results.map(appCard)}</div>
            )}
          </>
        ) : (
          <>
            <h3>Popular</h3>
            <div className="store-grid">{popular.map(appCard)}</div>
            <h3>Trending</h3>
            <div className="store-grid">{trending.map(appCard)}</div>
            {!loading && popular.length === 0 && trending.length === 0 && !error && (
              <p className="muted">Catalog came back empty. Search above, or reopen the store.</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
