export declare function isBlockedHost(hostname: unknown): boolean;
export declare function validateBrowseUrl(
  raw: unknown,
): { url: string; error?: undefined } | { error: string; url?: undefined };
