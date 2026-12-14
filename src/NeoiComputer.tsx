// Headless Neoi computers UI (text console only, no image stream): one isolated workspace per Neoi
// inside the shared AstraOS guest (see src/neoiComputer.ts for
// the honest architecture + safety rules). Every command needs
// Afraz approval; approved commands run over guest serial when
// AstraOS is booted and queue honestly when it is not. Output
// is captured back from serial markers to the owning Neoi only.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { load, save, type View } from './lib';
import { isLinuxTerminalRunning, sendLinuxCommand, subscribeLinuxSerial } from './linux';
import type { Neoi } from './neois';
import {
  NEOI_COMPUTER_NOTE,
  NEOI_HEADLESS_TOOLS,
  buildNeoiHeadlessContext,
  approveNeoiCommand,
  completeNeoiCommand,
  computerStatus,
  createNeoiComputer,
  enqueueNeoiCommand,
  extractCommandOutput,
  fileSyncCommand,
  launchAppRequest,
  markNeoiCommandSent,
  nextApprovedCommand,
  parseNeoiComputers,
  rejectNeoiCommand,
  upsertComputerFile,
  validateWorkspacePath,
  wrapGuestCommand,
  type NeoiComputer,
} from './neoiComputer';

interface Props {
  ownerId: string;
  neois: Neoi[];
  onNotice: (notice: string) => void;
  onOpenView: (view: View) => void;
}

export function neoiComputersKey(ownerId: string): string {
  return `neoi-computers:${ownerId}`;
}

const STATUS_LABEL: Record<string, string> = {
  online: '● AstraOS online — approved commands run now',
  'queued-offline': '◐ AstraOS offline — approved commands are queued',
  offline: '○ AstraOS offline — open AstraOS to boot the guest',
};

export default function NeoiComputers({ ownerId, neois, onNotice, onOpenView }: Props) {
  const storageKey = neoiComputersKey(ownerId);
  const [computers, setComputers] = useState<Record<string, NeoiComputer>>(() =>
    parseNeoiComputers(load(storageKey, null), ownerId, neois.map((n) => n.id)),
  );
  const computersRef = useRef(computers);
  computersRef.current = computers;
  const [selectedId, setSelectedId] = useState<string>('');
  const [guestOnline, setGuestOnline] = useState(isLinuxTerminalRunning());
  const [command, setCommand] = useState('');
  const [filePath, setFilePath] = useState('notes.txt');
  const [fileContent, setFileContent] = useState('');
  const serialRef = useRef('');
  const activeRef = useRef<{ neoiId: string; requestId: string } | null>(null);

  const persist = useCallback(
    (next: Record<string, NeoiComputer>) => {
      computersRef.current = next;
      setComputers(next);
      save(storageKey, next);
    },
    [storageKey],
  );

  // Owner/roster change: reload that owner's computers only.
  useEffect(() => {
    persist(parseNeoiComputers(load(storageKey, null), ownerId, neois.map((n) => n.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, ownerId]);

  const selected = useMemo(
    () => neois.find((n) => n.id === selectedId) ?? neois[0] ?? null,
    [neois, selectedId],
  );
  const computer: NeoiComputer | null = selected
    ? computers[selected.id] ?? createNeoiComputer(selected.id, ownerId)
    : null;

  const update = useCallback(
    (neoiId: string, fn: (c: NeoiComputer) => NeoiComputer) => {
      const current =
        computersRef.current[neoiId] ?? createNeoiComputer(neoiId, ownerId);
      persist({ ...computersRef.current, [neoiId]: fn(current) });
    },
    [ownerId, persist],
  );

  /** Send the oldest approved command across all Neois, one at a time. */
  const pumpQueue = useCallback(() => {
    if (activeRef.current || !isLinuxTerminalRunning()) return;
    for (const c of Object.values(computersRef.current)) {
      const next = nextApprovedCommand(c);
      if (!next) continue;
      const wrapped = wrapGuestCommand(c, next);
      if (!sendLinuxCommand(wrapped)) return;
      activeRef.current = { neoiId: c.neoiId, requestId: next.id };
      serialRef.current = '';
      update(c.neoiId, (comp) => markNeoiCommandSent(comp, next.id));
      // Hung command must not block the queue forever.
      const sentId = next.id;
      const sentNeoi = c.neoiId;
      setTimeout(() => {
        if (activeRef.current?.requestId !== sentId) return;
        activeRef.current = null;
        update(sentNeoi, (comp) =>
          completeNeoiCommand(
            comp, sentId,
            'Timed out after 120s waiting for guest output. The command may still be running in AstraOS.',
            false,
          ),
        );
        pumpQueue();
      }, 120_000);
      return;
    }
  }, [update]);

  // Guest online polling + queue pump when it comes up.
  useEffect(() => {
    const timer = setInterval(() => {
      const online = isLinuxTerminalRunning();
      setGuestOnline(online);
      if (online) pumpQueue();
    }, 2000);
    return () => clearInterval(timer);
  }, [pumpQueue]);

  // Capture output for the active command from serial markers.
  useEffect(
    () =>
      subscribeLinuxSerial((chunk) => {
        const active = activeRef.current;
        if (!active) return;
        serialRef.current = (serialRef.current + chunk).slice(-40000);
        const result = extractCommandOutput(serialRef.current, active.requestId);
        if (!result.done) return;
        activeRef.current = null;
        update(active.neoiId, (c) =>
          completeNeoiCommand(c, active.requestId, result.output, result.ok),
        );
        setTimeout(pumpQueue, 300);
      }),
    [pumpQueue, update],
  );

  if (!selected || !computer) {
    return (
      <section className="panel">
        <h2>Headless Neoi computers</h2>
        <p className="muted">Add a Neoi first — each one gets its own headless text-only computer.</p>
      </section>
    );
  }

  const status = computerStatus(computer, guestOnline);
  const pending = computer.queue.filter((r) => r.status === 'pending-approval');

  function queueOwnCommand() {
    if (!command.trim()) return;
    update(selected!.id, (c) => {
      const { computer: next, request } = enqueueNeoiCommand(c, {
        command,
        reason: 'Typed by Afraz',
        source: 'afraz',
      });
      // Afraz typed it: that is the approval, unless hard-blocked.
      return request.status === 'blocked'
        ? next
        : approveNeoiCommand(next, request.id);
    });
    setCommand('');
    setTimeout(pumpQueue, 100);
  }

  function saveFile() {
    const result = upsertComputerFile(computer!, filePath, fileContent);
    if ('error' in result) {
      onNotice(result.error);
      return;
    }
    update(selected!.id, () => result.computer);
    onNotice(`Saved ${filePath} in ${selected!.name}'s workspace mirror on this device.`);
  }

  function syncFile() {
    const file = computer!.files.find((f) => f.path === filePath) ?? {
      path: filePath,
      content: fileContent,
      updatedAt: Date.now(),
    };
    const result = fileSyncCommand(computer!, file);
    if ('error' in result) {
      onNotice(result.error);
      return;
    }
    update(selected!.id, (c) =>
      enqueueNeoiCommand(c, {
        command: result.command,
        reason: `Sync file ${file.path} into guest workspace`,
        source: 'file-sync',
      }).computer,
    );
    onNotice('File sync queued — approve it below to write into the guest.');
  }

  return (
    <section className="panel">
      <h2>Headless Neoi computers</h2>
      <p className="muted">{NEOI_COMPUTER_NOTE}</p>
      <div className="export-actions" role="tablist" aria-label="Neoi computers">
        {neois.map((n) => (
          <button
            key={n.id}
            role="tab"
            aria-selected={n.id === selected.id}
            className={n.id === selected.id ? 'primary-button' : 'ghost-button'}
            onClick={() => setSelectedId(n.id)}
          >
            {n.name}
            {computers[n.id]?.queue.some((r) => r.status === 'pending-approval')
              ? ' •'
              : ''}
          </button>
        ))}
      </div>
      <p className="muted small">
        {selected.name}&rsquo;s headless computer · text/serial only, no screen · home <code>{computer.home}</code> ·{' '}
        {STATUS_LABEL[status]}
        {!guestOnline && (
          <>
            {' '}
            <button className="ghost-button" onClick={() => onOpenView('astraos')}>
              Boot AstraOS
            </button>
          </>
        )}
      </p>

      <h3>Text console (headless)</h3>
      <div className="field-row">
        <label className="field">
          <span>Command in {selected.name}&rsquo;s workspace</span>
          <input
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && queueOwnCommand()}
            placeholder="ls -la"
            spellCheck={false}
          />
        </label>
        <button className="primary-button" onClick={queueOwnCommand}>
          Run (your approval)
        </button>
      </div>
      <div className="export-actions">
        {Object.entries(NEOI_HEADLESS_TOOLS).map(([key, app]) => (
          <button
            key={key}
            className="ghost-button"
            onClick={() => {
              const result = launchAppRequest(computer, key);
              if ('error' in result) onNotice(result.error);
              else {
                update(selected.id, () => result.computer);
                onNotice(`${app.label} queued — approve it below.`);
              }
            }}
          >
            {app.label}
          </button>
        ))}
      </div>

      <h3>Command queue {pending.length ? `(${pending.length} waiting for you)` : ''}</h3>
      {computer.queue.length === 0 ? (
        <p className="muted">No commands yet. Neois request commands here during team runs.</p>
      ) : (
        <ul className="job-list">
          {[...computer.queue].reverse().map((r) => (
            <li key={r.id} className="job-card">
              <div className="job-head">
                <code style={{ wordBreak: 'break-all' }}>{r.command}</code>
                <span className="badge">{r.status}</span>
              </div>
              <p className="muted small">
                {r.source}
                {r.reason ? ` · ${r.reason}` : ''}
              </p>
              {r.error && <p className="error-note">{r.error}</p>}
              {r.output && <pre className="file-content">{r.output}</pre>}
              {r.status === 'pending-approval' && (
                <div className="export-actions">
                  <button
                    className="primary-button"
                    onClick={() => {
                      update(selected.id, (c) => approveNeoiCommand(c, r.id));
                      setTimeout(pumpQueue, 100);
                    }}
                  >
                    Approve{guestOnline ? ' + run' : ' (queue until AstraOS boots)'}
                  </button>
                  <button
                    className="ghost-button danger"
                    onClick={() => update(selected.id, (c) => rejectNeoiCommand(c, r.id))}
                  >
                    Reject
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <h3>Files (workspace mirror on this device)</h3>
      {computer.files.length === 0 ? (
        <p className="muted">No files yet.</p>
      ) : (
        <div className="export-actions">
          {computer.files.map((f) => (
            <button
              key={f.path}
              className="ghost-button"
              onClick={() => {
                setFilePath(f.path);
                setFileContent(f.content);
              }}
            >
              {f.path}
            </button>
          ))}
        </div>
      )}
      <div className="field-row">
        <label className="field">
          <span>Path inside workspace</span>
          <input value={filePath} onChange={(e) => setFilePath(e.target.value)} spellCheck={false} />
        </label>
      </div>
      <label className="field">
        <span>Content</span>
        <textarea
          value={fileContent}
          onChange={(e) => setFileContent(e.target.value)}
          rows={5}
          spellCheck={false}
        />
      </label>
      <div className="export-actions">
        <button className="ghost-button" onClick={saveFile}>Save file</button>
        <button className="ghost-button" onClick={syncFile}>
          Sync to guest (needs approval)
        </button>
        <button
          className="ghost-button"
          onClick={() => {
            const checked = validateWorkspacePath(filePath);
            if ('error' in checked) {
              onNotice(checked.error);
              return;
            }
            update(selected.id, (c) =>
              enqueueNeoiCommand(c, {
                command: `cat '${computer.home}/${checked.path}'`,
                reason: `Read guest file ${checked.path}`,
                source: 'file-sync',
              }).computer,
            );
          }}
        >
          Read from guest (needs approval)
        </button>
      </div>

      <h3>What {selected.name} sees (headless text state)</h3>
      <pre className="file-content">
        {JSON.stringify(buildNeoiHeadlessContext(computer), null, 2)}
      </pre>

      {computer.log.length > 0 && (
        <>
          <h3>Log</h3>
          <pre className="file-content">
            {computer.log.slice(-15).map((e) => e.text).join('\n')}
          </pre>
        </>
      )}
    </section>
  );
}
