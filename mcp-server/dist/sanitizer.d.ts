export interface SanitizeAuditFinding {
    label: string;
    count: number;
}
export interface SanitizeMcpAuditResult {
    sanitizedText: string;
    redactionsCount: number;
    redactedClasses: string[];
    findings: SanitizeAuditFinding[];
}
export declare function sanitizeMcpTextWithAudit(text: string): SanitizeMcpAuditResult;
export declare function sanitizeMcpText(text: string): string;
