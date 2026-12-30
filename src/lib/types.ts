export interface Project {
  id: string;
  user_id?: string;
  repo_name?: string;
  repo_url: string;
  slug: string;
  status?: 'analyzing' | 'completed' | 'failed';
  analysis_results?: AnalyzedCodebaseOutputs;
  webhook_secret?: string;
  branding_color: string;
  audience_tone?: 'technical' | 'marketing';
  created_at?: string;
}

export type RepositoryArchetype =
  | 'AI_AGENT'
  | 'AGENT_SKILL'
  | 'FULL_APPLICATION'
  | 'SAAS_WEB_APP'
  | 'LIBRARY_SDK'
  | 'CLI_TOOL'
  | 'CMS_PLUGIN'
  | 'FRAMEWORK_INFRA'
  | 'UNKNOWN';

export interface AnalyzedCodebaseOutputs {
  framework:
    | 'Next.js'
    | 'WordPress'
    | 'Laravel'
    | 'FastAPI'
    | 'Django'
    | 'Flask'
    | 'Python'
    | 'Go'
    | 'Rust'
    | 'Node.js'
    | 'Generic'
    | 'Unknown';
  archetype?: RepositoryArchetype;
  onboarding: {
    claudeMd: string;
    agentsMd: string;
    devCommands: string[];
    stylingStandards: string;
    componentRules: string;
  };
  cursorRules: Array<{
    filename: string;
    content: string;
    framework: string;
  }>;
  architecture: {
    mermaidGraph: string;
    flowchartNodes: Array<{ id: string; label: string; type: string }>;
  };
  clientHandoffReport: {
    title: string;
    summary: string;
    categories: {
      newFeatures: string[];
      securityMaintenance: string[];
      userExperience: string[];
    };
    markdown: string;
  };
  analysisEngine?: 'deepseek' | 'local';
  deepseekEnhanced?: boolean;
  defaultBranch?: string;
  fileTreeSummary?: string;
  commitSha?: string;
  totalFiles?: number;
  skippedFilesCount?: number;
  sanitizedSecretsCount?: number;
  sanitizedSecretTypes?: string[];
  licenseSpdx?: string;
  vulnerabilityCount?: number;
  criticalVulnerabilityCount?: number;
}

export interface DocAsset {
  id: string;
  project_id: string;
  type: 'context' | 'architecture';
  content: string;
  updated_at: string;
}

export interface Release {
  id: string;
  project_id: string;
  version_tag: string;
  commit_summary?: string;
  generated_notes: string;
  created_at: string;
}

export interface Subscriber {
  id: string;
  project_id: string;
  email: string;
  created_at: string;
}

export interface GitHubFile {
  path: string;
  mode?: string;
  type: 'tree' | 'blob';
  sha?: string;
  size?: number;
  url?: string;
}

export interface RepositoryAnalysisResult {
  repoUrl: string;
  owner: string;
  repo: string;
  defaultBranch: string;
  fileTreeSummary: string;
  readmeContent?: string;
  contextMarkdown: string;
  mermaidArchitecture: string;
  analyzedAt: string;
  commitSha?: string;
  totalFiles?: number;
  skippedFilesCount?: number;
  sanitizedSecretsCount?: number;
  sanitizedSecretTypes?: string[];
  licenseSpdx?: string;
  radarChartUrl?: string;
  krokiDiagramUrls?: {
    svgUrl: string;
    pngUrl: string;
    embedMarkdown: string;
  };
  vulnerabilityCount?: number;
  criticalVulnerabilityCount?: number;
  wordpress?: import('../analyzer/detector').WordPressDetection;
  archetype?: RepositoryArchetype;
  monetizableOutputs?: AnalyzedCodebaseOutputs;
  analysisEngine?: 'deepseek' | 'local';
  deepseekEnhanced?: boolean;
}

export interface SandboxState {
  repoUrl: string;
  analysis: RepositoryAnalysisResult | null;
  isLoading: boolean;
  error: string | null;
}

export type SubscriptionTier = 'FREE' | 'STARTER' | 'PRO' | 'AGENCY';
export type SubscriptionStatus = 'active' | 'on_hold' | 'cancelled' | 'expired';

export interface UserSubscription {
  id: string;
  user_id: string;
  customer_id?: string;
  subscription_id?: string;
  tier: SubscriptionTier;
  status: SubscriptionStatus;
  current_period_end?: string;
  created_at?: string;
  updated_at?: string;
}

export interface DfyOnboarding {
  id: string;
  user_id?: string;
  payment_id: string;
  customer_email?: string;
  customer_name?: string;
  status: 'pending_scheduling' | 'scheduled' | 'completed' | 'refunded';
  meeting_url?: string;
  notes?: string;
  created_at?: string;
  updated_at?: string;
}

export interface DeepSeekAnalysisOptions {
  repoOwner: string;
  repoName: string;
  commitSha: string;
  userId?: string;
  userIp: string;
  condensedAstContext: string;
  userTier?: SubscriptionTier;
  turnstileToken?: string;
}

export interface DeepSeekAnalysisResult {
  content: string;
  engine: 'deepseek' | 'local';
  cached: boolean;
  tokensUsed?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  costUsd?: number;
  reason?: string;
}

export type MemoryCategory = 'architecture' | 'bug_fix' | 'convention' | 'env_config';

export interface ProjectMemory {
  id: string;
  user_id?: string;
  repo_key: string;
  topic: string;
  category: MemoryCategory;
  content: string;
  commit_sha?: string;
  source_agent?: string;
  created_at?: string;
  updated_at?: string;
}

export interface McpAccessToken {
  id: string;
  user_id?: string;
  label: string;
  token_prefix: string;
  last_used_at?: string;
  created_at?: string;
}

