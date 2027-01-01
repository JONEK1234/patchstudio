export type WorkspaceSection = 'editor' | 'studio' | 'snippets' | 'pwa' | 'github' | 'export';

export type SnippetCategory = 'Sicurezza' | 'UI' | 'Utility' | 'API' | 'Altro';

export interface CodeSnippet {
  id: string;
  title: string;
  description: string;
  category: SnippetCategory;
  language: string;
  filePath: string;
  code: string;
  createdAt: number;
  updatedAt: number;
}

export type EditorSplitMode = 'split' | 'preview' | 'code';

export type PreviewViewport = 'desktop' | 'tablet' | 'mobile';

export type PromptMode = 'patch' | 'create' | 'full';

export type ProjectTemplateId = 'webapp' | 'landing' | 'dashboard' | 'blank';

export interface ProjectFile {
  path: string;
  content: string;
  isBinary?: boolean;
  mimeType?: string;
  sizeBytes?: number;
  updatedAt: number;
}

export interface PWAConfig {
  enabled: boolean;
  name: string;
  shortName: string;
  description: string;
  themeColor: string;
  backgroundColor: string;
  display: 'standalone' | 'fullscreen' | 'minimal-ui';
  startUrl: string;
  scope: string;
  sourceIconDataUrl: string | null;
  maskablePaddingPercent: number;
  includeInstallButton: boolean;
}

export interface PatchHistoryEntry {
  id: string;
  timestamp: number;
  label: string;
  summary: string;
  filesChanged: string[];
  snapshot: ProjectFile[];
  previousSnapshot: ProjectFile[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp: number;
  appliedFiles?: string[];
  historyId?: string;
  mode?: PromptMode;
}

export interface GitHubConfig {
  owner: string;
  repo: string;
  branch: string;
  commitMessage: string;
  isPrivate: boolean;
  includeVercelJson: boolean;
  vercelUrl: string;
  lastCommitSha?: string;
  lastCommitUrl?: string;
  lastPushedAt?: number;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  template: ProjectTemplateId;
  files: ProjectFile[];
  pwa: PWAConfig;
  history: PatchHistoryEntry[];
  messages: ChatMessage[];
  github: GitHubConfig;
  createdAt: number;
  updatedAt: number;
}

export interface PreviewConsoleEntry {
  id: string;
  level: 'log' | 'warn' | 'error';
  message: string;
  timestamp: number;
}

export type PatchOperationType = 'replace' | 'create' | 'overwrite' | 'delete';

export interface SearchReplaceBlock {
  search: string;
  replace: string;
}

export interface ParsedPatchOperation {
  id: string;
  type: PatchOperationType;
  path: string;
  blocks?: SearchReplaceBlock[];
  content?: string;
}

export interface DiffLine {
  type: 'context' | 'add' | 'remove';
  content: string;
  oldLineNo?: number;
  newLineNo?: number;
}

export interface PatchPreviewItem {
  id: string;
  operation: ParsedPatchOperation;
  status: 'ok' | 'error';
  errorMessage?: string;
  nextContent?: string;
  diffLines: DiffLine[];
  additions: number;
  deletions: number;
  fuzzyMatched?: boolean;
}

export interface ParsedPatchResult {
  operations: ParsedPatchOperation[];
  warnings: string[];
  formatDetected: 'protocol' | 'markdown' | 'none';
}

export interface GitHubUser {
  login: string;
  avatar_url: string;
  name: string | null;
}

export interface GitHubRepoSummary {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
  html_url: string;
  owner: { login: string };
}
