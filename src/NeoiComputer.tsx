// Personal Arkon VM UI (text console only, no image stream, no
// display): each Arkon powers its OWN headless v86 VM on demand
// (src/neoiVm.ts), one at a time. Every command needs Afraz
// approval; approved commands run over that VM's serial when
// powered on and queue honestly when off. Output is captured
// back from serial markers to the owning Arkon only.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { load, save, type View } from './lib';
import { LINUX_NET_MODE_LABELS, type LinuxNetMode } from './linux';
import { detectVmDevice, neoiVmManager, type NeoiVmRuntimeState } from './neoiVm';
import type { Arkon } from './neois';
import {
  NEOI_COMPUTER_NOTE,
  NEOI_HEADLESS_TOOLS,
  NEOI_VM_CPU_LABEL,
  NEOI_VM_GUEST_LABEL,
  NEOI_VM_RAM_OPTIONS_MB,
  defaultNeoiVmRamMb,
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
  type NeoiVmRamMb,
} from './neoiComputer';

interface Props {
  ownerId: string;
  neois: Arkon[];
  onNotice: (notice: string) => void;
  onOpenView: (view: View) => void;
}

export function neoiComputersKey(ownerId: string): string {
  return `neoi-computers:${ownerId}`;
}

const STATUS_LABEL: Record<string, string> = {
  online: '● VM running — approved commands run now',
  'queued-offline': '◐ VM off — approved commands are queued until power-on',
  offline: '○ VM off — power it on to run commands',
};

function makeComputer(neoiId: string, ownerId: string): NeoiComputer {
  return createNeoiComputer(neoiId, ownerId, {
    ramMb: defaultNeoiVmRamMb(detectVmDevice()),
  });
}

export default function NeoiComputers({ ownerId, neois, onNotice }: Props) {
  const storageKey = neoiComputersKey(ownerId);
  const [computers, setComputers] = useState<Record<string, NeoiComputer>>(() =>
    parseNeoiComputers(load(storageKey, null), ownerId, neois.map((n) => n.id)),
  );
  const computersRef = useRef(computers);
  computersRef.current = computers;
  const [selectedId, setSelectedId] = useState<string>('');
  const [vmState, setVmState] = useState<NeoiVmRuntimeState>(neoiVmManager.getState());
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
    ? computers[selected.id] ?? makeComputer(selected.id, ownerId)
    : null;

  const update = useCallback(
    (neoiId: string, fn: (c: NeoiComputer) => NeoiComputer) => {
      const current =
        computersRef.current[neoiId] ?? makeComputer(neoiId, ownerId);
      persist({ ...computersRef.current, [neoiId]: fn(current) });
    },
    [ownerId, persist],
  );

  /** Send the powered VM Arkon's oldest approved command, one at a time. */
  const pumpQueue = useCallback(() => {
    if (activeRef.current) return;
    const state = neoiVmManager.getState();
    if (state.power !== 'running' || !state.activeNeoiId) return;
    const c = computersRef.current[state.activeNeoiId];
    if (!c) return;
    const next = nextApprovedCommand(c);
    if (!next) return;
    if (!neoiVmManager.sendCommand(c.neoiId, wrapGuestCommand(c, next))) return;
    activeRef.current = { neoiId: c.neoiId, requestId: next.id };
    serialRef.current = '';
    update(c.neoiId, (comp) => markNeoiCommandSent(comp, next.id));
    const sentId = next.id;
    const sentNeoi = c.neoiId;
    setTimeout(() => {
      if (activeRef.current?.requestId !== sentId) return;
      activeRef.current = null;
      update(sentNeoi, (comp) =>
        completeNeoiCommand(
          comp, sentId,
          'Timed out after 120s waiting for VM output. The command may still be running in the Arkon VM.',
          false,
        ),
      );
      pumpQueue();
    }, 120_000);
  }, [update]);

  // VM state subscription + queue pump when it comes up.
  useEffect(
    () =>
      neoiVmManager.subscribe((state) => {
        setVmState(state);
        if (state.power === 'running') setTimeout(pumpQueue, 100);
      }),
    [pumpQueue],
  );

  // Capture output for the active command from VM serial markers.
  useEffect(
    () =>
      neoiVmManager.subscribeSerial((chunk) => {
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
        <h2>Personal Arkon VMs</h2>
        <p className="muted">Create an Arkon first — each one gets its own personal headless VM.</p>
      </section>
    );
  }

  const vmOnline = vmState.activeNeoiId === selected.id && vmState.power === 'running';
  const status = computerStatus(computer, vmOnline);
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
        reason: `Sync file ${file.path} into VM workspace`,
        source: 'file-sync',
      }).computer,
    );
    onNotice('File sync queued — approve it below to write into the VM.');
  }

  return (
    <section className="panel">
      <h2>Personal Arkon VMs</h2>
      <p className="muted">{NEOI_COMPUTER_NOTE}</p>
      <div className="export-actions" role="tablist" aria-label="Arkon VMs">
        {neois.map((n) => (
          <button
            key={n.id}
            role="tab"
            aria-selected={n.id === selected.id}
            className={n.id === selected.id ? 'primary-button' : 'ghost-button'}
            onClick={() => setSelectedId(n.id)}
          >
            {n.name}
            {vmState.activeNeoiId === n.id && vmState.power === 'running' ? ' ●' : ''}
            {computers[n.id]?.queue.some((r) => r.status === 'pending-approval')
              ? ' •'
              : ''}
          </button>
        ))}
      </div>
      <p className="muted small">
        {selected.name}&rsquo;s personal VM · {NEOI_VM_GUEST_LABEL} · {NEOI_VM_CPU_LABEL} ·
        no graphics, display invisible · home <code>{computer.home}</code> ·{' '}
        {STATUS_LABEL[status]}
      </p>
      <div className="field-row">
        <label className="field">
          <span>RAM profile</span>
          <select
            value={computer.vm.ramMb}
            disabled={vmState.power === 'booting' || vmState.power === 'running' || vmState.power === 'stopping'}
            onChange={(e) =>
              update(selected.id, (c) => ({
                ...c,
                vm: { ...c.vm, ramMb: Number(e.target.value) as NeoiVmRamMb },
              }))
            }
          >
            {NEOI_VM_RAM_OPTIONS_MB.map((ram) => (
              <option key={ram} value={ram}>
                {ram >= 1024 ? `${ram / 1024}GB` : `${ram}MB`}{ram === 4096 ? ' (profile)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Internet</span>
          <select
            value={computer.vm.netMode}
            disabled={vmState.power === 'booting' || vmState.power === 'running' || vmState.power === 'stopping'}
            onChange={(e) =>
              update(selected.id, (c) => ({
                ...c,
                vm: { ...c.vm, netMode: e.target.value as LinuxNetMode },
              }))
            }
          >
            {(Object.keys(LINUX_NET_MODE_LABELS) as LinuxNetMode[]).map((mode) => (
              <option key={mode} value={mode}>{LINUX_NET_MODE_LABELS[mode]}</option>
            ))}
          </select>
        </label>
        {vmState.activeNeoiId === selected.id &&
        (vmState.power === 'running' || vmState.power === 'booting') ? (
          <button
            className="ghost-button danger"
            disabled={vmState.power === 'booting'}
            onClick={() => void neoiVmManager.powerOff(true)}
          >
            Power off (save state)
          </button>
        ) : (
          <button
            className="primary-button"
            disabled={vmState.power === 'booting' || vmState.power === 'stopping'}
            onClick={() => {
              const comp = computersRef.current[selected.id] ?? computer;
              void neoiVmManager.powerOn(comp).then((state) => {
                if (state.power === 'running') {
                  onNotice(
                    `${selected.name}'s VM is running with ${state.ramMb}MB RAM` +
                    (state.restoredSnapshot ? ' (saved state restored)' : ' (cold boot)') +
                    (state.bootMs ? ` in ${(state.bootMs / 1000).toFixed(1)}s.` : '.'),
                  );
                  setTimeout(pumpQueue, 100);
                } else if (state.error) {
                  onNotice(`VM power-on failed: ${state.error}`);
                } else if (state.warning) {
                  onNotice(state.warning);
                }
              });
            }}
          >
            {vmState.power === 'booting' ? 'Booting…' : 'Power on'}
          </button>
        )}
      </div>
      <p className="muted small">
        Power: {vmState.activeNeoiId === selected.id ? vmState.power : 'off'}
        {vmState.activeNeoiId === selected.id && vmState.ramMb
          ? ` · actual RAM ${vmState.ramMb}MB of ${vmState.requestedRamMb}MB profile`
          : ''}
        {vmState.activeNeoiId && vmState.activeNeoiId !== selected.id &&
        (vmState.power === 'running' || vmState.power === 'booting')
          ? ' · another Arkon VM is powered on (one at a time)'
          : ''}
        {' '}· changing RAM cold-boots that size (saved state is RAM-keyed).
        Buildroot guest is BusyBox-only and may have no network driver;
        internet mode is passed to the VM but not promised.
      </p>
      {vmState.warning && <p className="error-note">{vmState.warning}</p>}
      {vmState.error && vmState.activeNeoiId === selected.id && (
        <p className="error-note">VM error: {vmState.error}</p>
      )}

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
        <p className="muted">No commands yet. Arkons request commands here during team runs.</p>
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
                    Approve{vmOnline ? ' + run' : ' (queue until VM powers on)'}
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
          Sync to VM (needs approval)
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
                reason: `Read VM file ${checked.path}`,
                source: 'file-sync',
              }).computer,
            );
          }}
        >
          Read from VM (needs approval)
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
