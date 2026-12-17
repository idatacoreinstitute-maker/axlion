export interface DextramStepDef{key:string;label:string;model:string}
export interface DextramTier{id:string;label:string;strategy:string;oneLiner:string;calls:number;steps:DextramStepDef[]}
export const DEXTRAM_MODELS:{coder:string;reviewer:string};
export const DEXTRAM_TIERS:DextramTier[];
export function dextramTier(id:unknown):DextramTier|null;
export function dextramStepPrompt(tierId:string,step:DextramStepDef,task:string,prior?:Array<Record<string,unknown>>):string;
export function runDextram(args:{tierId:string;task:string;callStep:(step:DextramStepDef,prompt:string)=>Promise<{output:string;actualModel?:string;providerLabel?:string}>}):Promise<{tier:string;label:string;strategy:string;text:string;degraded:string;callsMade:number;model:string;providerLabel:string;steps:Array<Record<string,unknown>>}>;
