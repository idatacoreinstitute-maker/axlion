export const VONO_ADAPTER: {
  id: string; label: string; version: string; phase: string;
  approvedAt: string; adapterFile: string; adapterSha256: string;
  baseModel: string; trainingData: string; steps: number;
  valBefore: number; valBest: number;
  samples: { id: string; label: string; url: string }[];
  runnerEnv: string[];
};
export function validateVonoRequest(body: unknown):
  | { error: string }
  | { value: { text: string; approved: boolean } };
