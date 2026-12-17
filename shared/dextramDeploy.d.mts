export interface DeployTarget {
  id: string;
  label: string;
  domainSuffix: string;
  backend: boolean;
  staticOnly: boolean;
  limits: string;
  afrazStep: string;
}
export interface DeployFile { path: string; content?: string }
export interface DeployValidation {
  ok: boolean; errors: string[]; warnings: string[];
  hasBackend: boolean; totalBytes: number; fileCount: number;
}
export interface DeployPlan {
  status: 'invalid' | 'awaiting-approval' | 'ready';
  target?: DeployTarget;
  slug?: string;
  domain?: { kind: string; host: string; note: string };
  validation?: DeployValidation;
  errors: string[];
  steps?: string[];
  action: { type: string; targetId: string; slug: string; url: string } | null;
  approvalQuestion?: string;
}
export const DEPLOY_TARGETS: DeployTarget[];
export function slugifyProject(name: unknown): string;
export function validateDeployFiles(files: DeployFile[]): DeployValidation;
export function recommendTarget(input?: { hasBackend?: boolean }): string;
export function planDeploy(input?: {
  name?: string; files?: DeployFile[]; target?: string;
  customDomain?: string; approved?: boolean;
}): DeployPlan;
export function deployArtifacts(targetId: string): DeployFile[];
