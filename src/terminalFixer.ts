// GPT-OSS-20B terminal fixer (Afraz 2026-12-13): model reads serial
// log, proposes ONE command at a time, user approves each run.
// Pure helpers here; UI in LinuxApp terminal drawer.
export const TERMINAL_FIXER_MODEL = 'openai/gpt-oss-20b';
export const TERMINAL_FIXER_MAX_STEPS = 8;

const BLOCKED: Array<[RegExp, string]> = [
  [/\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\s+(\/|\/\*|~|\$HOME)(\s|$)/i, 'recursive delete of root/home'],
  [/\bmkfs\b/i, 'format filesystem'],
  [/\bdd\b[^|]*\bof=\/dev\//i, 'raw disk write'],
  [/>\s*\/dev\/(sd|vd|nvme|mmcblk)/i, 'raw disk write'],
  [/\b(curl|wget)\b[^|]*\|\s*(sh|bash|ash)\b/i, 'pipe download to shell'],
  [/\bchmod\s+(-R\s+)?777\s+\//i, 'chmod 777 on system path'],
  [/\b(passwd|chpasswd)\b/i, 'password change'],
  [/\b(shutdown|poweroff|halt)\b/i, 'power off'],
  [/\breboot\b/i, 'reboot'],
  [/AXLION_ACCESS_CODE|GROQ_API_KEY|ELEVENLABS_API_KEY|KAGGLE_API_TOKEN|ADDY_API_KEY/i, 'secret access'],
  [/\bhistory\s+-c\b/i, 'history wipe'],
];

export function blockedFixerCommand(cmd: string): string | null {
  const c = cmd.trim();
  if (!c) return 'empty command';
  if (c.length > 500) return 'command too long';
  if (/[\n\r]/.test(c)) return 'multi-line command';
  for (const [re, why] of BLOCKED) if (re.test(c)) return why;
  return null;
}

/** Parse model reply: expects JSON {diagnosis, command|null, done}. */
export function parseFixerReply(text: string): { diagnosis: string; command: string | null; done: boolean } {
  const m = text.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const o = JSON.parse(m[0]);
      return {
        diagnosis: String(o.diagnosis ?? '').slice(0, 600),
        command: o.command ? String(o.command).trim() : null,
        done: Boolean(o.done),
      };
    } catch { /* fall through */ }
  }
  return { diagnosis: text.slice(0, 600), command: null, done: false };
}

export function fixerPrompt(problem: string, log: string, history: string[]): string {
  return [
    'You are GPT-OSS-20B fixing AstraOS Linux (Alpine 3.25 x86 + Xfce in v86 browser VM).',
    'Reply ONLY JSON: {"diagnosis":"short","command":"one shell command or null","done":false}',
    'One command at a time, read-only diagnostics first. Never destructive, never secrets, never reboot/poweroff.',
    `Problem: ${problem || 'Desktop/boot problem from log'}`,
    history.length ? `Already ran:\n${history.join('\n')}` : '',
    `Serial log tail:\n${log.slice(-6000)}`,
  ].filter(Boolean).join('\n\n');
}
