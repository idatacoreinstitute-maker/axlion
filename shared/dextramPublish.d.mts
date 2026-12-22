export function extractWebsiteHtml(reply: unknown): string | null;
export function websiteNameFromHtml(html: unknown, fallback?: string): string;
export function planDextramPublish(opts?: { name?: string; reply?: string; html?: string; approved?: boolean }): {
  status: string; source: string; action: unknown; errors?: string[];
  approvalQuestion?: string; domain?: { host: string }; html?: string; slug?: string;
};
