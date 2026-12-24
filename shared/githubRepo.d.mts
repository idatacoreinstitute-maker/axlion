export const GITHUB_REPO_ENV: string;
export const GITHUB_REPO_SETUP_STEP: string;
export const GITHUB_APP_NOTE: string;
export function planGithubRepo(input?: { name?: string; description?: string; approved?: boolean }): any;
export const AXLION_SOURCE_REPO: string;
export function isExcludedImportPath(path?: string): boolean;
export function planGithubImport(input?: any): any;
