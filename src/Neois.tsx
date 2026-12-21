// Arkons window (Phase 1): an orchestra of models that work together.
// An Arkon, the Arkons. Team runs are real Groq calls through the lean
// Arkons mode of /api/chat (short system prompt, no tool definitions —
// the full chat payload blew Qwen's 7000 ITPM free-tier limit, 413).
// (Lead plans, workers run in parallel, Lead synthesizes, hard stop).
// Capabilities are labelled honestly: code is real, email is draft +
// Alta only, checkouts need Afraz approval + payment setup, USB is
// real pairing with device info only, a body is pairing + status
// only, and each Arkon has its own personal headless VM
// (approval per command, queued while off). Roster starts empty:
// only Create, maximum 12, first Arkon is Webi.
// No fake desktop, no faked sends, purchases, device control, or movement.
// "Make your own Arkon": Afraz describes a specialty, the code model
// codes it, preview/test/save, and the custom Arkon runs its specialty
// code only in a sandboxed iframe (allow-scripts, no
// allow-same-origin, hard timeout) — never eval in this page. Run
// state lives in a module-level store so view switches mid-run lose
// nothing and the neois_run promise always resolves.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { callFunction, load, save, uid, type FileKind, type View } from './lib';
import NeoiComputers, { neoiComputersKey } from './NeoiComputer';
import NeoiFamilyComputer from './NeoiCloud';
import { detectVmDevice } from './neoiVm';
import {
  createNeoiComputer,
  defaultNeoiVmRamMb,
  enqueueNeoiCommand,
  extractComputerRequests,
  parseNeoiComputers,
} from './neoiComputer';
import {
  MAX_NEOS,
  MAX_NEOS_PER_RUN,
  NEOIS_EMPTY_NOTE,
  NEOIS_MAX_NOTE,
  WEBI_TEMPLATE,
  WEBI_YOUTUBE_TASK,
  canCreateNeoi,
  migrateNeoiRoster,
  webiNeoi,
  NEOI_WORKER_STAGGER_MS,
  NEOI_CAPABILITIES,
  NEOI_CODE_MODEL,
  NEOI_MODEL_OPTIONS,
  NEOI_SPECIALTY_LIMIT_NOTE,
  NEOI_SPECIALTY_SANDBOX,
  SPECIALTY_TIMEOUT_MS,
  buildSpecialtySandboxHtml,
  checkoutSummaryText,
  emailDraftText,
  extractCodeBlock,
  formatSerialPortInfo,
  formatUsbDeviceInfo,
  isCustomNeoi,
  leadPlanPrompt,
  neoiBlueprintPrompt,
  neoiChatModel,
  neoiModelLabel,
  neoiWorkerKind,
  neoisRunStore,
  parseLeadPlanDetailed,
  parseNeoiBlueprint,
  parseNeois,
  planTeamRun,
  synthesisPrompt,
  usbSupport,
  validateNeoi,
  validateSpecialtyCode,
  validateSpecialtyInput,
  validateSpecialtyOutput,
  workerPrompt,
  type Arkon,
  type NeoiBodyKind,
  type NeoiCapability,
  type NeoiModel,
  type NeoiBlueprint,
  type NeoiRunEntry,
  type NeoiRunStatus,
  type SpecialtyInput,
} from './neois';

interface NeoisProps {
  ownerId: string;
  onNotice: (notice: string) => void;
  onSaveFile: (name: string, kind: FileKind, content: string) => void;
  onOpenInMaker: (name: string, content: string) => void;
  onOpenView: (view: View) => void;
  externalRun: { id: string; task: string; names?: string[] } | null;
  onExternalResult: (id: string, result: string) => void;
  /** Webi starter task: open YouTube sign-in in Alta browser. */
  onWebiYouTubeLogin?: () => void;
}

interface ChatResponse {
  model: string;
  message: {
    content: string | null;
    tool_calls?: { function: { name: string } }[];
  };
}

interface PairedDevice {
  id: string;
  kind: 'usb' | 'serial';
  label: string;
  forget?: () => Promise<void>;
}

type NeoiCallType = 'plan' | 'worker' | 'synthesis' | 'blueprint';

async function callNeoi(
  neoi: Arkon,
  prompt: string,
  callType: NeoiCallType = 'worker',
): Promise<string> {
  const data = await callFunction<ChatResponse>('chat', {
    body: {
      mode: 'neois',
      callType,
      model: neoiChatModel(neoi.model),
      prompt,
    },
  });
  const content = (data.message.content ?? '').trim();
  if (!content && data.message.tool_calls?.length) {
    throw new Error(
      `${neoi.name} returned a tool call (${data.message.tool_calls[0].function.name}) instead of text. Nothing was executed for that Arkon.`,
    );
  }
  if (!content) throw new Error(`${neoi.name} returned an empty reply.`);
  return content;
}

/** The code model codes a custom Arkon's specialty (Coder, GPT-OSS-120B). */
async function codeNeoiBlueprint(
  name: string,
  specialty: string,
): Promise<NeoiBlueprint> {
  const data = await callFunction<ChatResponse>('chat', {
    body: {
      mode: 'neois',
      callType: 'blueprint',
      model: NEOI_CODE_MODEL,
      prompt: neoiBlueprintPrompt(name, specialty),
    },
  });
  const content = (data.message.content ?? '').trim();
  if (!content && data.message.tool_calls?.length) {
    throw new Error(
      `The code model returned a tool call (${data.message.tool_calls[0].function.name}) instead of an Arkon blueprint. Nothing was saved.`,
    );
  }
  if (!content) throw new Error('The code model returned an empty reply. Nothing was saved.');
  const parsed = parseNeoiBlueprint(content);
  if ('error' in parsed) throw new Error(parsed.error);
  return parsed.blueprint;
}

/**
 * Run specialty code ONLY in a sandboxed iframe: sandbox="allow-scripts",
 * no allow-same-origin, opaque origin, hard timeout. Never eval in the
 * Axlion page. Exact errors; the frame is always removed.
 */
function runSpecialtyInSandbox(
  code: string,
  input: SpecialtyInput,
): Promise<string> {
  const checkedCode = validateSpecialtyCode(code);
  if ('error' in checkedCode) return Promise.reject(new Error(checkedCode.error));
  const checkedInput = validateSpecialtyInput(input);
  if ('error' in checkedInput) return Promise.reject(new Error(checkedInput.error));
  return new Promise<string>((resolve, reject) => {
    const nonce = uid();
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', NEOI_SPECIALTY_SANDBOX);
    iframe.setAttribute('title', 'Arkon specialty sandbox');
    iframe.style.display = 'none';
    let settled = false;
    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
      iframe.remove();
    };
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframe.contentWindow) return;
      const data = event.data as {
        type?: string; nonce?: string; ok?: boolean;
        output?: unknown; error?: unknown;
      } | null;
      if (!data || data.type !== 'neoi-specialty-result' || data.nonce !== nonce) return;
      if (data.ok) {
        const checked = validateSpecialtyOutput(data.output);
        if ('error' in checked) settle(() => reject(new Error(checked.error)));
        else settle(() => resolve(checked.output));
      } else {
        settle(() =>
          reject(new Error(`Specialty code error: ${String(data.error ?? 'unknown error')}`)),
        );
      }
    };
    const timer = window.setTimeout(() => {
      settle(() =>
        reject(
          new Error(
            `Specialty code timed out after ${SPECIALTY_TIMEOUT_MS}ms in the sandbox; frame removed. No output was faked.`,
          ),
        ),
      );
    }, SPECIALTY_TIMEOUT_MS);
    window.addEventListener('message', onMessage);
    iframe.srcdoc = buildSpecialtySandboxHtml(checkedCode.code, checkedInput.input, nonce);
    document.body.appendChild(iframe);
  });
}

/**
 * One team run. State lives in the module-level neoisRunStore so it
 * survives switching views mid-run, and this promise always resolves
 * with the real result for the neois_run chat tool.
 */
async function runNeoisTeam(
  ownerId: string,
  rawTask: string,
  onlyNames?: string[],
): Promise<Record<string, unknown>> {
  const store = neoisRunStore;
  if (store.getState().running) {
    return {
      ok: false,
      error: 'A Arkons team run is already in progress. Wait for it to finish.',
      note: 'No second run started. Nothing was sent, bought, or controlled.',
    };
  }
  const teamTask = rawTask.trim();
  const roster = migrateNeoiRoster(load(`neois:${ownerId}`, null), ownerId).active;
  const plan = planTeamRun(teamTask, roster, onlyNames);
  if ('error' in plan) {
    store.setState({ runError: plan.error });
    return { ok: false, error: plan.error, note: 'No Arkon ran. Nothing was sent, bought, or controlled.' };
  }
  store.setState({
    running: true,
    task: teamTask,
    runError: null,
    finalAnswer: '',
    planText: '',
    leadName: plan.lead.name,
    leadStatus: 'running',
    entries: plan.workers.map((w) => ({
      neoiId: w.id,
      name: w.name,
      role: w.role,
      model: w.model,
      subtask: 'Waiting for the Lead plan\u2026',
      status: 'queued' as NeoiRunStatus,
      output: '',
      source: neoiWorkerKind(w),
    })),
  });
  try {
    const planReply = await callNeoi(plan.lead, leadPlanPrompt(teamTask, plan.workers), 'plan');
    const { subtasks, usedFallback } = parseLeadPlanDetailed(planReply, teamTask, plan.workers);
    store.setState({
      planText: usedFallback
        ? `${planReply}\n\n[Lead plan was not usable JSON, so each Arkon got a labelled fallback subtask.]`
        : planReply,
    });
    const subtaskFor = new Map(subtasks.map((x) => [x.neoiId, x.subtask]));
    store.updateEntries((prev) =>
      prev.map((e) => ({
        ...e,
        subtask: subtaskFor.get(e.neoiId) ?? e.subtask,
        status: 'running' as NeoiRunStatus,
      })),
    );
    const results = await Promise.all(
      plan.workers.map(async (worker, workerIndex): Promise<NeoiRunEntry> => {
        // Stagger starts so parallel workers do not burst the free-tier
        // per-minute token limit all at once.
        if (workerIndex > 0) {
          await new Promise((resolve) =>
            setTimeout(resolve, workerIndex * NEOI_WORKER_STAGGER_MS),
          );
        }
        const subtask = subtaskFor.get(worker.id) ?? teamTask;
        const source = neoiWorkerKind(worker);
        try {
          const output =
            source === 'specialty-code'
              ? await runSpecialtyInSandbox(worker.specialtyCode ?? '', {
                  task: subtask,
                  context: teamTask,
                })
              : await callNeoi(worker, workerPrompt(worker, teamTask, subtask), 'worker');
          // Computer requests in worker output queue for Afraz
          // approval in that Arkon's own workspace — never auto-run.
          let finalOutput = output;
          if (worker.capabilities.computer) {
            const requests = extractComputerRequests(output);
            if (requests.length) {
              const key = neoiComputersKey(ownerId);
              const computers = parseNeoiComputers(
                load(key, null), ownerId, roster.map((n) => n.id),
              );
              let comp = computers[worker.id] ?? createNeoiComputer(worker.id, ownerId, { ramMb: defaultNeoiVmRamMb(detectVmDevice()) });
              const notes: string[] = [];
              for (const req of requests) {
                const enq = enqueueNeoiCommand(comp, {
                  command: req.command, reason: req.reason, source: 'neoi',
                });
                comp = enq.computer;
                notes.push(
                  enq.request.status === 'blocked'
                    ? `Computer command blocked (${enq.request.error}): ${req.command}`
                    : `Computer command queued for Afraz approval (not run): ${req.command}`,
                );
              }
              save(key, { ...computers, [worker.id]: comp });
              finalOutput = `${output}\n\n[${notes.join(' ')}]`;
            }
          }
          const done: NeoiRunEntry = {
            neoiId: worker.id, name: worker.name, role: worker.role,
            model: worker.model, subtask, status: 'done', output: finalOutput, source,
          };
          store.updateEntries((prev) => prev.map((e) => (e.neoiId === worker.id ? done : e)));
          return done;
        } catch (err) {
          const failed: NeoiRunEntry = {
            neoiId: worker.id, name: worker.name, role: worker.role,
            model: worker.model, subtask, status: 'error', output: '', source,
            error: err instanceof Error ? err.message : String(err),
          };
          store.updateEntries((prev) => prev.map((e) => (e.neoiId === worker.id ? failed : e)));
          return failed;
        }
      }),
    );
    let synthesis: string;
    try {
      synthesis = await callNeoi(
        plan.lead,
        synthesisPrompt(
          teamTask,
          results.map((r) => ({
            name: r.name, role: r.role, status: r.status,
            output: r.status === 'done' ? r.output : `FAILED: ${r.error ?? 'unknown error'}`,
          })),
        ),
        'synthesis',
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Workers finished (${results.filter((r) => r.status === 'done').length}/${results.length} done), but Lead synthesis failed: ${detail} Worker results above are real; no final answer was invented.`,
      );
    }
    store.setState({ finalAnswer: synthesis, leadStatus: 'done' });
    return {
      ok: true,
      lead: plan.lead.name,
      capped: plan.capped,
      workers: results.map((r) => ({
        name: r.name, role: r.role, model: r.model, status: r.status,
        source: r.source ?? 'model',
        subtask: r.subtask,
        output: r.output.slice(0, 3000),
        ...(r.error ? { error: r.error } : {}),
      })),
      finalAnswer: synthesis.slice(0, 6000),
      note:
        'Arkons team run finished: one Lead plan, parallel workers, one synthesis, hard stop. ' +
        'Custom Arkons ran sandboxed specialty code on text only. ' +
        'No email was sent, no checkout was completed, and no USB device or body was controlled. ' +
        'Any computer commands Arkons requested are queued in their own personal VMs for Afraz approval — none ran. ' +
        'Results are showing in the Arkons window.',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    store.updateEntries((prev) =>
      prev.map((e) =>
        e.status === 'queued'
          ? {
              ...e,
              status: 'error' as NeoiRunStatus,
              error: 'Not run: the Lead plan failed before workers started. Nothing was invented.',
            }
          : e,
      ),
    );
    store.setState({ leadStatus: 'error', runError: message });
    return {
      ok: false,
      error: message,
      note: 'The Arkons run stopped with this exact error. Report it honestly; do not invent results.',
    };
  } finally {
    store.setState({ running: false });
  }
}

export default function Arkons({
  ownerId,
  onNotice,
  onSaveFile,
  onOpenInMaker,
  onOpenView,
  externalRun,
  onExternalResult,
  onWebiYouTubeLogin,
}: NeoisProps) {
  const storageKey = `neois:${ownerId}`;
  const archiveKey = `neois-archived:${ownerId}`;
  // Empty at first: no starter seeding. Stored starters archive.
  const [neois, setNeois] = useState<Arkon[]>(() =>
    migrateNeoiRoster(load(storageKey, null), ownerId).active,
  );
  const [archived, setArchived] = useState<Arkon[]>(() => {
    const prior = parseNeois(load(archiveKey, null), ownerId) ?? [];
    const migrated = migrateNeoiRoster(load(storageKey, null), ownerId).archived;
    const seen = new Set(prior.map((n) => n.id));
    return [...prior, ...migrated.filter((n) => !seen.has(n.id))];
  });
  const [showCreate, setShowCreate] = useState(false);
  const neoisRef = useRef(neois);
  neoisRef.current = neois;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Arkon | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  // Team-run state lives in the module-level store: switching views
  // mid-run unmounts this window but the run, its display, and the
  // neois_run promise all survive.
  const runState = useSyncExternalStore(
    neoisRunStore.subscribe,
    neoisRunStore.getState,
  );
  const { task, running, leadStatus, leadName, planText, entries, finalAnswer, runError } =
    runState;
  const setTask = useCallback(
    (value: string) => neoisRunStore.setState({ task: value }),
    [],
  );
  const [devices, setDevices] = useState<PairedDevice[]>([]);
  const [usbError, setUsbError] = useState<string | null>(null);
  // Make your own Arkon flow.
  const [customName, setCustomName] = useState('');
  const [customSpecialty, setCustomSpecialty] = useState('');
  const [coding, setCoding] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  const [blueprint, setBlueprint] = useState<NeoiBlueprint | null>(null);
  const [testInput, setTestInput] = useState('');
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const support = useMemo(
    () =>
      usbSupport({
        hasUsb: typeof navigator !== 'undefined' && 'usb' in navigator,
        hasSerial: typeof navigator !== 'undefined' && 'serial' in navigator,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      }),
    [],
  );

  const persist = useCallback(
    (next: Arkon[]) => {
      neoisRef.current = next;
      setNeois(next);
      save(storageKey, next);
    },
    [storageKey],
  );

  // Owner switch: load that owner's Arkons only. Starters found in
  // storage are archived (kept, restorable), never deleted and
  // never re-seeded; user-created Arkons stay active (max 12).
  useEffect(() => {
    const migrated = migrateNeoiRoster(load(storageKey, null), ownerId);
    const prior = parseNeois(load(archiveKey, null), ownerId) ?? [];
    const seen = new Set(prior.map((n) => n.id));
    const nextArchived = [
      ...prior,
      ...migrated.archived.filter((n) => !seen.has(n.id)),
    ];
    neoisRef.current = migrated.active;
    setNeois(migrated.active);
    setArchived(nextArchived);
    save(storageKey, migrated.active);
    save(archiveKey, nextArchived);
    setEditingId(null);
    setDraft(null);
    setShowCreate(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, ownerId]);

  const runTeam = useCallback(
    (rawTask: string, onlyNames?: string[]) =>
      runNeoisTeam(ownerId, rawTask, onlyNames),
    [ownerId],
  );

  // Team run staged from COMMS via the neois_run tool.
  useEffect(() => {
    if (!externalRun) return;
    // Module-level claim: a remount after a view switch never re-runs
    // the same staged run, and the promise always resolves exactly.
    if (!neoisRunStore.claimExternalRun(externalRun.id)) return;
    setTask(externalRun.task);
    void runTeam(externalRun.task, externalRun.names).then(
      (result) => onExternalResult(externalRun.id, JSON.stringify(result)),
      (err: unknown) =>
        onExternalResult(
          externalRun.id,
          JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
            note: 'The Arkons run stopped with this exact error. Report it honestly; do not invent results.',
          }),
        ),
    );
  }, [externalRun, runTeam, onExternalResult, setTask]);

  function startEdit(neoi: Arkon) {
    setEditingId(neoi.id);
    setDraft({ ...neoi, capabilities: { ...neoi.capabilities }, body: { ...neoi.body } });
    setFormError(null);
  }

  /** First Create tap prefills Webi; later creates are blank. */
  function startCreate() {
    if (!canCreateNeoi(neoisRef.current)) {
      onNotice(NEOIS_MAX_NOTE);
      return;
    }
    setShowCreate(true);
    if (neoisRef.current.length === 0) {
      setCustomName(WEBI_TEMPLATE.name);
      setCustomSpecialty(WEBI_TEMPLATE.specialty);
      onNotice(
        'First Arkon: Webi — web search + Alta for emails. ' +
        'Code it, preview, then Save Arkon. Nothing is created until you save.',
      );
    }
  }

  function createWebiDirect() {
    if (!canCreateNeoi(neoisRef.current)) {
      onNotice(NEOIS_MAX_NOTE);
      return;
    }
    const webi = webiNeoi(ownerId, uid());
    persist([...neoisRef.current, webi]);
    setShowCreate(false);
    onNotice(
      'Webi created: web search + Alta for emails, with its own personal ' +
      'headless VM below. First mission: try logging into YouTube.',
    );
  }

  function startNew() {
    if (!canCreateNeoi(neoisRef.current)) {
      onNotice(NEOIS_MAX_NOTE);
      return;
    }
    const fresh: Arkon = {
      id: uid(), ownerId, name: '', role: 'Helper',
      model: 'openai/gpt-oss-20b', instructions: '',
      capabilities: {
        code: true, email: false, checkout: false,
        usb: false, body: false, computer: true,
      },
      body: { kind: 'none' }, enabled: true,
    };
    setEditingId(fresh.id);
    setDraft(fresh);
    setFormError(null);
  }

  function saveDraft() {
    if (!draft) return;
    const checked = validateNeoi(draft, ownerId);
    if ('error' in checked) {
      setFormError(checked.error);
      return;
    }
    const exists = neoisRef.current.some((n) => n.id === checked.neoi.id);
    if (!exists && !canCreateNeoi(neoisRef.current)) {
      setFormError(NEOIS_MAX_NOTE);
      return;
    }
    persist(
      exists
        ? neoisRef.current.map((n) => (n.id === checked.neoi.id ? checked.neoi : n))
        : [...neoisRef.current, checked.neoi],
    );
    setEditingId(null);
    setDraft(null);
    onNotice(`${checked.neoi.name} saved. The Arkons are stored on this device for your owner profile.`);
  }

  function deleteNeoi(neoi: Arkon) {
    if (!window.confirm(`Delete the Arkon "${neoi.name}"?`)) return;
    persist(neoisRef.current.filter((n) => n.id !== neoi.id));
    if (editingId === neoi.id) {
      setEditingId(null);
      setDraft(null);
    }
  }

  async function codeMyNeoi() {
    if (!canCreateNeoi(neoisRef.current)) {
      setCustomError(NEOIS_MAX_NOTE);
      return;
    }
    const name = customName.trim();
    const specialty = customSpecialty.trim();
    if (!name) {
      setCustomError('Give your Arkon a name first. Nothing was coded.');
      return;
    }
    if (!specialty) {
      setCustomError('Describe the specialty first, e.g. "turns any text into a haiku". Nothing was coded.');
      return;
    }
    setCoding(true);
    setCustomError(null);
    setTestOutput(null);
    setTestError(null);
    try {
      const coded = await codeNeoiBlueprint(name, specialty);
      setBlueprint(coded);
      onNotice(`The code model coded ${name}. Preview it, test-run it, then Save Arkon.`);
    } catch (err) {
      setBlueprint(null);
      setCustomError(err instanceof Error ? err.message : String(err));
    } finally {
      setCoding(false);
    }
  }

  function saveCustomNeoi() {
    if (!blueprint) return;
    const checked = validateNeoi(
      {
        id: uid(),
        name: customName.trim(),
        role: blueprint.role,
        model: NEOI_CODE_MODEL,
        instructions: blueprint.instructions,
        capabilities: blueprint.capabilities,
        body: { kind: 'none' },
        enabled: true,
        custom: true,
        specialty: customSpecialty.trim(),
        specialtyCode: blueprint.specialtyCode,
      },
      ownerId,
    );
    if ('error' in checked) {
      setCustomError(checked.error);
      return;
    }
    if (!canCreateNeoi(neoisRef.current)) {
      setCustomError(NEOIS_MAX_NOTE);
      return;
    }
    persist([...neoisRef.current, checked.neoi]);
    setShowCreate(false);
    setBlueprint(null);
    setCustomName('');
    setCustomSpecialty('');
    setTestOutput(null);
    setTestError(null);
    onNotice(
      `${checked.neoi.name} saved and on the team. In team runs it executes its specialty code in the sandbox.`,
    );
  }

  async function testSpecialty(code: string, sampleTask: string) {
    setTesting(true);
    setTestOutput(null);
    setTestError(null);
    try {
      const output = await runSpecialtyInSandbox(code, {
        task: sampleTask,
        context: 'Test run from the Arkons window.',
      });
      setTestOutput(output);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  }

  async function recodeDraft() {
    if (!draft) return;
    const name = draft.name.trim();
    const specialty = (draft.specialty ?? '').trim();
    if (!name || !specialty) {
      setFormError('Re-code needs a name and a specialty description. Nothing changed.');
      return;
    }
    setCoding(true);
    setFormError(null);
    try {
      const coded = await codeNeoiBlueprint(name, specialty);
      setDraft({
        ...draft,
        role: coded.role,
        instructions: coded.instructions,
        capabilities: coded.capabilities,
        custom: true,
        specialtyCode: coded.specialtyCode,
      });
      onNotice(`Re-coded ${name}. Press Save Arkon to keep the new specialty code.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setCoding(false);
    }
  }

  async function connectUsb() {
    setUsbError(null);
    const nav = navigator as unknown as {
      usb?: {
        requestDevice: (opts: { filters: unknown[] }) => Promise<{
          productName?: string; manufacturerName?: string;
          vendorId?: number; productId?: number; serialNumber?: string;
          forget?: () => Promise<void>;
        }>;
      };
    };
    if (!nav.usb) {
      setUsbError(support.message);
      return;
    }
    try {
      const device = await nav.usb.requestDevice({ filters: [] });
      const label = formatUsbDeviceInfo(device);
      setDevices((prev) => [
        ...prev,
        { id: uid(), kind: 'usb', label, forget: device.forget?.bind(device) },
      ]);
      onNotice(`USB device paired: ${label}. Info only — no commands were sent.`);
    } catch (err) {
      setUsbError(
        `USB connect did not complete: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async function connectSerial() {
    setUsbError(null);
    const nav = navigator as unknown as {
      serial?: {
        requestPort: () => Promise<{
          getInfo: () => { usbVendorId?: number; usbProductId?: number };
          forget?: () => Promise<void>;
        }>;
      };
    };
    if (!nav.serial) {
      setUsbError(support.message);
      return;
    }
    try {
      const port = await nav.serial.requestPort();
      const label = formatSerialPortInfo(port.getInfo());
      setDevices((prev) => [
        ...prev,
        { id: uid(), kind: 'serial', label, forget: port.forget?.bind(port) },
      ]);
      onNotice(`Serial device paired: ${label}. Info only — no commands were sent.`);
    } catch (err) {
      setUsbError(
        `Serial connect did not complete: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async function disconnectDevice(device: PairedDevice) {
    try {
      await device.forget?.();
    } catch {
      // Forget can fail if the browser already dropped it; removal below
      // is still the honest local state.
    }
    setDevices((prev) => prev.filter((d) => d.id !== device.id));
    onNotice(`Disconnected: ${device.label}`);
  }

  function giveBody(device: PairedDevice) {
    if (!draft) {
      onNotice('Pick an Arkon and press Edit first, then give it this device as a body.');
      return;
    }
    setDraft({
      ...draft,
      body: { kind: device.kind, label: device.label },
      capabilities: { ...draft.capabilities, body: true, usb: true },
    });
    onNotice(
      `${device.label} staged as ${draft.name || 'this Arkon'}'s body. Press Save Arkon to keep it. Pairing only — Phase 1 does not drive motors.`,
    );
  }

  const enabledCount = neois.filter((n) => n.enabled).length;
  const isEmpty = neois.length === 0;

  return (
    <div className="panel-scroll">
      {isEmpty && !showCreate && (
        <section className="panel">
          <h2>Arkons</h2>
          <p className="muted">{NEOIS_EMPTY_NOTE}</p>
          <button className="primary-button" onClick={startCreate}>
            Create
          </button>
          {archived.length > 0 && (
            <p className="muted small">
              {archived.length} starter Arkon{archived.length === 1 ? '' : 's'} archived
              (not deleted).{' '}
              <button
                className="ghost-button"
                onClick={() => {
                  const room = Math.max(0, MAX_NEOS - neoisRef.current.length);
                  const restore = archived.slice(0, room);
                  persist([...neoisRef.current, ...restore]);
                  const rest = archived.slice(room);
                  setArchived(rest);
                  save(archiveKey, rest);
                  onNotice(`Restored ${restore.length} archived Arkon(s).`);
                }}
              >
                Restore archived
              </button>
            </p>
          )}
        </section>
      )}
      {(!isEmpty || showCreate) && (
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>Arkons</h2>
            <p className="muted">
              An orchestra of models that work together. Give the team one task:
              the Lead Arkon plans, worker Arkons run in parallel on real chat
              calls, then the Lead combines the results. One plan, workers,
              synthesis — hard stop, no infinite loops. Empty roster, max 12 — Webi is the first Arkon.
            </p>
          </div>
          <span className="badge badge-ok">
            {enabledCount} of {neois.length} Arkons enabled
          </span>
        </div>
        <label className="field">
          <span>Team task</span>
          <textarea
            value={task}
            onChange={(e) => setTask(e.target.value)}
            placeholder="Build a tiny focus timer app and draft a launch email…"
            rows={3}
          />
        </label>
        <div className="field-row">
          <button
            className="primary-button"
            disabled={running || !task.trim()}
            onClick={() => void runTeam(task)}
          >
            {running ? 'Arkons working…' : 'Run the Arkons'}
          </button>
          <p className="muted small">
            Max {MAX_NEOS_PER_RUN} Arkons per run. Each Arkon call uses chat
            quota: one Lead plan call, one call per worker, one synthesis
            call. Lean prompts, staggered workers — free-tier per-minute
            limits still apply.
          </p>
        </div>
        {runError && <p className="error-note">{runError}</p>}
        {leadStatus && (
          <p className="muted">
            Lead Arkon {leadName}: <span className={`badge badge-${leadStatus === 'error' ? 'failed' : leadStatus}`}>{leadStatus}</span>
          </p>
        )}
        {planText && (
          <details className="neois-plan">
            <summary>Lead plan</summary>
            <pre className="file-content">{planText}</pre>
          </details>
        )}
        {entries.length > 0 && (
          <ul className="job-list">
            {entries.map((entry) => {
              const neoi = neois.find((n) => n.id === entry.neoiId);
              const code = entry.status === 'done' ? extractCodeBlock(entry.output) : null;
              return (
                <li key={entry.neoiId} className="job-card">
                  <div className="job-head">
                    <strong>{entry.name}</strong>
                    <span className={`badge badge-${entry.status === 'error' ? 'failed' : entry.status}`}>
                      {entry.status}
                    </span>
                    <span className="muted small">
                      {entry.role} · {neoiModelLabel(entry.model)}
                      {entry.source === 'specialty-code'
                        ? ' · specialty code (sandboxed)'
                        : ''}
                    </span>
                  </div>
                  <p className="muted small">Subtask: {entry.subtask}</p>
                  {entry.error && <p className="error-note">{entry.error}</p>}
                  {entry.output && <pre className="file-content">{entry.output}</pre>}
                  {entry.status === 'done' && (
                    <div className="export-actions">
                      <button
                        className="ghost-button"
                        onClick={() => {
                          onSaveFile(`Arkons — ${entry.name} result`, 'text', entry.output);
                          onNotice(`${entry.name} result saved to Files.`);
                        }}
                      >
                        Save result to Files
                      </button>
                      {code && neoi?.capabilities.code && (
                        <>
                          <button
                            className="ghost-button"
                            onClick={() => {
                              onSaveFile(
                                `Arkons — ${entry.name} code`,
                                code.language === 'html' ? 'app' : 'text',
                                code.code,
                              );
                              onNotice(`${entry.name} code saved to Files.`);
                            }}
                          >
                            Save code to Files
                          </button>
                          {code.language === 'html' && (
                            <button
                              className="ghost-button"
                              onClick={() => onOpenInMaker(`Arkons — ${entry.name} app`, code.code)}
                            >
                              Open in Live Maker
                            </button>
                          )}
                        </>
                      )}
                      {neoi?.capabilities.email && (
                        <button
                          className="ghost-button"
                          onClick={() => {
                            onSaveFile(
                              `Arkons — ${entry.name} email draft`,
                              'text',
                              emailDraftText(task, entry.name, entry.output),
                            );
                            onNotice('Email draft saved to Files. It was NOT sent — Phase 1 does not send email itself.');
                          }}
                        >
                          Save email draft (not sent)
                        </button>
                      )}
                      {neoi?.capabilities.checkout && (
                        <button
                          className="ghost-button"
                          onClick={() => {
                            onSaveFile(
                              `Arkons — ${entry.name} checkout summary`,
                              'text',
                              checkoutSummaryText(task, entry.name, entry.output),
                            );
                            onNotice('Checkout summary saved for your approval. Nothing was charged or bought.');
                          }}
                        >
                          Prepare checkout summary
                        </button>
                      )}
                      {entry.model === 'animatus' && (
                        <button className="ghost-button" onClick={() => onOpenView('animatus')}>
                          Open Animatus
                        </button>
                      )}
                      {entry.model === 'grolo' && (
                        <button className="ghost-button" onClick={() => onOpenView('cluster')}>
                          Open Model Cluster (Grolo)
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {finalAnswer && (
          <div className="neois-final">
            <h3>Team answer</h3>
            <pre className="file-content">{finalAnswer}</pre>
            <div className="export-actions">
              <button
                className="ghost-button"
                onClick={() => {
                  onSaveFile('Arkons — team answer', 'text', finalAnswer);
                  onNotice('Team answer saved to Files.');
                }}
              >
                Save team answer to Files
              </button>
            </div>
          </div>
        )}
      </section>
      )}

      {(showCreate || !isEmpty) && (
      <section className="panel">
        <h2>Make your own Arkon</h2>
        <p className="muted">
          Name it, describe the specialty, and the code model (Coder,
          Axlion Nemo 3.3) codes that Arkon for you. Preview it, test-run the
          specialty, save it, done — it joins the team and runs its code in
          team runs.
        </p>
        <div className="field-row">
          <label className="field">
            <span>Name</span>
            <input
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="e.g. Haiku"
            />
          </label>
          <label className="field">
            <span>Specialty</span>
            <input
              value={customSpecialty}
              onChange={(e) => setCustomSpecialty(e.target.value)}
              placeholder="e.g. turns any text into a haiku and counts the words"
            />
          </label>
        </div>
        <div className="export-actions">
          {isEmpty && customName.trim() === WEBI_TEMPLATE.name && (
            <button className="primary-button" onClick={createWebiDirect}>
              Create Webi
            </button>
          )}
          <button
            className={isEmpty && customName.trim() === WEBI_TEMPLATE.name ? 'ghost-button' : 'primary-button'}
            disabled={coding || !customName.trim() || !customSpecialty.trim()}
            onClick={() => void codeMyNeoi()}
          >
            {coding ? 'Coding your Arkon…' : 'Code my Arkon'}
          </button>
          <p className="muted small">
            One code-model call, uses chat quota. {NEOI_SPECIALTY_LIMIT_NOTE}
          </p>
        </div>
        {customError && <p className="error-note">{customError}</p>}
        {blueprint && (
          <div className="neois-editor">
            <h3>
              {customName.trim()} — {blueprint.role}
            </h3>
            <p className="muted">{blueprint.instructions}</p>
            <p className="muted small">
              Capabilities:{' '}
              {NEOI_CAPABILITIES.filter((c) => blueprint.capabilities[c.key])
                .map((c) => c.label)
                .join(' · ') || 'none switched on'}
            </p>
            <pre className="file-content">{blueprint.specialtyCode}</pre>
            <label className="field">
              <span>Test input</span>
              <input
                value={testInput}
                onChange={(e) => setTestInput(e.target.value)}
                placeholder="Sample task for the specialty code…"
              />
            </label>
            {testError && <p className="error-note">{testError}</p>}
            {testOutput && <pre className="file-content">{testOutput}</pre>}
            <div className="export-actions">
              <button className="primary-button" onClick={saveCustomNeoi}>
                Save Arkon
              </button>
              <button
                className="ghost-button"
                disabled={testing}
                onClick={() =>
                  void testSpecialty(blueprint.specialtyCode, testInput)
                }
              >
                {testing ? 'Running in sandbox…' : 'Test-run specialty'}
              </button>
              <button
                className="ghost-button"
                disabled={coding}
                onClick={() => void codeMyNeoi()}
              >
                Re-code
              </button>
              <button
                className="ghost-button danger"
                onClick={() => {
                  setBlueprint(null);
                  setTestOutput(null);
                  setTestError(null);
                }}
              >
                Discard
              </button>
            </div>
          </div>
        )}
      </section>
      )}

      {!isEmpty && (
      <>
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>Your Arkons</h2>
            <p className="muted">
              Stored on this device for your owner profile. {neois.length} of {MAX_NEOS} Arkons.
              {archived.length > 0
                ? ` ${archived.length} starter Arkon(s) archived, not deleted.`
                : ''}
            </p>
          </div>
          <div className="export-actions">
            <button
              className="ghost-button"
              disabled={!canCreateNeoi(neois)}
              onClick={startCreate}
            >
              Create
            </button>
            <button
              className="ghost-button"
              disabled={!canCreateNeoi(neois)}
              onClick={startNew}
            >
              + New Arkon
            </button>
            {archived.length > 0 && (
              <button
                className="ghost-button"
                onClick={() => {
                  const room = Math.max(0, MAX_NEOS - neoisRef.current.length);
                  const restore = archived.slice(0, room);
                  persist([...neoisRef.current, ...restore]);
                  const rest = archived.slice(room);
                  setArchived(rest);
                  save(archiveKey, rest);
                  onNotice(`Restored ${restore.length} archived Arkon(s).`);
                }}
              >
                Restore archived
              </button>
            )}
          </div>
        </div>
        {!canCreateNeoi(neois) && <p className="muted">{NEOIS_MAX_NOTE}</p>}
        <div className="node-grid">
          {neois.map((neoi) => (
            <article key={neoi.id} className="node-card">
              <h3>{neoi.name}</h3>
              <p className="node-role">{neoi.role}</p>
              <p className="node-model">
                {neoiModelLabel(neoi.model)}
                {isCustomNeoi(neoi) ? ' · custom-coded' : ''}
              </p>
              {neoi.specialty && (
                <p className="muted small">Specialty: {neoi.specialty}</p>
              )}
              <p className="muted small">
                {NEOI_CAPABILITIES.filter((c) => neoi.capabilities[c.key])
                  .map((c) => c.label)
                  .join(' · ') || 'No capabilities switched on'}
              </p>
              {neoi.body.kind !== 'none' && (
                <p className="muted small">
                  Body: {neoi.body.label || neoi.body.endpointUrl || neoi.body.kind}
                  {' '}(paired, status only)
                </p>
              )}
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={neoi.enabled}
                  onChange={(e) =>
                    persist(
                      neoisRef.current.map((n) =>
                        n.id === neoi.id ? { ...n, enabled: e.target.checked } : n,
                      ),
                    )
                  }
                />
                On the team
              </label>
              <div className="export-actions">
                <button className="ghost-button" onClick={() => startEdit(neoi)}>Edit</button>
                <button className="ghost-button danger" onClick={() => deleteNeoi(neoi)}>
                  Delete
                </button>
              </div>
              {neoi.name === WEBI_TEMPLATE.name && (
                <>
                  <button
                    className="primary-button"
                    onClick={() => {
                      setTask(WEBI_YOUTUBE_TASK.teamTask);
                      if (onWebiYouTubeLogin) onWebiYouTubeLogin();
                      else onNotice(WEBI_YOUTUBE_TASK.note);
                    }}
                  >
                    {WEBI_YOUTUBE_TASK.label}
                  </button>
                  <p className="muted small">{WEBI_YOUTUBE_TASK.note}</p>
                </>
              )}
            </article>
          ))}
        </div>

        {draft && (
          <div className="neois-editor">
            <h3>{neois.some((n) => n.id === draft.id) ? `Edit ${draft.name || 'Arkon'}` : 'New Arkon'}</h3>
            <div className="field-row">
              <label className="field">
                <span>Name</span>
                <input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="e.g. Builder"
                />
              </label>
              <label className="field">
                <span>Role</span>
                <input
                  value={draft.role}
                  onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                  placeholder="e.g. Writes code"
                />
              </label>
              <label className="field">
                <span>Model</span>
                <select
                  value={draft.model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value as NeoiModel })}
                >
                  {NEOI_MODEL_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              <span>Personality / instructions</span>
              <textarea
                value={draft.instructions}
                onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
                rows={3}
                placeholder="How this Arkon should work…"
              />
            </label>
            <div className="neois-caps">
              {NEOI_CAPABILITIES.map((cap) => (
                <label key={cap.key} className="check-field">
                  <input
                    type="checkbox"
                    checked={draft.capabilities[cap.key]}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        capabilities: {
                          ...draft.capabilities,
                          [cap.key]: e.target.checked,
                        } as Record<NeoiCapability, boolean>,
                      })
                    }
                  />
                  {cap.label} <span className="muted small">({cap.stateLabel})</span>
                </label>
              ))}
            </div>
            <div className="field-row">
              <label className="field">
                <span>Body</span>
                <select
                  value={draft.body.kind}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      body: { ...draft.body, kind: e.target.value as NeoiBodyKind },
                    })
                  }
                >
                  <option value="none">No body</option>
                  <option value="usb">Paired USB device</option>
                  <option value="serial">Paired serial device</option>
                  <option value="endpoint">Body endpoint URL</option>
                </select>
              </label>
              {draft.body.kind === 'endpoint' ? (
                <label className="field">
                  <span>Body endpoint URL (no secrets in it)</span>
                  <input
                    value={draft.body.endpointUrl ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        body: { ...draft.body, endpointUrl: e.target.value },
                      })
                    }
                    placeholder="https://my-robot.example/body"
                  />
                </label>
              ) : draft.body.kind !== 'none' ? (
                <label className="field">
                  <span>Paired device label</span>
                  <input
                    value={draft.body.label ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        body: { ...draft.body, label: e.target.value },
                      })
                    }
                    placeholder="Connect a device below, then give it to this Arkon"
                  />
                </label>
              ) : null}
            </div>
            {(draft.custom || draft.specialtyCode) && (
              <>
                <label className="field">
                  <span>Specialty</span>
                  <input
                    value={draft.specialty ?? ''}
                    onChange={(e) =>
                      setDraft({ ...draft, specialty: e.target.value })
                    }
                    placeholder="What this Arkon specialises in…"
                  />
                </label>
                <label className="field">
                  <span>Specialty code (sandboxed, re-validated on save)</span>
                  <textarea
                    value={draft.specialtyCode ?? ''}
                    onChange={(e) =>
                      setDraft({ ...draft, specialtyCode: e.target.value })
                    }
                    rows={8}
                    spellCheck={false}
                  />
                </label>
                <p className="muted small">{NEOI_SPECIALTY_LIMIT_NOTE}</p>
                <label className="field">
                  <span>Test input</span>
                  <input
                    value={testInput}
                    onChange={(e) => setTestInput(e.target.value)}
                    placeholder="Sample task for the specialty code…"
                  />
                </label>
                {testError && <p className="error-note">{testError}</p>}
                {testOutput && <pre className="file-content">{testOutput}</pre>}
                <div className="export-actions">
                  <button
                    className="ghost-button"
                    disabled={testing || !draft.specialtyCode}
                    onClick={() =>
                      void testSpecialty(draft.specialtyCode ?? '', testInput)
                    }
                  >
                    {testing ? 'Running in sandbox…' : 'Test-run specialty'}
                  </button>
                  <button
                    className="ghost-button"
                    disabled={coding}
                    onClick={() => void recodeDraft()}
                  >
                    {coding ? 'Coding…' : 'Re-code with model'}
                  </button>
                </div>
              </>
            )}
            {formError && <p className="error-note">{formError}</p>}
            <div className="export-actions">
              <button className="primary-button" onClick={saveDraft}>Save Arkon</button>
              <button
                className="ghost-button"
                onClick={() => {
                  setEditingId(null);
                  setDraft(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Capabilities, honestly</h2>
        <div className="node-grid">
          {NEOI_CAPABILITIES.map((cap) => (
            <article key={cap.key} className="node-card">
              <h3>{cap.label}</h3>
              <span className={`badge ${cap.state === 'real' ? 'badge-ok' : cap.state === 'not-connected' ? 'badge-missing' : 'badge-running'}`}>
                {cap.stateLabel}
              </span>
              <p className="muted small">{cap.detail}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>USB device + body</h2>
        <p className="muted">{support.message}</p>
        <div className="export-actions">
          <button className="primary-button" disabled={!support.usb} onClick={() => void connectUsb()}>
            Connect USB device
          </button>
          <button className="ghost-button" disabled={!support.serial} onClick={() => void connectSerial()}>
            Connect serial device
          </button>
        </div>
        {usbError && <p className="error-note">{usbError}</p>}
        {devices.length === 0 ? (
          <p className="muted">No device paired in this session.</p>
        ) : (
          <ul className="job-list">
            {devices.map((device) => (
              <li key={device.id} className="job-card">
                <div className="job-head">
                  <strong>{device.label}</strong>
                  <span className="badge badge-ok">paired · info only</span>
                </div>
                <p className="muted small">
                  Phase 1 sends no commands to this device. Give it to an Arkon
                  as a body to pair them; movement needs compatible hardware
                  and firmware and is not driven yet.
                </p>
                <div className="export-actions">
                  <button className="ghost-button" onClick={() => giveBody(device)}>
                    Give to edited Arkon as body
                  </button>
                  <button className="ghost-button danger" onClick={() => void disconnectDevice(device)}>
                    Disconnect
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <NeoiFamilyComputer
        ownerId={ownerId}
        neois={neois}
        onNotice={onNotice}
      />

      <NeoiComputers
        ownerId={ownerId}
        neois={neois}
        onNotice={onNotice}
        onOpenView={onOpenView}
      />
      </>
      )}
    </div>
  );
}
