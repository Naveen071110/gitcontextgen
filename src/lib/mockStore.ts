import { Project, DocAsset, Release, Subscriber, UserSubscription, DfyOnboarding, ProjectMemory, McpAccessToken } from './types';

// In-memory global store with globalThis persistence
const globalObj = globalThis as unknown as {
  __memoryProjects?: Map<string, Project>;
  __memoryDocAssets?: Map<string, DocAsset[]>;
  __memoryReleases?: Map<string, Release[]>;
  __memorySubscribers?: Map<string, Subscriber[]>;
  __memorySubscriptions?: Map<string, UserSubscription>;
  __memoryDfyOnboardings?: Map<string, DfyOnboarding>;
  __memoryL2Cache?: Map<string, { data: any; timestamp: number }>;
  __memoryProjectMemories?: Map<string, ProjectMemory>;
  __memoryMcpTokens?: Map<string, McpAccessToken & { token_hash: string }>;
};

const memoryProjects: Map<string, Project> = globalObj.__memoryProjects || (globalObj.__memoryProjects = new Map());
const memoryDocAssets: Map<string, DocAsset[]> = globalObj.__memoryDocAssets || (globalObj.__memoryDocAssets = new Map());
const memoryReleases: Map<string, Release[]> = globalObj.__memoryReleases || (globalObj.__memoryReleases = new Map());
const memorySubscribers: Map<string, Subscriber[]> = globalObj.__memorySubscribers || (globalObj.__memorySubscribers = new Map());
const memorySubscriptions: Map<string, UserSubscription> = globalObj.__memorySubscriptions || (globalObj.__memorySubscriptions = new Map());
const memoryDfyOnboardings: Map<string, DfyOnboarding> = globalObj.__memoryDfyOnboardings || (globalObj.__memoryDfyOnboardings = new Map());
const memoryL2Cache: Map<string, { data: any; timestamp: number }> = globalObj.__memoryL2Cache || (globalObj.__memoryL2Cache = new Map());
const memoryProjectMemories: Map<string, ProjectMemory> = globalObj.__memoryProjectMemories || (globalObj.__memoryProjectMemories = new Map());
const memoryMcpTokens: Map<string, McpAccessToken & { token_hash: string }> = globalObj.__memoryMcpTokens || (globalObj.__memoryMcpTokens = new Map());

// Seed mock project ONLY in non-production dev/test environments (never in production)
const sampleId = 'demo-project-123';
const sampleSlug = 'repopulse-ai-demo';

if (process.env.NODE_ENV !== 'production' && !memoryProjects.has(sampleId)) {
  memoryProjects.set(sampleId, {
    id: sampleId,
    user_id: 'demo-user-1',
    repo_url: 'https://github.com/repopulse/repopulse-ai',
    slug: sampleSlug,
    webhook_secret: 'whsec_repopulse_demo_secret_2026',
    branding_color: '#6366f1',
    created_at: new Date().toISOString(),
  });

  memoryDocAssets.set(sampleId, [
    {
      id: 'asset-1',
      project_id: sampleId,
      type: 'context',
      content: `# CLAUDE.md - GitContextGen Development Guide

## Project Overview
**GitContextGen** is a production-ready Next.js 16 App Router application for AI repository context generation, Mermaid.js architecture visualization, and release automation.

- **Stack**: Next.js 16, Tailwind CSS v4, Lucide React, Supabase PostgreSQL, Sonnet 5 / Claude Code, Resend API.
- **Goal**: Help developers maintain CLAUDE.md & AGENT_README.md context files and automate release note emails upon GitHub push events.

---

## Key Commands
\`\`\`bash
npm run dev
npm run build
npm run lint
\`\`\``,
      updated_at: new Date().toISOString(),
    },
    {
      id: 'asset-2',
      project_id: sampleId,
      type: 'architecture',
      content: `graph TD
    subgraph Client ["Frontend Client"]
        Hero["Sandbox Landing Hero"]
        ContextView["CLAUDE.md Viewer"]
        MermaidMap["Mermaid Diagram View"]
    end

    subgraph Backend ["Next.js Server"]
        Actions["Server Actions"]
        Webhook["GitHub Push Webhook"]
    end

    subgraph Integrations ["AI & Email Engine"]
        Gemini["Google Gemini 3.6 Flash"]
        Resend["Resend Email API"]
    end

    Hero --> Actions
    Actions --> Gemini
    Actions --> MermaidMap
    Webhook --> Gemini
    Webhook --> Resend`,
      updated_at: new Date().toISOString(),
    },
  ]);

  memoryReleases.set(sampleId, [
    {
      id: 'rel-1',
      project_id: sampleId,
      version_tag: 'v1.2.0',
      commit_summary: 'Added Mermaid.js interactive viewer & dark mode glassmorphism',
      generated_notes: `## 🚀 Release v1.2.0

### 🌟 New Features
- **Mermaid.js Client Renderer**: Instant architecture map visualization with zoom and export options.
- **Zero-Login Sandbox**: Evaluate public repositories instantly without signup walls.

### 🛠️ Fixes & Refactoring
- Optimized Next.js Server Action response latency for GitHub tree fetching.
- Added loading state skeletons during Gemini 3.6 Flash AI processing.`,
      created_at: new Date().toISOString(),
    },
  ]);

  memorySubscribers.set(sampleId, [
    {
      id: 'sub-1',
      project_id: sampleId,
      email: 'developer@example.com',
      created_at: new Date().toISOString(),
    },
  ]);
}

export const MockStore = {
  getProjects(userId: string) {
    if (!userId) return [];
    const list = Array.from(memoryProjects.values());
    return list.filter(p => p.user_id === userId);
  },

  getProjectById(id: string, userId: string) {
    if (!userId) return undefined;
    const direct = memoryProjects.get(id);
    if (direct && direct.user_id === userId) return direct;
    return Array.from(memoryProjects.values()).find(
      p => (p.id === id || p.slug === id) && p.user_id === userId
    );
  },

  getProjectBySlug(slug: string, userId?: string) {
    if (!userId) return undefined;
    return Array.from(memoryProjects.values()).find(p => p.slug === slug && p.user_id === userId);
  },

  saveProject(project: Partial<Project>, contextDoc?: string, archDoc?: string) {
    const id = project.id || 'proj_' + crypto.randomUUID().slice(0, 9);
    const existing = memoryProjects.get(id);
    const slug = project.slug || existing?.slug || (project.repo_url ? project.repo_url.split('/').pop()?.toLowerCase() || 'repo-app' : 'my-repo');
    const repoName = project.repo_name || existing?.repo_name || (project.repo_url ? project.repo_url.split('/').pop()?.replace(/\.git$/, '') : 'repo');
    
    const newProject: Project = {
      id,
      user_id: project.user_id || existing?.user_id || 'user_demo',
      repo_name: repoName,
      repo_url: project.repo_url || existing?.repo_url || 'https://github.com/example/repo',
      slug,
      status: project.status || existing?.status || 'completed',
      analysis_results: project.analysis_results || existing?.analysis_results,
      webhook_secret: project.webhook_secret || existing?.webhook_secret || 'whsec_' + crypto.randomUUID().slice(0, 12),
      branding_color: project.branding_color || existing?.branding_color || '#6366f1',
      audience_tone: project.audience_tone || existing?.audience_tone || 'technical',
      created_at: project.created_at || existing?.created_at || new Date().toISOString(),
    };

    memoryProjects.set(id, newProject);

    if (contextDoc || archDoc) {
      const assets: DocAsset[] = [];
      if (contextDoc) {
        assets.push({
          id: 'asset_ctx_' + id,
          project_id: id,
          type: 'context',
          content: contextDoc,
          updated_at: new Date().toISOString(),
        });
      }
      if (archDoc) {
        assets.push({
          id: 'asset_arch_' + id,
          project_id: id,
          type: 'architecture',
          content: archDoc,
          updated_at: new Date().toISOString(),
        });
      }
      memoryDocAssets.set(id, assets);
    }

    return newProject;
  },

  updateProject(id: string, updates: Partial<Project>, userId?: string): Project | null {
    const existing = memoryProjects.get(id);
    if (!existing) return null;
    if (userId && existing.user_id !== userId) return null;
    const updated: Project = { ...existing, ...updates };
    memoryProjects.set(id, updated);
    return updated;
  },

  deleteProject(id: string, userId?: string) {
    const existing = memoryProjects.get(id);
    if (!existing) return false;
    if (userId && existing.user_id !== userId) return false;
    memoryProjects.delete(id);
    memoryDocAssets.delete(id);
    memoryReleases.delete(id);
    memorySubscribers.delete(id);
    return true;
  },

  getDocAssets(projectId: string, userId: string) {
    if (!userId) return [];
    const proj = memoryProjects.get(projectId);
    if (!proj || proj.user_id !== userId) return [];
    return memoryDocAssets.get(projectId) || [];
  },

  getReleases(projectId: string) {
    return memoryReleases.get(projectId) || [];
  },

  addRelease(projectId: string, versionTag: string, summary: string, generatedNotes: string) {
    const releases = memoryReleases.get(projectId) || [];
    const newRelease: Release = {
      id: 'rel_' + crypto.randomUUID().slice(0, 9),
      project_id: projectId,
      version_tag: versionTag,
      commit_summary: summary,
      generated_notes: generatedNotes,
      created_at: new Date().toISOString(),
    };
    releases.unshift(newRelease);
    memoryReleases.set(projectId, releases);
    return newRelease;
  },

  getSubscribers(projectId: string) {
    return memorySubscribers.get(projectId) || [];
  },

  addSubscriber(projectId: string, email: string) {
    const list = memorySubscribers.get(projectId) || [];
    if (!list.some(s => s.email.toLowerCase() === email.toLowerCase())) {
      const sub: Subscriber = {
        id: 'sub_' + crypto.randomUUID().slice(0, 9),
        project_id: projectId,
        email,
        created_at: new Date().toISOString(),
      };
      list.push(sub);
      memorySubscribers.set(projectId, list);
      return sub;
    }
    return list.find(s => s.email.toLowerCase() === email.toLowerCase())!;
  },

  getUserSubscription(userId: string): UserSubscription | null {
    return memorySubscriptions.get(userId) || null;
  },

  upsertUserSubscription(payload: Partial<UserSubscription> & { user_id: string; tier: UserSubscription['tier'] }): UserSubscription {
    const existing = memorySubscriptions.get(payload.user_id);
    const updated: UserSubscription = {
      id: existing?.id || 'sub_' + crypto.randomUUID().slice(0, 8),
      user_id: payload.user_id,
      customer_id: payload.customer_id || existing?.customer_id,
      subscription_id: payload.subscription_id || existing?.subscription_id,
      tier: payload.tier,
      status: payload.status || existing?.status || 'active',
      current_period_end: payload.current_period_end || existing?.current_period_end,
      created_at: existing?.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    memorySubscriptions.set(payload.user_id, updated);
    return updated;
  },

  addDfyOnboarding(payload: Partial<DfyOnboarding> & { payment_id: string }): DfyOnboarding {
    const dfy: DfyOnboarding = {
      id: 'dfy_' + crypto.randomUUID().slice(0, 8),
      user_id: payload.user_id,
      payment_id: payload.payment_id,
      customer_email: payload.customer_email,
      customer_name: payload.customer_name,
      status: payload.status || 'pending_scheduling',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    memoryDfyOnboardings.set(payload.payment_id, dfy);
    return dfy;
  },

  getDfyOnboardings(): DfyOnboarding[] {
    return Array.from(memoryDfyOnboardings.values());
  },

  clearAll() {
    memoryProjects.clear();
    memoryDocAssets.clear();
    memoryReleases.clear();
    memorySubscribers.clear();
    memorySubscriptions.clear();
    memoryDfyOnboardings.clear();
    memoryL2Cache.clear();
    memoryProjectMemories.clear();
    memoryMcpTokens.clear();
  },

  listMcpTokens(userId: string): McpAccessToken[] {
    if (!userId) return [];
    return Array.from(memoryMcpTokens.values())
      .filter((t) => t.user_id === userId)
      .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
      .map(({ token_hash: _omit, ...safe }) => safe);
  },

  createMcpToken(
    userId: string,
    payload: { label: string; token_prefix: string; token_hash: string }
  ): McpAccessToken {
    const record: McpAccessToken & { token_hash: string } = {
      id: 'tok_' + crypto.randomUUID().slice(0, 10),
      user_id: userId,
      label: payload.label,
      token_prefix: payload.token_prefix,
      token_hash: payload.token_hash,
      created_at: new Date().toISOString(),
    };
    memoryMcpTokens.set(record.id, record);
    const { token_hash: _omit, ...safe } = record;
    return safe;
  },

  revokeMcpToken(userId: string, tokenId: string): boolean {
    const existing = memoryMcpTokens.get(tokenId);
    if (!existing || existing.user_id !== userId) return false;
    return memoryMcpTokens.delete(tokenId);
  },

  resolveMcpToken(tokenHash: string): { user_id: string; token_id: string } | null {
    if (!tokenHash) return null;
    for (const entry of memoryMcpTokens.values()) {
      if (entry.token_hash === tokenHash && entry.user_id) {
        entry.last_used_at = new Date().toISOString();
        return { user_id: entry.user_id, token_id: entry.id };
      }
    }
    return null;
  },

  getMemories(userId: string, repoKey?: string): ProjectMemory[] {
    if (!userId) return [];
    const normalizedRepo = repoKey?.trim().toLowerCase();
    return Array.from(memoryProjectMemories.values())
      .filter((m) => m.user_id === userId && (!normalizedRepo || m.repo_key === normalizedRepo))
      .sort((a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime());
  },

  addMemory(
    userId: string,
    payload: Omit<ProjectMemory, 'id' | 'user_id' | 'created_at' | 'updated_at'>
  ): ProjectMemory {
    const now = new Date().toISOString();
    const record: ProjectMemory = {
      id: 'mem_' + crypto.randomUUID().slice(0, 10),
      user_id: userId,
      repo_key: payload.repo_key.trim().toLowerCase(),
      topic: payload.topic,
      category: payload.category,
      content: payload.content,
      commit_sha: payload.commit_sha,
      source_agent: payload.source_agent || 'manual',
      created_at: now,
      updated_at: now,
    };
    memoryProjectMemories.set(record.id, record);
    return record;
  },

  deleteMemory(userId: string, memoryId: string): boolean {
    const existing = memoryProjectMemories.get(memoryId);
    if (!existing || existing.user_id !== userId) return false;
    return memoryProjectMemories.delete(memoryId);
  },

  // L2 Persistent Cache (12-Hour TTL)
  getL2Cache(repoKey: string, ttlMs: number = 12 * 60 * 60 * 1000): any | null {
    const entry = memoryL2Cache.get(repoKey.toLowerCase());
    if (entry && Date.now() - entry.timestamp < ttlMs) {
      return entry.data;
    }
    return null;
  },

  setL2Cache(repoKey: string, data: any): void {
    memoryL2Cache.set(repoKey.toLowerCase(), {
      data,
      timestamp: Date.now(),
    });
  },
};

