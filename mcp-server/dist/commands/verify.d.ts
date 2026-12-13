export interface VerifyOptions {
    all?: boolean;
    json?: boolean;
}
export interface SecretLeakFinding {
    file: string;
    classes: string[];
    count: number;
}
export interface VerifyReport {
    passed: boolean;
    repoRoot: string;
    scannedFilesCount: number;
    secretLeaks: SecretLeakFinding[];
    orphanedRefs: Array<{
        source: string;
        refPath: string;
    }>;
    warnings: string[];
}
export declare function executeVerify(targetPath?: string, options?: VerifyOptions): Promise<VerifyReport>;
