export interface CodeViewerSessionState {
  docKey: string;
  isEditing: boolean;
  localDraft: string;
  editStartSnapshot: string | null;
}

export function buildDocumentDraftKey(scopeKey: string, docId: string): string {
  return `${scopeKey}::${docId}`;
}

export function getAuthoritativeContent(
  drafts: Record<string, string>,
  docKey: string,
  baseContent: string
): string {
  return Object.prototype.hasOwnProperty.call(drafts, docKey)
    ? drafts[docKey]
    : baseContent;
}

export function applyDraftEdit(
  drafts: Record<string, string>,
  docKey: string,
  nextContent: string,
  baseContent: string
): Record<string, string> {
  if (nextContent === baseContent) {
    if (!Object.prototype.hasOwnProperty.call(drafts, docKey)) {
      return drafts;
    }
    const next = { ...drafts };
    delete next[docKey];
    return next;
  }
  return {
    ...drafts,
    [docKey]: nextContent,
  };
}

export function resetDraftKey(
  drafts: Record<string, string>,
  docKey: string
): Record<string, string> {
  if (!Object.prototype.hasOwnProperty.call(drafts, docKey)) {
    return drafts;
  }
  const next = { ...drafts };
  delete next[docKey];
  return next;
}

export function resetDraftsForScope(
  drafts: Record<string, string>,
  scopeKey: string
): Record<string, string> {
  const prefix = `${scopeKey}::`;
  let changed = false;
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(drafts)) {
    if (key.startsWith(prefix)) {
      changed = true;
    } else {
      next[key] = value;
    }
  }
  return changed ? next : drafts;
}

export function countDraftsForScope(
  drafts: Record<string, string>,
  scopeKey: string
): number {
  const prefix = `${scopeKey}::`;
  let count = 0;
  for (const key of Object.keys(drafts)) {
    if (key.startsWith(prefix)) {
      count += 1;
    }
  }
  return count;
}

export function getSafeDownloadFilename(
  rawFilename: string,
  fallback = 'context.md'
): string {
  const stripped = (rawFilename || '')
    .trim()
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim();
  const segments = stripped.split(/[\\/]+/).filter(Boolean);
  const lastSegment = segments[segments.length - 1] || '';
  const sanitized = lastSegment
    .replace(/[<>:"|?*\x00-\x1f]/g, '-')
    .replace(/^\.+$/, '')
    .trim();
  return sanitized || fallback;
}

export function buildHeredocCommand(filename: string, content: string): string {
  const safeName = getSafeDownloadFilename(filename, 'CLAUDE.md');
  let delimiter = 'EOF';
  while (new RegExp(`^${delimiter}$`, 'm').test(content)) {
    delimiter = delimiter === 'EOF' ? 'GITCONTEXTGEN_EOF' : `${delimiter}_END`;
  }
  return `cat << '${delimiter}' > ${safeName}\n${content}\n${delimiter}`;
}

export function createInitialSessionState(
  docKey: string,
  baseContent: string
): CodeViewerSessionState {
  return {
    docKey,
    isEditing: false,
    localDraft: baseContent,
    editStartSnapshot: null,
  };
}

export function syncSessionOnTargetChange(
  state: CodeViewerSessionState,
  nextDocKey: string,
  nextBaseContent: string
): CodeViewerSessionState {
  if (nextDocKey !== state.docKey) {
    return {
      docKey: nextDocKey,
      isEditing: false,
      localDraft: nextBaseContent,
      editStartSnapshot: null,
    };
  }
  return state;
}

export function enterEditSession(
  state: CodeViewerSessionState,
  currentContent: string
): CodeViewerSessionState {
  return {
    ...state,
    isEditing: true,
    editStartSnapshot: currentContent,
  };
}

export function exitSessionToPreview(
  state: CodeViewerSessionState
): CodeViewerSessionState {
  return {
    ...state,
    isEditing: false,
    editStartSnapshot: null,
  };
}

export function cancelEditSession(
  state: CodeViewerSessionState,
  fallbackBase: string
): { nextState: CodeViewerSessionState; restoreValue: string } {
  const restoreValue = state.editStartSnapshot ?? fallbackBase;
  return {
    restoreValue,
    nextState: {
      ...state,
      isEditing: false,
      localDraft: restoreValue,
      editStartSnapshot: null,
    },
  };
}

export function resetSessionToGenerated(
  state: CodeViewerSessionState,
  baseContent: string
): CodeViewerSessionState {
  return {
    docKey: state.docKey,
    isEditing: false,
    localDraft: baseContent,
    editStartSnapshot: null,
  };
}
