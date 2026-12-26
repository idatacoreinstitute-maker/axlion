export interface VexenoStepDef {
  key: string;
  label: string;
  model: string;
  parallel?: string;
}
export interface VexenoTier {
  id: string;
  label: string;
  strategy: 'careful' | 'verification' | 'debate' | 'orchestration';
  oneLiner: string;
  calls: number;
  steps: VexenoStepDef[];
}
export const VEXENO_MODELS: { careful: string; verifier: string; fast: string };
export const VEXENO_CAPS: { question: number; prior: number; output: number };
export const VEXENO_TIERS: VexenoTier[];
export function vexenoTier(id: unknown): VexenoTier | null;
export function vexenoQuestion(messages: unknown): string;
export function vexenoStepPrompt(
  tierId: string,
  step: VexenoStepDef,
  question: string,
  prior?: Array<Record<string, unknown>>,
): string;
export function runVexeno(args: {
  tierId: string;
  question: string;
  callStep: (
    step: VexenoStepDef,
    prompt: string,
  ) => Promise<{ output: string; actualModel?: string; providerLabel?: string }>;
}): Promise<{
  tier: string;
  label: string;
  strategy: string;
  text: string;
  degraded: string;
  callsMade: number;
  model: string;
  providerLabel: string;
  steps: Array<Record<string, unknown>>;
}>;
export const VEXENO_DECISION_LABELS: string[];
export const VEXENO_VERIFY_LABELS: string[];
export function extractVexenoFinal(text: unknown, labels?: string[]): string | null;
export function vexenoLabelsForStep(stepKey: string): string[];
export function vexenoFormatOk(text: unknown, stepKey: string): boolean;
export function stripReasoningLeak(text: unknown): string;
