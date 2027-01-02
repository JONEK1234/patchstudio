import {
  CheckCircle2,
  FileCode2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  Upload,
  Wrench,
} from 'lucide-react';
import { memo, useState } from 'react';
import { slugifyStudioName, useCodeStudioIO } from '../hooks/useCodeStudioIO';
import { useCodeStudioReport } from '../hooks/useCodeStudioReport';
import { Project, ProjectFile } from '../types';
import {
  AnalyzedFile,
  FileCategory,
  ImprovementActionKind,
  PackPreset,
  applyImprovementToFiles,
  buildAiStudioPack,
  buildGeminiDigestPack,
  buildMarkdownDossier,
  getPresetIncludedPaths,
} from '../utils/codeStudio';
import { buildTxtAttachmentCompanionMessage, buildTxtFilename } from '../utils/protocolEngine';
import { triggerFileDownload } from '../utils/storage';
import { StudioFilesTab } from './StudioFilesTab';
import { StudioGeminiPanel } from './StudioGeminiPanel';
import {
  StudioDropzone,
  StudioExternalBanner,
  StudioKpiStrip,
  StudioUploadProgressModal,
} from './StudioHeaderBanner';
import { StudioImagesTab } from './StudioImagesTab';
import { SessionActionLog, StudioImproveTab } from './StudioImproveTab';
import { StudioOverviewTab } from './StudioOverviewTab';
import { StudioPackTab } from './StudioPackTab';
import { StudioQuickEditModal } from './StudioQuickEditModal';

interface CodeStudioViewProps {
  project: Project;
  onImportAsProject: (name: string, files: ProjectFile[], reuseExisting?: boolean) => void;
  onUpdateActiveProjectFiles?: (
    nextFiles: ProjectFile[],
    label: string,
    changedPaths: string[],
    openPreview?: boolean
  ) => void;
  onShowToast: (message: string) => void;
  onAskAiWithPrompt?: (
    prompt: string,
    filePaths?: string[],
    sourceFiles?: { name: string; files: ProjectFile[] }
  ) => void;
  onGoToGitHub?: (name: string, files: ProjectFile[], isActiveSource: boolean) => void;
}

type SourceMode = 'external' | 'active';
type StudioTab = 'overview' | 'improve' | 'files' | 'images' | 'pack';
type PackTarget = 'aistudio' | 'gemini';

export const CodeStudioView = memo(function CodeStudioView({
  project,
  onImportAsProject,
  onUpdateActiveProjectFiles,
  onShowToast,
  onAskAiWithPrompt,
  onGoToGitHub,
}: CodeStudioViewProps) {
  const [sourceMode, setSourceMode] = useState<SourceMode>(() =>
    project.files.length > 0 ? 'active' : 'external'
  );
  const [externalName, setExternalName] = useState('Progetto importato');
  const [externalFiles, setExternalFiles] = useState<ProjectFile[]>([]);
  const [isSelfSourceLoaded, setIsSelfSourceLoaded] = useState(false);
  const [skippedNames, setSkippedNames] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<StudioTab>('overview');
  const [packTarget, setPackTarget] = useState<PackTarget>('aistudio');
  const [userGoal, setUserGoal] = useState('');
  const [selectedFile, setSelectedFile] = useState<AnalyzedFile | null>(null);
  const [packPreset, setPackPreset] = useState<PackPreset>('full');
  const [includedPaths, setIncludedPaths] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [fileSearch, setFileSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<FileCategory | 'all'>('all');
  const [imageFilter, setImageFilter] = useState<'all' | 'unused' | 'duplicate'>('all');
  const [confirmDeleteFilePath, setConfirmDeleteFilePath] = useState<string | null>(null);
  const [confirmDeleteImgPath, setConfirmDeleteImgPath] = useState<string | null>(null);
  const [quickEditTarget, setQuickEditTarget] = useState<{
    path: string;
    initialContent: string;
    suggestedContent?: string;
    subtitle?: string;
  } | null>(null);
  const [externalUndoStack, setExternalUndoStack] = useState<ProjectFile[][]>([]);
  const [activeUndoStack, setActiveUndoStack] = useState<ProjectFile[][]>([]);
  const [externalSessionLog, setExternalSessionLog] = useState<SessionActionLog[]>([]);
  const [activeSessionLog, setActiveSessionLog] = useState<SessionActionLog[]>([]);

  const activeFiles = sourceMode === 'external' ? externalFiles : project.files;
  const activeName = sourceMode === 'external' ? externalName : project.name;
  const currentUndoStack = sourceMode === 'external' ? externalUndoStack : activeUndoStack;
  const currentSessionLog = sourceMode === 'external' ? externalSessionLog : activeSessionLog;

  const io = useCodeStudioIO({
    project,
    sourceMode,
    setSourceMode,
    setActiveTab,
    activeFiles,
    activeName,
    externalName,
    setExternalName,
    externalFiles,
    setExternalFiles,
    isSelfSourceLoaded,
    setIsSelfSourceLoaded,
    setSkippedNames,
    setExternalUndoStack,
    setActiveUndoStack,
    setExternalSessionLog,
    setActiveSessionLog,
    currentUndoStack,
    onImportAsProject,
    onUpdateActiveProjectFiles,
    onShowToast,
  });

  const {
    report,
    improvementSteps,
    healthScore,
    groupedFiles,
    filteredImages,
    aiStudioPackTokens,
    geminiPackTokens,
    aiStudioPack,
    geminiPack,
    currentPackText,
    currentPackTokens,
    currentPackPreviewText,
    currentPackChunks,
  } = useCodeStudioReport({
    activeName,
    activeFiles,
    activeTab,
    packTarget,
    userGoal,
    fileSearch,
    categoryFilter,
    imageFilter,
    setPackPreset,
    includedPaths,
    setIncludedPaths,
    setSelectedFile,
  });

  const handleApplyImprovementStep = (kind: ImprovementActionKind, selectedPaths?: string[]) => {
    const result = applyImprovementToFiles(activeFiles, kind, selectedPaths);
    if (result.changedPaths.length === 0) {
      onShowToast(result.summary);
      return;
    }
    io.commitStudioFilesChange(result.nextFiles, result.summary, result.changedPaths);
  };

  const handleDeleteSinglePath = (path: string) => {
    const nextFiles = activeFiles.filter((f) => f.path !== path);
    if (nextFiles.length === activeFiles.length) return;
    setConfirmDeleteFilePath(null);
    setConfirmDeleteImgPath(null);
    io.commitStudioFilesChange(nextFiles, `Eliminato ${path}`, [path]);
  };

  const handleOpenQuickEdit = (filePath: string, suggestedContent?: string, subtitle?: string) => {
    const existing = activeFiles.find((f) => f.path === filePath && !f.isBinary);
    setQuickEditTarget({ path: filePath, initialContent: existing?.content ?? '', suggestedContent, subtitle });
  };

  const handleSaveQuickEdit = (filePath: string, content: string, label: string) => {
    const now = Date.now();
    const exists = activeFiles.some((f) => f.path === filePath);
    const nextFiles = exists
      ? activeFiles.map((f) =>
          f.path === filePath ? { ...f, content, isBinary: false, sizeBytes: content.length, updatedAt: now } : f
        )
      : [...activeFiles, { path: filePath, content, sizeBytes: content.length, updatedAt: now }];
    io.commitStudioFilesChange(nextFiles, label, [filePath]);
  };

  const triggerAiFromStudio = (prompt: string, filePaths?: string[]) => {
    if (!onAskAiWithPrompt) return;
    if (sourceMode === 'external') {
      const keepPaths = new Set(
        report.files.filter((af) => !af.isNoise && !af.excludedByDefault).map((af) => af.path)
      );
      const cleaned = externalFiles.filter((f) => keepPaths.has(f.path));
      onAskAiWithPrompt(prompt, filePaths, { name: externalName, files: cleaned.length > 0 ? cleaned : externalFiles });
    } else {
      onAskAiWithPrompt(prompt, filePaths);
    }
  };

  const handleCopy = async (text: string, id: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onShowToast(`${label} copiato negli appunti!`);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2200);
    } catch {
      onShowToast('Copia non riuscita: usa il pannello "Pack pronto" per copiare manualmente.');
    }
  };

  const handleDownloadPackTxt = async (text: string, prefix: string) => {
    const filename = buildTxtFilename(report.projectName, prefix);
    triggerFileDownload(text, filename, 'text/plain;charset=utf-8');
    const companion = buildTxtAttachmentCompanionMessage(packTarget === 'aistudio' ? 'AI Studio' : 'Gemini', filename, userGoal);
    try {
      await navigator.clipboard.writeText(companion);
      onShowToast(`Scaricato ${filename} + messaggio breve copiato!`);
    } catch {
      onShowToast(`Scaricato ${filename}! Allegalo nella chat AI.`);
    }
  };

  const applyPackPreset = (preset: PackPreset) => {
    setPackPreset(preset);
    setIncludedPaths(getPresetIncludedPaths(report, preset));
  };

  const toggleIncludeFile = (path: string) => {
    setIncludedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const hasData = activeFiles.length > 0;
  const highOrMediumAuditCount = report.audit.filter((a) => a.severity !== 'info').length;

  return (
    <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[#F6F7F9] dark:bg-[#0C0E12]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 sm:pt-7 ps-safe-bottom space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
              Studio Codice
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              Carica uno ZIP o i file di qualsiasi app (codice, regole DB, config e immagini inclusi DDS). Esclude il rumore e prepara il pacchetto pulito da incollare in Google AI Studio o Gemini.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center p-0.5 rounded-lg bg-slate-200/80 dark:bg-[#171B24] border border-slate-200 dark:border-[#242A37]">
              <button
                type="button"
                onClick={() => setSourceMode('external')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${sourceMode === 'external' ? 'bg-white dark:bg-[#252D3B] text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'}`}
              >
                File / ZIP esterni{externalFiles.length > 0 ? ` (${externalFiles.length})` : ''}
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('active')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${sourceMode === 'active' ? 'bg-white dark:bg-[#252D3B] text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'}`}
              >
                Progetto attivo ({project.files.length})
              </button>
            </div>
            <button
              type="button"
              onClick={io.handleSelfSourceTap}
              aria-busy={io.isLoadingSelfSource}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-[#171B24] hover:bg-blue-50 dark:hover:bg-blue-950/30 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-[#2A3344] transition-colors"
              title="1 clic: carica in Studio Codice · 2 clic rapidi: aprila come progetto in Editor/Anteprima"
            >
              {io.isLoadingSelfSource ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-blue-500" />}
              <span>{io.isLoadingSelfSource ? 'Carico app...' : 'Carica questa app'}</span>
            </button>
            <button
              type="button"
              onClick={io.handleUploadButtonTap}
              disabled={io.isLoadingUpload}
              title="1 clic: scegli ZIP o file · 2 clic rapidi: carica subito il progetto in modifica (o PatchStudio) pronto per GitHub"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{io.isLoadingUpload ? 'Analizzo...' : 'Carica ZIP o file'}</span>
            </button>
            <input ref={io.fileInputRef} type="file" multiple className="hidden" onChange={io.handleFileInput} />
          </div>
        </div>

        {!hasData ? (
          <StudioDropzone
            sourceMode={sourceMode}
            isDragging={io.isDragging}
            setIsDragging={io.setIsDragging}
            isLoadingSelfSource={io.isLoadingSelfSource}
            onDrop={io.handleDrop}
            onSelfSourceTap={io.handleSelfSourceTap}
            onUploadButtonTap={io.handleUploadButtonTap}
          />
        ) : (
          <>
            {sourceMode === 'external' && (
              <StudioExternalBanner
                externalName={externalName}
                externalFiles={externalFiles}
                skippedCount={skippedNames.length}
                isDragging={io.isDragging}
                setIsDragging={io.setIsDragging}
                canUndo={currentUndoStack.length > 0}
                isExportingZip={io.isExportingZip}
                report={report}
                onDrop={io.handleDrop}
                onUndo={io.handleUndoLastStudioChange}
                onDownloadCleanZip={() => void io.handleDownloadCleanZip()}
                onGoToGitHub={onGoToGitHub}
                onImportCleanOnly={() => {
                  const keepPaths = new Set(report.files.filter((af) => !af.isNoise && !af.excludedByDefault).map((af) => af.path));
                  const cleaned = externalFiles.filter((f) => keepPaths.has(f.path));
                  onImportAsProject(externalName, cleaned.length > 0 ? cleaned : externalFiles);
                }}
                onImportAll={() => onImportAsProject(externalName, externalFiles)}
                onClearExternal={() => {
                  setExternalFiles([]);
                  setExternalUndoStack([]);
                  setExternalSessionLog([]);
                  setSkippedNames([]);
                  setExternalName('Progetto importato');
                }}
              />
            )}

            <StudioKpiStrip report={report} highOrMediumAuditCount={highOrMediumAuditCount} />

            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#171B24] border border-slate-200 dark:border-[#242B38] overflow-x-auto">
              {(
                [
                  { id: 'overview', label: 'Panoramica & Salute', icon: CheckCircle2 },
                  { id: 'improve', label: improvementSteps.length > 0 ? `Migliora qui (${improvementSteps.length})` : 'Migliora qui', icon: Wrench },
                  { id: 'files', label: `Mappa file (${report.stats.totalFiles})`, icon: FileCode2 },
                  { id: 'images', label: `Immagini & Asset (${report.stats.imageFiles})`, icon: ImageIcon },
                  { id: 'pack', label: 'Pack pronto', icon: FileText },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${activeTab === id ? 'bg-white dark:bg-[#252D3B] text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'}`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {activeTab === 'overview' && (
              <StudioOverviewTab
                report={report}
                improvementCount={improvementSteps.length}
                healthScore={healthScore}
                userGoal={userGoal}
                setUserGoal={setUserGoal}
                packPreset={packPreset}
                includedCount={includedPaths.size}
                aiStudioPackTokens={aiStudioPackTokens}
                geminiPackTokens={geminiPackTokens}
                copiedId={copiedId}
                hasAskAi={Boolean(onAskAiWithPrompt)}
                onOpenImprove={() => setActiveTab('improve')}
                onAskAiForIssue={(p, f) => triggerAiFromStudio(p, f ? [f] : undefined)}
                onApplyPackPreset={applyPackPreset}
                onCopyAiStudioPack={() => void handleCopy(aiStudioPack || buildAiStudioPack(report, activeFiles, userGoal, includedPaths), 'aistudio', 'Pack Google AI Studio')}
                onCopyGeminiPack={() => void handleCopy(geminiPack || buildGeminiDigestPack(report, activeFiles, userGoal), 'gemini', 'Digest per Gemini')}
                onDownloadGeminiTxt={() => void handleDownloadPackTxt(geminiPack || buildGeminiDigestPack(report, activeFiles, userGoal), 'gemini-riassunto')}
                onDownloadDossier={() => {
                  triggerFileDownload(buildMarkdownDossier(report), `studio-codice-${slugifyStudioName(report.projectName)}.md`, 'text/markdown;charset=utf-8');
                  onShowToast('Report Markdown scaricato.');
                }}
              />
            )}

            {activeTab === 'improve' && (
              <div className="space-y-4">
                <StudioGeminiPanel
                  projectName={activeName}
                  files={activeFiles}
                  report={report}
                  isSelfSource={sourceMode === 'external' && isSelfSourceLoaded}
                  onApplyUpgradedFiles={io.commitStudioFilesChange}
                  onPushToGitHub={onGoToGitHub ? () => onGoToGitHub(activeName, activeFiles, sourceMode === 'active') : undefined}
                  onShowToast={onShowToast}
                />
                <StudioImproveTab
                  sourceMode={sourceMode}
                  projectName={activeName}
                  report={report}
                  steps={improvementSteps}
                  healthScore={healthScore}
                  canUndo={currentUndoStack.length > 0}
                  sessionLog={currentSessionLog}
                  isExportingZip={io.isExportingZip}
                  onUndo={io.handleUndoLastStudioChange}
                  onApplyStep={handleApplyImprovementStep}
                  onDownloadCleanZip={() => void io.handleDownloadCleanZip()}
                  onSaveExternalToProject={sourceMode === 'external' ? () => onImportAsProject(externalName, externalFiles) : undefined}
                  onOpenQuickEdit={handleOpenQuickEdit}
                  onCopyMicroPrompt={(text, id, label) => void handleCopy(text, id, label)}
                  onAskAiWithPrompt={onAskAiWithPrompt ? (p, fps) => triggerAiFromStudio(p, fps) : undefined}
                  copiedId={copiedId}
                />
              </div>
            )}

            {activeTab === 'files' && (
              <StudioFilesTab
                fileSearch={fileSearch}
                setFileSearch={setFileSearch}
                categoryFilter={categoryFilter}
                setCategoryFilter={setCategoryFilter}
                groupedFiles={groupedFiles}
                includedPaths={includedPaths}
                selectedFile={selectedFile}
                setSelectedFile={setSelectedFile}
                confirmDeleteFilePath={confirmDeleteFilePath}
                setConfirmDeleteFilePath={setConfirmDeleteFilePath}
                hasAskAi={Boolean(onAskAiWithPrompt)}
                onToggleIncludeFile={toggleIncludeFile}
                onOpenQuickEdit={handleOpenQuickEdit}
                onAskAiForFile={(p) => triggerAiFromStudio(`Analizza e migliora ${p}: proponi modifiche pulite e sicure.`, [p])}
                onDeleteSinglePath={handleDeleteSinglePath}
              />
            )}

            {activeTab === 'images' && (
              <StudioImagesTab
                allImages={report.images}
                filteredImages={filteredImages}
                imageFilter={imageFilter}
                setImageFilter={setImageFilter}
                confirmDeleteImgPath={confirmDeleteImgPath}
                setConfirmDeleteImgPath={setConfirmDeleteImgPath}
                onDeleteSinglePath={handleDeleteSinglePath}
              />
            )}

            {activeTab === 'pack' && (
              <StudioPackTab
                packTarget={packTarget}
                setPackTarget={setPackTarget}
                packPreset={packPreset}
                onApplyPackPreset={applyPackPreset}
                currentPackTokens={currentPackTokens}
                currentPackText={currentPackText}
                currentPackPreviewText={currentPackPreviewText}
                currentPackChunks={currentPackChunks}
                copiedId={copiedId}
                onDownloadPackTxt={(text, prefix) => void handleDownloadPackTxt(text, prefix)}
                onCopy={(text, id, label) => void handleCopy(text, id, label)}
              />
            )}
          </>
        )}
      </div>

      {io.uploadProgress && <StudioUploadProgressModal uploadProgress={io.uploadProgress} />}

      {quickEditTarget && (
        <StudioQuickEditModal
          filePath={quickEditTarget.path}
          initialContent={quickEditTarget.initialContent}
          suggestedContent={quickEditTarget.suggestedContent}
          suggestedLabel="Carica bozza sicura con request.auth"
          subtitle={quickEditTarget.subtitle}
          onClose={() => setQuickEditTarget(null)}
          onSave={handleSaveQuickEdit}
          onCopyText={(text, label) => void handleCopy(text, 'modal-copy', label)}
        />
      )}
    </main>
  );
});
