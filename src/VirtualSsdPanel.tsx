import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SSD_GUEST_DIR,
  SSD_NOTE,
  formatSsdBytes,
} from '../shared/virtualSsd.mjs';
import {
  ensureSsdSeed,
  putSsdFile,
  ssdStore,
  ssdUsageNow,
  type SsdMeta,
} from './virtualSsd';
import type { SsdUsage } from '../shared/virtualSsd.mjs';

// Virtual SSD file manager. This manages ONLY the AstraOS virtual
// SSD (~/ssd in the guest, IndexedDB on this device). AstraOS
// apps save/pick inside ~/ssd. Real device files enter/leave only
// through the explicit Import/Export actions below — never as
// the default picker.

export default function VirtualSsdPanel({
  guestRunning,
  onSyncFromGuest,
  onInjectToGuest,
  syncNote,
}: {
  guestRunning: boolean;
  onSyncFromGuest: () => Promise<void>;
  onInjectToGuest: () => Promise<void>;
  syncNote: string;
}) {
  const [files, setFiles] = useState<SsdMeta[]>([]);
  const [usage, setUsage] = useState<SsdUsage | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const importRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      await ensureSsdSeed();
      const now = await ssdUsageNow();
      setFiles(now.files);
      setUsage(now.usage);
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'SSD unavailable.');
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh, syncNote]);

  async function run(action: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    try {
      setNote(await action());
      await refresh();
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'SSD action failed.');
    } finally {
      setBusy(false);
    }
  }

  // Explicit device import: separate from AstraOS pickers, which
  // only ever see ~/ssd. The label says exactly what happens.
  async function importFromDevice(list: FileList | null) {
    const file = list?.[0];
    if (!file) return;
    await run(async () => {
      await putSsdFile(file.name, await file.arrayBuffer());
      return `Imported ${file.name} from this device into the virtual SSD. `
        + (guestRunning ? 'Use “Send SSD to guest” to make it appear in ~/ssd now.'
          : 'It appears in ~/ssd next boot.');
    });
    if (importRef.current) importRef.current.value = '';
  }

  async function exportToDevice(meta: SsdMeta) {
    await run(async () => {
      const record = await ssdStore().get(meta.path);
      if (!record) throw new Error(`${meta.path} is no longer on the SSD.`);
      const url = URL.createObjectURL(new Blob([record.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = meta.path.split('/').pop() ?? meta.path;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return `Exported ${meta.path} to this device (explicit export).`;
    });
  }

  return (
    <div className="astraos-ssd-panel" role="region" aria-label="AstraOS virtual SSD">
      <div className="astraos-ssd-head">
        <strong>💾 Virtual SSD</strong>
        <span className="muted small">{SSD_GUEST_DIR} in guest</span>
      </div>
      {usage && (
        <>
          <div
            className="astraos-ssd-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(usage.percent)}
            aria-label="Virtual SSD used space"
          >
            <div style={{ width: `${usage.percent}%` }} />
          </div>
          <p className="muted small">
            {`${formatSsdBytes(usage.usedBytes)} used of ${formatSsdBytes(usage.totalBytes)}`
              + ` · ${formatSsdBytes(usage.freeBytes)} free · ${usage.fileCount} files`}
          </p>
        </>
      )}
      <p className="honest-note">{SSD_NOTE}</p>
      <div className="field-row">
        <button
          type="button" className="primary-button" disabled={busy || !guestRunning}
          onClick={() => void run(async () => {
            await onSyncFromGuest();
            return 'Sync from guest finished — see status.';
          })}
        >
          ⬇ Sync from guest ~/ssd
        </button>
        <button
          type="button" className="ghost-button" disabled={busy || !guestRunning}
          onClick={() => void run(async () => {
            await onInjectToGuest();
            return 'SSD sent to guest ~/ssd.';
          })}
        >
          ⬆ Send SSD to guest
        </button>
      </div>
      <ul className="astraos-ssd-files">
        {files.map((meta) => (
          <li key={meta.path}>
            <span className="grow mono">{meta.path}</span>
            <span className="muted small">{formatSsdBytes(meta.size)}</span>
            <button
              type="button" className="ghost-button" disabled={busy}
              aria-label={`Export ${meta.path} to this device`}
              onClick={() => void exportToDevice(meta)}
            >
              Export to device
            </button>
            <button
              type="button" className="ghost-button" disabled={busy}
              aria-label={`Delete ${meta.path} from virtual SSD`}
              onClick={() => void run(async () => {
                await ssdStore().remove(meta.path);
                return `Deleted ${meta.path} from the virtual SSD.`;
              })}
            >
              Delete
            </button>
          </li>
        ))}
        {!files.length && <li className="muted small">SSD is empty.</li>}
      </ul>
      <form
        className="field-row"
        onSubmit={(e) => {
          e.preventDefault();
          const name = newName.trim();
          if (!name) return;
          void run(async () => {
            await putSsdFile(name, new ArrayBuffer(0));
            setNewName('');
            return `Created ${name} on the virtual SSD.`;
          });
        }}
      >
        <input
          className="grow mono" value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="new-file.txt (on SSD)"
          aria-label="New virtual SSD file name"
          autoCapitalize="none" autoCorrect="off"
        />
        <button type="submit" className="ghost-button" disabled={busy}>
          New SSD file
        </button>
      </form>
      <div className="field-row">
        <button
          type="button" className="ghost-button" disabled={busy}
          onClick={() => importRef.current?.click()}
        >
          📥 Import from device (explicit)
        </button>
        <input
          ref={importRef} type="file" hidden
          aria-label="Import a real device file into the virtual SSD"
          onChange={(e) => void importFromDevice(e.target.files)}
        />
        <span className="muted small">
          AstraOS pickers only see ~/ssd. Device files move only here.
        </span>
      </div>
      {(note || syncNote) && (
        <p className="muted small" role="status">{note || syncNote}</p>
      )}
    </div>
  );
}
