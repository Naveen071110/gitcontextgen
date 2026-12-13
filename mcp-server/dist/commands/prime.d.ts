export interface PrimeOptions {
    limit?: string | number;
    out?: string;
}
export declare function executePrime(targetPath?: string, options?: PrimeOptions): Promise<string>;
