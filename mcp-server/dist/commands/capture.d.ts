export interface CaptureOptions {
    limit?: string | number;
    json?: boolean;
}
export interface CaptureReport {
    repoId: string;
    scannedCommits: number;
    capturedCount: number;
    skippedCount: number;
}
export declare function executeCapture(targetPath?: string, options?: CaptureOptions): Promise<CaptureReport>;
