import { useCallback } from 'react';
import {
  GitHubConfig,
  PWAConfig,
  PatchHistoryEntry,
  Project,
  ProjectFile,
  ProjectTemplateId,
  WorkspaceSection,
} from '../types';
import {
  appendBoundedHistory,
  findMatchingProjectBySignature,
  slugify,
  sortProjectFiles,
} from '../utils/appHelpers';
import { buildSingleFileHtml } from '../utils/bundler';
import { applyPwaToFiles } from '../utils/pwaGenerator';
import { scheduleSaveProjects, triggerFileDownload } from '../utils/storage';
import { createProjectFromTemplate } from '../utils/templates';

interface UseAppProjectActionsArgs {
  projects: Project[];
  setProjects: (fn: Project[] | ((prev: Project[]) => Project[])) => void;
  activeProject: Project;
  activeProjectId: string;
  setActiveProjectId: (id: string) => void;
  setSelectedFilePath: (path: string) => void;
  setConsoleLogs: (logs: []) => void;
  setAttachedError: (err: string) => void;
  setPendingPatch: (val: null) => void;
  setPrefillBridge: (req: { id: number; text: string; filePaths?: string[] } | null) => void;
  setProjectModal: (val: 'switch' | 'create' | null) => void;
  setPreviewRefreshKey: (fn: (k: number) => number) => void;
  setActiveSection: (section: WorkspaceSection) => void;
  setMobilePane: (pane: 'chat' | 'preview' | 'code') => void;
  updateActiveProject: (updater: (project: Project) => Project) => void;
  showToast: (msg: string) => void;
}

export function useAppProjectActions({
  projects,
  setProjects,
  activeProject,
  activeProjectId,
  setActiveProjectId,
  setSelectedFilePath,
  setConsoleLogs,
  setAttachedError,
  setPendingPatch,
  setPrefillBridge,
  setProjectModal,
  setPreviewRefreshKey,
  setActiveSection,
  setMobilePane,
  updateActiveProject,
  showToast,
}: UseAppProjectActionsArgs) {
  const handleRestoreHistory = (historyId: string, toPrevious: boolean) => {
    const entry = activeProject.history.find((h) => h.id === historyId);
    if (!entry) return;
    const restored = (toPrevious ? entry.previousSnapshot : entry.snapshot).map((f) => ({ ...f }));
    updateActiveProject((proj) => ({
      ...proj,
      files: restored,
      messages: [
        ...proj.messages,
        {
          id: 'msg_restore_' + Date.now(),
          role: 'system',
          text: toPrevious
            ? `Annullata modifica "${entry.label}".`
            : `Ripristinato stato "${entry.label}".`,
          timestamp: Date.now(),
        },
      ],
    }));
    setConsoleLogs([]);
    setPreviewRefreshKey((k) => k + 1);
    showToast(toPrevious ? 'Modifica annullata.' : 'Versione ripristinata.');
  };

  const handleUpdatePwaConfig = (pwa: PWAConfig) => {
    updateActiveProject((proj) => ({ ...proj, pwa }));
  };

  const handleApplyPwaFiles = async (pwa: PWAConfig) => {
    const { nextFiles } = await applyPwaToFiles(activeProject.files, pwa);
    const historyEntry: PatchHistoryEntry = {
      id: 'hist_pwa_' + Date.now(),
      timestamp: Date.now(),
      label: 'Configurazione PWA e icone',
      summary: 'Aggiunti manifest.json, sw.js e icone PNG',
      filesChanged: [
        'index.html',
        'manifest.json',
        'sw.js',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png',
        'apple-touch-icon.png',
      ],
      snapshot: nextFiles,
      previousSnapshot: activeProject.files,
    };
    updateActiveProject((proj) => ({
      ...proj,
      pwa,
      files: nextFiles,
      history: appendBoundedHistory(proj.history, historyEntry, nextFiles),
      messages: [
        ...proj.messages,
        {
          id: 'msg_pwa_' + Date.now(),
          role: 'system',
          text: 'File PWA generati e collegati in index.html.',
          timestamp: Date.now(),
          appliedFiles: ['manifest.json', 'sw.js', 'icone PNG'],
          historyId: historyEntry.id,
        },
      ],
    }));
    showToast('File PWA applicati al progetto.');
  };

  const handleUpdateGitHubConfig = useCallback(
    (github: GitHubConfig) => {
      updateActiveProject((proj) => ({ ...proj, github }));
    },
    [updateActiveProject]
  );

  const handleApplyGeneratedFiles = useCallback(
    (filesToUpsert: Array<{ path: string; content: string }>, label: string) => {
      if (filesToUpsert.length === 0) return;
      const now = Date.now();
      const fileMap = new Map(activeProject.files.map((f) => [f.path, f]));
      const changedPaths: string[] = [];
      for (const item of filesToUpsert) {
        fileMap.set(item.path, { path: item.path, content: item.content, updatedAt: now });
        changedPaths.push(item.path);
      }
      const nextFiles = sortProjectFiles(Array.from(fileMap.values()));
      const historyEntry: PatchHistoryEntry = {
        id: 'hist_cf2_' + now,
        timestamp: now,
        label: label.slice(0, 70),
        summary: `${changedPaths.length} file aggiornati`,
        filesChanged: changedPaths,
        snapshot: nextFiles,
        previousSnapshot: activeProject.files,
      };
      updateActiveProject((proj) => ({
        ...proj,
        files: nextFiles,
        history: appendBoundedHistory(proj.history, historyEntry, nextFiles),
        messages: [
          ...proj.messages,
          {
            id: 'msg_cf2_' + now,
            role: 'system',
            text: `${label} (${changedPaths.join(', ')}).`,
            timestamp: now,
            appliedFiles: changedPaths,
            historyId: historyEntry.id,
          },
        ],
      }));
      showToast(label);
    },
    [activeProject.files, showToast, updateActiveProject]
  );

  const handleCreateProject = (
    templateId: ProjectTemplateId,
    name: string,
    description: string
  ) => {
    const next = createProjectFromTemplate(templateId, name, description);
    setProjects((prev) => [next, ...prev]);
    setActiveProjectId(next.id);
    setSelectedFilePath('index.html');
    setConsoleLogs([]);
    setActiveSection('editor');
    showToast(`Progetto "${next.name}" creato.`);
  };

  const handleDuplicateProject = (id: string) => {
    const source = projects.find((p) => p.id === id);
    if (!source) return;
    const now = Date.now();
    const copy: Project = {
      ...source,
      files: source.files.slice(),
      messages: source.messages.slice(),
      history: [],
      pwa: { ...source.pwa },
      github: { ...source.github, lastCommitSha: undefined, lastPushedAt: undefined },
      id: 'proj_' + now + '_' + Math.random().toString(36).slice(2, 6),
      name: `${source.name} (copia)`,
      createdAt: now,
      updatedAt: now,
    };
    setProjects((prev) => [copy, ...prev]);
    setActiveProjectId(copy.id);
    showToast('Progetto duplicato.');
  };

  const handleDeleteProject = (id: string) => {
    const remaining = projects.filter((p) => p.id !== id);
    if (remaining.length === 0) {
      const fresh = createProjectFromTemplate('blank', 'Nuova App');
      setProjects([fresh]);
      setActiveProjectId(fresh.id);
      setSelectedFilePath('index.html');
      setConsoleLogs([]);
      setAttachedError('');
      setPendingPatch(null);
      setActiveSection('editor');
      setMobilePane('chat');
      showToast('Progetto eliminato. Spazio pulito pronto.');
      return;
    }
    setProjects(remaining);
    if (activeProjectId === id) {
      setActiveProjectId(remaining[0].id);
      setSelectedFilePath(remaining[0].files[0]?.path || 'index.html');
      setConsoleLogs([]);
      setAttachedError('');
      setPendingPatch(null);
    }
    showToast('Progetto eliminato.');
  };

  const handleDeleteAllProjects = (toastMsg = 'Tutti i progetti eliminati.') => {
    const fresh = createProjectFromTemplate('blank', 'Nuova App');
    setProjects([fresh]);
    setActiveProjectId(fresh.id);
    scheduleSaveProjects([fresh], fresh.id, undefined, true);
    setSelectedFilePath('index.html');
    setConsoleLogs([]);
    setAttachedError('');
    setPendingPatch(null);
    setPrefillBridge(null);
    setProjectModal(null);
    setPreviewRefreshKey((k) => k + 1);
    setActiveSection('editor');
    setMobilePane('chat');
    showToast(toastMsg);
  };

  const handleImportProjects = (imported: Project[]) => {
    setProjects((prev) => {
      const existingIds = new Set(prev.map((p) => p.id));
      const merged = [...prev];
      imported.forEach((p) => {
        if (!p || !Array.isArray(p.files)) return;
        const nextId = existingIds.has(p.id)
          ? 'proj_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)
          : p.id;
        merged.unshift({ ...p, id: nextId });
      });
      return merged;
    });
  };

  const handleImportProjectFromStudio = useCallback(
    (name: string, files: ProjectFile[], reuseExisting = false) => {
      const sortedFiles = sortProjectFiles(files);
      const existing = reuseExisting ? findMatchingProjectBySignature(projects, name, files) : undefined;
      if (existing) {
        const historyEntry: PatchHistoryEntry = {
          id: 'hist_studio_' + Date.now(),
          timestamp: Date.now(),
          label: 'Modifica applicata da Studio Codice',
          summary: `${sortedFiles.length} file aggiornati`,
          filesChanged: sortedFiles.slice(0, 12).map((f) => f.path),
          snapshot: sortedFiles,
          previousSnapshot: existing.files,
        };
        setProjects((prev) =>
          prev.map((p) =>
            p.id === existing.id
              ? {
                  ...p,
                  files: sortedFiles,
                  updatedAt: Date.now(),
                  history: appendBoundedHistory(p.history, historyEntry, sortedFiles),
                }
              : p
          )
        );
        setActiveProjectId(existing.id);
        setSelectedFilePath(
          sortedFiles.some((f) => f.path === 'index.html')
            ? 'index.html'
            : sortedFiles[0]?.path || 'index.html'
        );
        setConsoleLogs([]);
        setPreviewRefreshKey((k) => k + 1);
        setActiveSection('editor');
        setMobilePane('preview');
        showToast(`Modifica applicata: anteprima di "${existing.name}" aggiornata.`);
        return;
      }

      const next = createProjectFromTemplate('blank', name || 'Progetto importato');
      const hydrated: Project = {
        ...next,
        files: sortedFiles,
        messages: [
          {
            id: 'msg_studio_' + Date.now(),
            role: 'system',
            text: `Importati ${sortedFiles.length} file da Studio Codice. Ora puoi chiedere modifiche qui.`,
            timestamp: Date.now(),
            appliedFiles: sortedFiles.slice(0, 8).map((f) => f.path),
          },
        ],
      };
      setProjects((prev) => [hydrated, ...prev]);
      setActiveProjectId(hydrated.id);
      setSelectedFilePath(
        sortedFiles.some((f) => f.path === 'index.html')
          ? 'index.html'
          : sortedFiles[0]?.path || 'index.html'
      );
      setConsoleLogs([]);
      setPreviewRefreshKey((k) => k + 1);
      setActiveSection('editor');
      setMobilePane('preview');
      showToast(`"${hydrated.name}" aperto nell’anteprima (${sortedFiles.length} file).`);
    },
    [
      projects,
      setActiveProjectId,
      setActiveSection,
      setConsoleLogs,
      setMobilePane,
      setPreviewRefreshKey,
      setProjects,
      setSelectedFilePath,
      showToast,
    ]
  );

  const handleGoToGitHubFromStudio = (
    name: string,
    files: ProjectFile[],
    isActiveSource: boolean
  ) => {
    if (isActiveSource) {
      setActiveSection('github');
      showToast('Pronto per aggiornare la stessa repository su GitHub.');
      return;
    }
    const existing = findMatchingProjectBySignature(projects, name, files);
    const sortedFiles = sortProjectFiles(files);
    if (existing) {
      setProjects((prev) =>
        prev.map((p) => (p.id === existing.id ? { ...p, files: sortedFiles, updatedAt: Date.now() } : p))
      );
      setActiveProjectId(existing.id);
      setActiveSection('github');
      showToast(
        existing.github.repo
          ? `"${existing.name}" aggiornato: pronto per push su ${existing.github.owner ? `${existing.github.owner}/` : ''}${existing.github.repo}.`
          : `"${existing.name}" aggiornato e pronto per il push sullo stesso link GitHub.`
      );
      return;
    }
    const next = createProjectFromTemplate('blank', name || 'Progetto potenziato');
    const hydrated: Project = { ...next, files: sortedFiles };
    setProjects((prev) => [hydrated, ...prev]);
    setActiveProjectId(hydrated.id);
    setActiveSection('github');
    showToast(`"${hydrated.name}" pronto da pubblicare su GitHub.`);
  };

  const handleUpdateActiveProjectFilesFromStudio = useCallback(
    (nextFiles: ProjectFile[], label: string, changedPaths: string[], openPreview = false) => {
      const sortedFiles = sortProjectFiles(nextFiles);
      const historyEntry: PatchHistoryEntry = {
        id: 'hist_studio_' + Date.now(),
        timestamp: Date.now(),
        label: label.slice(0, 70),
        summary: `${changedPaths.length} file aggiornati da Studio Codice`,
        filesChanged: changedPaths,
        snapshot: sortedFiles,
        previousSnapshot: activeProject.files,
      };
      updateActiveProject((proj) => ({
        ...proj,
        files: sortedFiles,
        history: appendBoundedHistory(proj.history, historyEntry, sortedFiles),
        messages: [
          ...proj.messages,
          {
            id: 'msg_studio_fix_' + Date.now(),
            role: 'system',
            text: `Studio Codice: ${label}`,
            timestamp: Date.now(),
            appliedFiles: changedPaths.slice(0, 10),
            historyId: historyEntry.id,
          },
        ],
      }));
      setConsoleLogs([]);
      setPreviewRefreshKey((k) => k + 1);
      if (openPreview) {
        const firstExisting = changedPaths.find((p) => sortedFiles.some((f) => f.path === p));
        if (firstExisting) setSelectedFilePath(firstExisting);
        setActiveSection('editor');
        setMobilePane('preview');
      }
      showToast(openPreview ? `${label} — anteprima aggiornata!` : label);
    },
    [
      activeProject.files,
      setActiveSection,
      setConsoleLogs,
      setMobilePane,
      setPreviewRefreshKey,
      setSelectedFilePath,
      showToast,
      updateActiveProject,
    ]
  );

  const handleAskAiWithPrompt = useCallback(
    (
      prompt: string,
      filePaths?: string[],
      sourceFiles?: { name: string; files: ProjectFile[] }
    ) => {
      if (sourceFiles && sourceFiles.files.length > 0) {
        handleImportProjectFromStudio(sourceFiles.name, sourceFiles.files);
      } else {
        setActiveSection('editor');
      }
      setMobilePane('chat');
      setPrefillBridge({ id: Date.now(), text: prompt, filePaths });
    },
    [handleImportProjectFromStudio, setActiveSection, setMobilePane, setPrefillBridge]
  );

  const handleQuickExportHtml = () => {
    const html = buildSingleFileHtml(activeProject.files, {
      forPreview: false,
      titleFallback: activeProject.name,
    });
    triggerFileDownload(html, `${slugify(activeProject.name)}.html`, 'text/html;charset=utf-8');
    showToast(`Scaricato ${slugify(activeProject.name)}.html`);
  };

  return {
    handleRestoreHistory,
    handleUpdatePwaConfig,
    handleApplyPwaFiles,
    handleUpdateGitHubConfig,
    handleApplyGeneratedFiles,
    handleCreateProject,
    handleDuplicateProject,
    handleDeleteProject,
    handleDeleteAllProjects,
    handleImportProjects,
    handleImportProjectFromStudio,
    handleGoToGitHubFromStudio,
    handleUpdateActiveProjectFilesFromStudio,
    handleAskAiWithPrompt,
    handleQuickExportHtml,
  };
}
