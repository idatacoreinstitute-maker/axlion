export const CLOUDFLARE_PAGES_LIMITS: { maxFiles:number; maxTotalBytes:number; maxFileBytes:number; note:string };
export interface PagesFile { path:string; content:string }
export function planCloudflarePagesWebsite(input?: { name?:string; files?:PagesFile[]; html?:string; approved?:boolean }): any;
export function cloudflarePagesManifest(files:PagesFile[], hashAsset:(f:PagesFile)=>string): { manifest:Record<string,string>; assets:(PagesFile&{hash:string})[]; fields:Record<string,string> };
export function cloudflareContentType(path:string): string;
