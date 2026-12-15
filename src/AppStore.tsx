import { useCallback, useEffect, useState } from 'react';
import { callFunction } from './lib';
import type { StoreAppDetail, StoreAppSummary } from './appstore';
import {
  APPSTORE_BROWSE_ONLY_LABEL,
  APPSTORE_CATEGORIES,
  APPSTORE_CREDIT,
  APPSTORE_LINUX_LABEL,
  APPSTORE_NO_APK_LABEL,
  apkEquivalentFor,
  flatpakInstallCommand,
  formatStoreBytes,
} from '../shared/appstore.mjs';

// App Store deep link (?app=appstore). BROWSE-ONLY (Afraz
// 2026-12-13: "make App Store install real apps not just open web
// version"): real installs happen inside AstraOS — the Linux
// guest's graphical apk App Store runs doas apk add, then adds a
// desktop icon + Launch. Here we show the Flathub catalog, map to
// the verified Alpine apk package when one exists, and say "no
// Alpine package" honestly when it does not. No launcher installs,
// no web-version shortcuts.

interface StoreListResponse { ok: boolean; apps: StoreAppSummary[] }
interface StoreDetailResponse { ok: boolean; app: StoreAppDetail }

type StoreSection = 'home' | 'installed' | string; // category name

export default function AppStore({
  onOpenAstraOS,
  initialQuery = '',
}: {
  onOpenAstraOS: () => void;
  /** Search staged from an MCP view link; runs once on mount. */
  initialQuery?: string;
}) {
  const [section, setSection] = useState<StoreSection>('home');
  const [popular, setPopular] = useState<StoreAppSummary[]>([]);
  const [trending, setTrending] = useState<StoreAppSummary[]>([]);
  const [results, setResults] = useState<StoreAppSummary[] | null>(null);
  const [resultsTitle, setResultsTitle] = useState('');
  const [query, setQuery] = useState(initialQuery);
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

  // MCP view link: run the staged search once so Afraz lands on the
  // exact results Claude saw. Gate already passed to reach here.
  useEffect(() => {
    if (initialQuery.trim()) void runSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    const apkPkg = apkEquivalentFor(app.id, app.name);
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
          {apkPkg
            ? <span className="store-installed-tag">Real apk: {apkPkg}</span>
            : <span className="muted small">No Alpine package</span>}
        </span>
      </button>
    );
  }

  function detailView(app: StoreAppDetail) {
    const command = flatpakInstallCommand(app.id);
    const apkPkg = apkEquivalentFor(app.id, app.name);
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
          <h4>Install the real app in AstraOS</h4>
          <p className="honest-note">{APPSTORE_BROWSE_ONLY_LABEL}</p>
          {apkPkg ? (
            <>
              <p>
                Real Alpine package: <code className="store-command">{apkPkg}</code>
              </p>
              <p className="honest-note">
                In AstraOS: App Store → search “{apkPkg}” → Install. That runs
                doas apk add {apkPkg} in the guest, then adds a desktop icon
                with Launch. Internet mode must be on.
              </p>
              <div className="field-row">
                <button type="button" className="primary-button" onClick={onOpenAstraOS}>
                  Open AstraOS to install
                </button>
              </div>
            </>
          ) : (
            <p className="honest-note">{APPSTORE_NO_APK_LABEL}</p>
          )}
        </section>

        <section className="store-install-box">
          <h4>Flatpak (Fedora / 64-bit Linux only)</h4>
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

        {detail ? detailView(detail) : results && section !== 'home' ? (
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
