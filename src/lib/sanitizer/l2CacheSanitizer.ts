import { sanitizeSecrets } from './engine';
import { generateKrokiDiagramUrls } from '../integrations/kroki';
import type { RepositoryAnalysisResult } from '../types';

export const MAX_L2_CACHE_DEPTH = 8;
/** Matches existing MAX_ANALYSIS_RESULTS_BYTES (2 MB UTF-8) contract in src/lib/actions.ts. */
export const MAX_L2_CACHE_BYTES = 2_000_000;

export type L2SanitizationFailureReason =
  | 'non_plain_object'
  | 'unsupported_value'
  | 'cycle_detected'
  | 'max_depth_exceeded'
  | 'payload_too_large'
  | 'unserializable';

export type L2SanitizationResult<T> =
  | { ok: true; value: T; mermaidRedacted: boolean }
  | { ok: false; reason: L2SanitizationFailureReason; message: string };

export class L2CacheSanitizationError extends Error {
  readonly code = 'L2_CACHE_SANITIZATION_FAILED' as const;
  readonly reason: L2SanitizationFailureReason;

  constructor(reason: L2SanitizationFailureReason, message: string) {
    super(message);
    this.name = 'L2CacheSanitizationError';
    this.reason = reason;
  }
}

const UTF8_ENCODER = new TextEncoder();
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

type InternalNodeResult =
  | { ok: true; value: unknown }
  | { ok: false; reason: L2SanitizationFailureReason; message: string };

function sanitizeNode(
  value: unknown,
  depth: number,
  ancestors: WeakSet<object>,
  inArray: boolean
): InternalNodeResult {
  if (value === null || typeof value === 'boolean') {
    return { ok: true, value };
  }
  if (typeof value === 'string') {
    return { ok: true, value: sanitizeSecrets(value) };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return {
        ok: false,
        reason: 'unsupported_value',
        message: 'L2 cache payload contains a non-finite numeric value.',
      };
    }
    return { ok: true, value };
  }
  if (typeof value === 'undefined') {
    if (inArray) {
      return {
        ok: false,
        reason: 'unsupported_value',
        message: 'L2 cache payload array contains an unsupported undefined element.',
      };
    }
    return { ok: true, value: undefined };
  }
  if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
    return {
      ok: false,
      reason: 'unsupported_value',
      message: 'L2 cache payload contains an unsupported value type.',
    };
  }

  // Remaining values are non-null objects or arrays
  if (depth >= MAX_L2_CACHE_DEPTH) {
    return {
      ok: false,
      reason: 'max_depth_exceeded',
      message: `L2 cache payload exceeded maximum nesting depth (${MAX_L2_CACHE_DEPTH}).`,
    };
  }

  const objRef = value as object;
  if (ancestors.has(objRef)) {
    return {
      ok: false,
      reason: 'cycle_detected',
      message: 'L2 cache payload contains a circular reference.',
    };
  }

  if (Array.isArray(value)) {
    if (Object.getOwnPropertySymbols(value).length > 0) {
      return {
        ok: false,
        reason: 'unsupported_value',
        message: 'L2 cache payload array contains symbol-keyed properties.',
      };
    }
    ancestors.add(objRef);
    try {
      const cloned: unknown[] = [];
      for (let i = 0; i < value.length; i++) {
        if (!(i in value)) {
          return {
            ok: false,
            reason: 'unsupported_value',
            message: 'L2 cache payload contains a sparse array.',
          };
        }
        const elemRes = sanitizeNode(value[i], depth + 1, ancestors, true);
        if (!elemRes.ok) return elemRes;
        cloned.push(elemRes.value);
      }
      return { ok: true, value: cloned };
    } finally {
      ancestors.delete(objRef);
    }
  }

  if (!isPlainObject(value)) {
    return {
      ok: false,
      reason: 'non_plain_object',
      message: 'L2 cache payload contains a non-plain object.',
    };
  }

  if (Object.getOwnPropertySymbols(value).length > 0) {
    return {
      ok: false,
      reason: 'unsupported_value',
      message: 'L2 cache payload contains symbol-keyed properties.',
    };
  }

  ancestors.add(objRef);
  try {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if (DANGEROUS_KEYS.has(key)) continue;
      const propVal = value[key];
      if (typeof propVal === 'undefined') continue;
      const childRes = sanitizeNode(propVal, depth + 1, ancestors, false);
      if (!childRes.ok) return childRes;
      out[key] = childRes.value;
    }
    return { ok: true, value: out };
  } finally {
    ancestors.delete(objRef);
  }
}

function measureUtf8JsonBytes(value: unknown): number | null {
  try {
    const serialized = JSON.stringify(value);
    if (typeof serialized !== 'string') return null;
    return UTF8_ENCODER.encode(serialized).length;
  } catch {
    return null;
  }
}

/**
 * Pure, non-mutating sanitizer for arbitrary JSON-compatible L2 cache values.
 * Rejects non-plain objects, functions/symbols/bigints, non-finite numbers,
 * sparse arrays, cycles, excessive depth (> 8), and oversized UTF-8 payloads (> 2 MB).
 */
export function sanitizeL2CacheValue<T>(input: T): L2SanitizationResult<T> {
  let nodeRes: InternalNodeResult;
  try {
    const ancestors = new WeakSet<object>();
    nodeRes = sanitizeNode(input, 0, ancestors, false);
  } catch {
    return {
      ok: false,
      reason: 'unserializable',
      message: 'L2 cache payload could not be safely inspected.',
    };
  }
  if (!nodeRes.ok) {
    return nodeRes;
  }
  if (typeof nodeRes.value === 'undefined') {
    return {
      ok: false,
      reason: 'unsupported_value',
      message: 'L2 cache payload cannot be undefined.',
    };
  }

  const byteLen = measureUtf8JsonBytes(nodeRes.value);
  if (byteLen === null) {
    return {
      ok: false,
      reason: 'unserializable',
      message: 'L2 cache payload could not be serialized as JSON.',
    };
  }
  if (byteLen > MAX_L2_CACHE_BYTES) {
    return {
      ok: false,
      reason: 'payload_too_large',
      message: `L2 cache payload exceeds maximum UTF-8 size (${MAX_L2_CACHE_BYTES} bytes).`,
    };
  }

  return { ok: true, value: nodeRes.value as T, mermaidRedacted: false };
}

/**
 * Validates and produces a brand-new, secret-scrubbed RepositoryAnalysisResult copy
 * suitable for persistent L2 caching and live sanitized HTTP responses.
 * Regenerates Kroki diagram URLs whenever Mermaid content changes under redaction.
 */
export function sanitizeAnalysisResultForL2Cache(
  input: RepositoryAnalysisResult
): L2SanitizationResult<RepositoryAnalysisResult> {
  if (!isPlainObject(input)) {
    return {
      ok: false,
      reason: 'non_plain_object',
      message: 'L2 cache analysis result must be a plain object.',
    };
  }

  let originalMermaid = '';
  let hasKrokiInput = false;
  try {
    originalMermaid = typeof input.mermaidArchitecture === 'string' ? input.mermaidArchitecture : '';
    hasKrokiInput =
      Object.prototype.hasOwnProperty.call(input, 'krokiDiagramUrls') &&
      input.krokiDiagramUrls !== undefined;

    if (hasKrokiInput) {
      if (!isPlainObject(input.krokiDiagramUrls)) {
        return {
          ok: false,
          reason: 'non_plain_object',
          message: 'Invalid Kroki diagram metadata in L2 cache payload.',
        };
      }
      const kroki = input.krokiDiagramUrls as Record<string, unknown>;
      if (
        typeof kroki.svgUrl !== 'string' ||
        typeof kroki.pngUrl !== 'string' ||
        typeof kroki.embedMarkdown !== 'string'
      ) {
        return {
          ok: false,
          reason: 'unsupported_value',
          message: 'Kroki diagram URL fields must be strings.',
        };
      }
    }
  } catch {
    return {
      ok: false,
      reason: 'unserializable',
      message: 'L2 cache payload metadata could not be safely inspected.',
    };
  }

  const baseRes = sanitizeL2CacheValue<RepositoryAnalysisResult>(input);
  if (!baseRes.ok) {
    return baseRes;
  }

  const sanitized = baseRes.value;
  const sanitizedMermaid = typeof sanitized.mermaidArchitecture === 'string' ? sanitized.mermaidArchitecture : '';
  const mermaidRedacted = sanitizedMermaid !== originalMermaid;

  if (hasKrokiInput && mermaidRedacted) {
    const repoLabel = typeof sanitized.repo === 'string' && sanitized.repo.trim() ? sanitized.repo : 'repository';
    sanitized.krokiDiagramUrls = generateKrokiDiagramUrls(sanitizedMermaid, repoLabel);

    const regenByteLen = measureUtf8JsonBytes(sanitized);
    if (regenByteLen === null) {
      return {
        ok: false,
        reason: 'unserializable',
        message: 'L2 cache payload could not be serialized after diagram regeneration.',
      };
    }
    if (regenByteLen > MAX_L2_CACHE_BYTES) {
      return {
        ok: false,
        reason: 'payload_too_large',
        message: `L2 cache payload exceeds maximum UTF-8 size (${MAX_L2_CACHE_BYTES} bytes).`,
      };
    }
  }

  return { ok: true, value: sanitized, mermaidRedacted };
}
