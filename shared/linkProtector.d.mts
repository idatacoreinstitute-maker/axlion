export interface LinkRiskReason {
  code: string;
  points: number;
  text: string;
}
export interface LinkAssessment {
  url: string;
  host: string;
  score: number;
  level: 'safe' | 'caution' | 'danger';
  shouldWarn: boolean;
  reasons: LinkRiskReason[];
}
export declare function assessLink(raw: unknown): LinkAssessment;
export declare const LINK_PROTECTOR_NOTE: string;
