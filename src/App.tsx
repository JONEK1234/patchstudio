import { Code2, Columns2, Download, Eye, Loader2 } from 'lucide-react';
import { DragEvent, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppDragOverlay, AppUploadProgressModal, MobilePaneSwitcher } from './components/AppOverlays';
import { AssistantPanel } from './components/AssistantPanel';
import { CodeEditor } from './components/CodeEditor';
import { DiffModal } from './components/DiffModal';
import { FileExplorer } from './components/FileExplorer';
import { FullscreenHtmlViewer } from './components/FullscreenHtmlViewer';
import { MobileSaveSheet } from './components/MobileSaveSheet';
import { PreviewPane } from './components/PreviewPane';
import { ProjectManagerModal } from './components/ProjectManagerModal';
import { TopBar } from './components/TopBar';
import { useAppBridgeEffects } from './hooks/useAppBridgeEffects';
import { useAppFileActions } from './hooks/useAppFileActions';
import { useAppProjectActions } from './hooks/useAppProjectActions';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  EditorSplitMode,
  PatchPreviewItem,
  PreviewConsoleEntry,
  Project,
  ProjectFile,
  PromptMode,
  WorkspaceSection,
} from './types';
import { slugify } from './utils/appHelpers';
import { IncomingDownloadPayload } from './utils/iphoneDownload';
import { UploadProgress } from './utils/smartSelect';
import { flushPendingSaves, loadProjects, loadTheme } from './utils/storage';

const loadCodeStudioView = () => import('./components/CodeStudioView');
const loadGitHubView = () => import('./components/GitHubView');
const loadExportView = () => import('./components/ExportView');

const CodeStudioView = lazy(() => loadCodeStudioView().then((m) => ({ default: m.CodeStudioView })));
const ExportView = lazy(() => loadExportView().then((m) => ({ default: m.ExportView })));
const GitHubView = lazy(() => loadGitHubView().then((m) => ({ default: m.GitHubView })));
const PwaView = lazy(() => import('./components/PwaView').then((m) => ({ default: m.PwaView })));
const SnippetsView = lazy(() => import('./components/SnippetsView').then((m) => ({ default: m.SnippetsView })));

export default function App() {
  const [initial] = useState(() => loadProjects());
  const [projects, setProjects] = useState<Project[]>(initial.projects);
  const [activeProjectId, setActiveProjectId] = useState<string>(initial.activeId);
  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const saveWarningShownRef = useRef<boolean>(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => loadTheme());

  const [activeSection, setActiveSection] = useState<WorkspaceSection>('editor');
  const [splitMode, setSplitMode] = useState<EditorSplitMode>('preview');
  const [mobilePane, setMobilePane] = useState<'chat' | 'preview' | 'code'>('chat');
  const [selectedFilePath, setSelectedFilePath] = useState<string>('index.html');
  const [previewRefreshKey, setPreviewRefreshKey] = useState<number>(0);
  const [consoleLogs, setConsoleLogs] = useState<PreviewConsoleEntry[]>([]);
  const [attachedError, setAttachedError] = useState<string>('');

  const [projectModal, setProjectModal] = useState<'switch' | 'create' | null>(null);
  const [pendingPatch, setPendingPatch] = useState<{
    items: PatchPreviewItem[];
    warnings: string[];
    label: string;
    mode: PromptMode;
    readOnly?: boolean;
    title?: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [prefillBridge, setPrefillBridge] = useState<{
    id: number;
    text: string;
    filePaths?: string[];
  } | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [fullscreenState, setFullscreenState] = useState<{
    open: boolean;
    overrideHtml: string | null;
    overrideFiles: ProjectFile[] | null;
    overrideTitle: string | null;
  }>({ open: false, overrideHtml: null, overrideFiles: null, overrideTitle: null });
  const [pendingDownload, setPendingDownload] = useState<IncomingDownloadPayload | null>(null);

  const isOnline = useOnlineStatus();
  const dragCounterRef = useRef(0);
  const lastChatTapRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const logWindowRef = useRef<{ start: number; count: number }>({ start: 0, count: 0 });
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current =
    fullscreenState.open && fullscreenState.overrideTitle
      ? `ext_${slugify(fullscreenState.overrideTitle)}`
      : activeProjectId;

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  );

  const activeFile = useMemo(
    () => activeProject.files.find((f) => f.path === selectedFilePath) ?? activeProject.files[0],
    [activeProject.files, selectedFilePath]
  );

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(msg);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToast((curr) => (curr === msg ? null : curr));
    }, 2800);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    if (!activeProject.files.some((f) => f.path === selectedFilePath)) {
      setSelectedFilePath(activeProject.files[0]?.path || 'index.html');
    }
  }, [activeProject, selectedFilePath]);

  const prefetchers = useMemo(() => [loadCodeStudioView, loadGitHubView, loadExportView], []);
  useAppBridgeEffects({
    theme,
    projects,
    activeProjectId,
    isHydrated,
    setIsHydrated,
    setProjects,
    setActiveProjectId,
    saveWarningShownRef,
    activeProjectIdRef,
    setPendingDownload,
    showToast,
    prefetchers,
  });

  const updateActiveProject = useCallback(
    (updater: (project: Project) => Project) => {
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProjectId ? updater({ ...p, updatedAt: Date.now() }) : p))
      );
    },
    [activeProjectId]
  );

  const fileActions = useAppFileActions({
    activeProject,
    selectedFilePath,
    setSelectedFilePath,
    setMobilePane,
    pendingPatch,
    setPendingPatch,
    setAttachedError,
    setConsoleLogs,
    setPreviewRefreshKey,
    setUploadProgress,
    setPrefillBridge,
    setFullscreenState,
    updateActiveProject,
    showToast,
  });

  const projectActions = useAppProjectActions({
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
  });

  const handleOpenProjectsModal = useCallback(() => setProjectModal('switch'), []);
  const handleOpenCreateModal = useCallback(() => setProjectModal('create'), []);
  const handleToggleTheme = useCallback(() => setTheme((t) => (t === 'dark' ? 'light' : 'dark')), []);
  const handleReloadApp = useCallback(() => {
    void flushPendingSaves().finally(() => window.location.reload());
  }, []);

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (activeSection === 'studio' || !e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsDraggingFiles(true);
  };
  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (activeSection === 'studio' || !e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  };
  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (activeSection === 'studio' || !e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setIsDraggingFiles(false);
  };
  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    if (activeSection === 'studio' || !e.dataTransfer?.files?.length) return;
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingFiles(false);
    void fileActions.handleUploadFiles(e.dataTransfer.files);
  };

  const handleLog = useCallback((entry: PreviewConsoleEntry) => {
    const now = Date.now();
    const win = logWindowRef.current;
    if (now - win.start > 1000) {
      win.start = now;
      win.count = 0;
    }
    if (win.count >= 25) return;
    win.count++;
    const safeEntry: PreviewConsoleEntry =
      entry.message.length > 4000 ? { ...entry, message: entry.message.slice(0, 4000) + ' …[troncato]' } : entry;
    setConsoleLogs((prev) => [...prev.slice(-49), safeEntry]);
  }, []);

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative h-screen flex flex-col overflow-hidden bg-[#F6F7F9] dark:bg-[#0C0E12] text-slate-900 dark:text-[#E6E9EF]"
    >
      <TopBar
        project={activeProject}
        activeSection={activeSection}
        theme={theme}
        onSelectSection={setActiveSection}
        onOpenProjects={handleOpenProjectsModal}
        onNewProject={handleOpenCreateModal}
        onToggleTheme={handleToggleTheme}
        onReloadApp={handleReloadApp}
      />

      {activeSection === 'editor' && (
        <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <MobilePaneSwitcher
            mobilePane={mobilePane}
            setMobilePane={setMobilePane}
            lastChatTapRef={lastChatTapRef}
            onResetAll={() => projectActions.handleDeleteAllProjects('Tutto azzerato: anteprima e progetti puliti.')}
          />
          <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
            <div className={`${mobilePane === 'chat' ? 'flex' : 'hidden'} md:flex flex-1 md:flex-none min-h-0 overflow-hidden`}>
              <AssistantPanel
                project={activeProject}
                attachedError={attachedError}
                onClearAttachedError={() => setAttachedError('')}
                onInspectPatch={fileActions.handleInspectPatch}
                onOpenLastDiff={fileActions.handleOpenLastDiff}
                onRestoreHistory={projectActions.handleRestoreHistory}
                onUploadFiles={fileActions.handleUploadFiles}
                onClearMessages={() => {
                  updateActiveProject((proj) => ({ ...proj, messages: [] }));
                  showToast('Chat pulita (i file del progetto restano salvi).');
                }}
                prefillRequest={prefillBridge}
                onConsumePrefill={() => setPrefillBridge(null)}
              />
            </div>

            <div className={`${mobilePane === 'chat' ? 'hidden md:flex' : 'flex'} flex-1 flex-col min-w-0 min-h-0 overflow-hidden`}>
              <div className="hidden md:flex h-10 px-3 items-center justify-between gap-2 bg-slate-50 dark:bg-[#11141A] border-b border-slate-200 dark:border-[#232833] shrink-0">
                <div className="flex items-center gap-1 p-0.5 rounded-md bg-slate-200/70 dark:bg-[#181C24]">
                  {(
                    [
                      { id: 'preview', label: 'Anteprima', icon: Eye },
                      { id: 'code', label: 'Codice', icon: Code2 },
                      { id: 'split', label: 'Diviso', icon: Columns2 },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSplitMode(id)}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${splitMode === id ? 'bg-white dark:bg-[#262D3A] text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'}`}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={projectActions.handleQuickExportHtml}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1D232E] whitespace-nowrap transition-colors"
                  title="Scarica subito come unico file HTML"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>HTML unico</span>
                </button>
              </div>

              <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
                <div className={`${mobilePane === 'code' ? 'flex' : 'hidden'} ${splitMode !== 'preview' ? 'md:flex' : 'md:hidden'} min-w-0 min-h-0 flex-1 ${splitMode === 'split' ? 'md:border-r border-slate-200 dark:border-[#232833]' : ''}`}>
                  <FileExplorer
                    files={activeProject.files}
                    selectedPath={activeFile?.path || ''}
                    onSelectFile={setSelectedFilePath}
                    onCreateFile={fileActions.handleCreateFile}
                    onRenameFile={fileActions.handleRenameFile}
                    onDeleteFile={fileActions.handleDeleteFile}
                    onUploadFiles={fileActions.handleUploadFiles}
                    onAskAiForFile={(path) => {
                      setMobilePane('chat');
                      setPrefillBridge({ id: Date.now(), text: `Modifica ${path}: `, filePaths: [path] });
                    }}
                  />
                  <CodeEditor
                    file={activeFile}
                    onChangeContent={fileActions.handleChangeFileContent}
                    onReplaceBinaryFile={fileActions.handleReplaceBinaryFile}
                  />
                </div>
                <div className={`${mobilePane === 'preview' ? 'flex' : 'hidden'} ${splitMode !== 'code' ? 'md:flex' : 'md:hidden'} flex-1 min-w-0 min-h-0 cv-pane`}>
                  <PreviewPane
                    projectId={activeProject.id}
                    projectName={activeProject.name}
                    files={activeProject.files}
                    refreshKey={previewRefreshKey}
                    consoleLogs={consoleLogs}
                    onRefresh={() => {
                      setConsoleLogs([]);
                      setPreviewRefreshKey((k) => k + 1);
                    }}
                    onLog={handleLog}
                    onClearLogs={() => setConsoleLogs([])}
                    onSendErrorToPrompt={(err) => {
                      setAttachedError(err);
                      setMobilePane('chat');
                      showToast('Errore allegato al prompt.');
                    }}
                    onUploadFiles={fileActions.handleUploadFiles}
                    onOpenHtmlFullscreen={(fileList) => void fileActions.handleOpenHtmlFilesFullscreen(fileList)}
                    onOpenFullscreen={(liveHtml) => setFullscreenState({ open: true, overrideHtml: liveHtml || null, overrideFiles: null, overrideTitle: null })}
                    activeFilePath={activeFile?.path}
                    onVisualTextEdit={fileActions.handleVisualTextEdit}
                    onVisualImageReplace={fileActions.handleVisualImageReplace}
                  />
                </div>
              </div>
            </div>
          </div>
        </main>
      )}

      {activeSection !== 'editor' && (
        <Suspense
          fallback={
            <div className="flex-1 min-h-0 flex items-center justify-center bg-slate-50 dark:bg-[#0C0E12] text-slate-500 dark:text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin mr-2 text-blue-500" />
              <span className="text-xs font-medium">Caricamento sezione...</span>
            </div>
          }
        >
          {activeSection === 'studio' && (
            <CodeStudioView
              project={activeProject}
              onImportAsProject={projectActions.handleImportProjectFromStudio}
              onUpdateActiveProjectFiles={projectActions.handleUpdateActiveProjectFilesFromStudio}
              onShowToast={showToast}
              onAskAiWithPrompt={projectActions.handleAskAiWithPrompt}
              onGoToGitHub={projectActions.handleGoToGitHubFromStudio}
            />
          )}
          {activeSection === 'snippets' && (
            <SnippetsView project={activeProject} onInsertFiles={projectActions.handleApplyGeneratedFiles} onShowToast={showToast} />
          )}
          {activeSection === 'pwa' && (
            <PwaView project={activeProject} onUpdatePwaConfig={projectActions.handleUpdatePwaConfig} onApplyPwaFiles={projectActions.handleApplyPwaFiles} />
          )}
          {activeSection === 'github' && (
            <GitHubView project={activeProject} onUpdateGitHubConfig={projectActions.handleUpdateGitHubConfig} onApplyProjectFiles={projectActions.handleApplyGeneratedFiles} />
          )}
          {activeSection === 'export' && (
            <ExportView
              project={activeProject}
              allProjects={projects}
              onImportProjects={projectActions.handleImportProjects}
              onOpenFullscreen={() => setFullscreenState({ open: true, overrideHtml: null, overrideFiles: null, overrideTitle: null })}
              onOpenHtmlFullscreen={(fileList) => void fileActions.handleOpenHtmlFilesFullscreen(fileList)}
            />
          )}
        </Suspense>
      )}

      {pendingPatch && (
        <DiffModal
          items={pendingPatch.items}
          warnings={pendingPatch.warnings}
          readOnly={pendingPatch.readOnly}
          title={pendingPatch.title}
          onClose={() => setPendingPatch(null)}
          onApply={fileActions.handleApplyPatch}
          onCopyRetryPrompt={(item) => void fileActions.handleCopyRetryPrompt(item)}
        />
      )}
      {isDraggingFiles && <AppDragOverlay />}
      {projectModal && (
        <ProjectManagerModal
          mode={projectModal}
          projects={projects}
          activeProjectId={activeProjectId}
          onClose={() => setProjectModal(null)}
          onSelectProject={(id) => {
            setActiveProjectId(id);
            setConsoleLogs([]);
            setAttachedError('');
          }}
          onCreateProject={projectActions.handleCreateProject}
          onDuplicateProject={projectActions.handleDuplicateProject}
          onDeleteProject={projectActions.handleDeleteProject}
          onDeleteAllProjects={projectActions.handleDeleteAllProjects}
        />
      )}
      {uploadProgress && <AppUploadProgressModal uploadProgress={uploadProgress} />}

      <FullscreenHtmlViewer
        open={fullscreenState.open}
        title={fullscreenState.overrideTitle || activeProject.name}
        projectId={fullscreenState.overrideTitle ? `ext_${slugify(fullscreenState.overrideTitle)}` : activeProject.id}
        files={fullscreenState.overrideFiles || activeProject.files}
        overrideHtml={fullscreenState.overrideHtml}
        onClose={() => setFullscreenState({ open: false, overrideHtml: null, overrideFiles: null, overrideTitle: null })}
        onPickHtmlFiles={(fileList) => void fileActions.handleOpenHtmlFilesFullscreen(fileList)}
        onToast={showToast}
      />
      <MobileSaveSheet payload={pendingDownload} onClose={() => setPendingDownload(null)} onToast={showToast} />

      {!isOnline && (
        <div role="status" className="fixed left-4 z-50 ps-bottom-float flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-[11px] font-medium shadow-lg">
          <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
          <span>Modalità offline attiva — dati locali disponibili</span>
        </div>
      )}
      {toast && (
        <div role="status" className="fixed right-4 z-50 ps-bottom-float px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
