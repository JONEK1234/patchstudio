import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  FileCode2,
  FileEdit,
  FileText,
  FolderOpen,
  Github,
  Image as ImageIcon,
  Info,
  Layers,
  Loader2,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { ChangeEvent, DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Project, ProjectFile } from '../types';
import { buildProjectZipBlob } from '../utils/bundler';
import {
  AnalyzedFile,
  AuditIssue,
  FILE_CATEGORY_META,
  FileCategory,
  ImageAssetInfo,
  ImprovementActionKind,
  PackPreset,
  ProjectStudyReport,
  analyzeProjectFiles,
  applyImprovementToFiles,
  buildAiStudioPack,
  buildGeminiDigestPack,
  buildImprovementPlan,
  buildMarkdownDossier,
  calculateHealthScore,
  enrichImageDimensions,
  formatBytes,
  getPresetIncludedPaths,
} from '../utils/codeStudio';
import { estimateTokens } from '../utils/patchEngine';
import {
  GEMINI_SAFE_MSG_CHARS,
  buildTxtAttachmentCompanionMessage,
  buildTxtFilename,
  splitPromptIntoMessages,
} from '../utils/protocolEngine';
import { UploadProgress, importUploadedFiles } from '../utils/smartSelect';
import { triggerFileDownload } from '../utils/storage';
import { StudioGeminiPanel } from './StudioGeminiPanel';
import { SessionActionLog, StudioImproveTab } from './StudioImproveTab';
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
  onAskAiWithPrompt?: (prompt: string, filePaths?: string[], sourceFiles?: { name: string; files: ProjectFile[] }) => void;
  onGoToGitHub?: (name: string, files: ProjectFile[], isActiveSource: boolean) => void;
}

type SourceMode = 'external' | 'active';
type StudioTab = 'overview' | 'improve' | 'files' | 'images' | 'pack';
type PackTarget = 'aistudio' | 'gemini';

const CATEGORY_ORDER: FileCategory[] = [
  'code',
  'ui',
  'database',
  'config',
  'image',
  'docs',
  'noise',
];

function slugifyName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'progetto'
  );
}

function getSeverityStyle(severity: AuditIssue['severity']): string {
  if (severity === 'high') {
    return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/60';
  }
  if (severity === 'medium') {
    return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/60';
  }
  return 'bg-slate-50 text-slate-700 border-slate-200 dark:bg-[#191F2B] dark:text-slate-300 dark:border-[#2A3344]';
}

function getSeverityIcon(severity: AuditIssue['severity']) {
  if (severity === 'high') return ShieldAlert;
  if (severity === 'medium') return AlertTriangle;
  return Info;
}

function getSeverityLabel(severity: AuditIssue['severity']): string {
  if (severity === 'high') return 'Alta';
  if (severity === 'medium') return 'Media';
  return 'Nota';
}

export function CodeStudioView({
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
  const [externalName, setExternalName] = useState<string>('Progetto importato');
  const [externalFiles, setExternalFiles] = useState<ProjectFile[]>([]);
  const [isSelfSourceLoaded, setIsSelfSourceLoaded] = useState(false);
  const [isLoadingSelfSource, setIsLoadingSelfSource] = useState(false);
  const [skippedNames, setSkippedNames] = useState<string[]>([]);
  const [isLoadingUpload, setIsLoadingUpload] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [activeTab, setActiveTab] = useState<StudioTab>('overview');
  const [packTarget, setPackTarget] = useState<PackTarget>('aistudio');
  const [userGoal, setUserGoal] = useState('');
  const [selectedFile, setSelectedFile] = useState<AnalyzedFile | null>(null);
  const [packPreset, setPackPreset] = useState<PackPreset>('full');
  const [includedPaths, setIncludedPaths] = useState<Set<string>>(new Set());
  const [resolvedImages, setResolvedImages] = useState<ImageAssetInfo[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [fileSearch, setFileSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<FileCategory | 'all'>('all');
  const [imageFilter, setImageFilter] = useState<'all' | 'unused' | 'duplicate'>('all');
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [confirmDeleteFilePath, setConfirmDeleteFilePath] = useState<string | null>(null);
  const [confirmDeleteImgPath, setConfirmDeleteImgPath] = useState<string | null>(null);
  const [quickEditTarget, setQuickEditTarget] = useState<{
    path: string;
    initialContent: string;
    suggestedContent?: string;
    subtitle?: string;
  } | null>(null);

  // Per-source undo stacks and session action log so improvements work step by step safely
  const [externalUndoStack, setExternalUndoStack] = useState<ProjectFile[][]>([]);
  const [activeUndoStack, setActiveUndoStack] = useState<ProjectFile[][]>([]);
  const [externalSessionLog, setExternalSessionLog] = useState<SessionActionLog[]>([]);
  const [activeSessionLog, setActiveSessionLog] = useState<SessionActionLog[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastSelfTapRef = useRef<number>(0);
  const pendingOpenSelfInPreviewRef = useRef<boolean>(false);
  const lastUploadTapRef = useRef<number>(0);
  const uploadPickerTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (uploadPickerTimerRef.current !== null) {
        window.clearTimeout(uploadPickerTimerRef.current);
        uploadPickerTimerRef.current = null;
      }
    };
  }, []);

  const activeFiles = sourceMode === 'external' ? externalFiles : project.files;
  const activeName = sourceMode === 'external' ? externalName : project.name;
  const currentUndoStack = sourceMode === 'external' ? externalUndoStack : activeUndoStack;
  const currentSessionLog = sourceMode === 'external' ? externalSessionLog : activeSessionLog;

  const baseReport: ProjectStudyReport = useMemo(
    () => analyzeProjectFiles(activeName, activeFiles),
    [activeName, activeFiles]
  );

  // Sync default included paths (all non-noise, non-binary files) whenever file set changes
  const filesSignature = useMemo(
    () => activeFiles.map((f) => `${f.path}:${f.updatedAt}`).join('|'),
    [activeFiles]
  );

  useEffect(() => {
    setPackPreset('full');
    setIncludedPaths(getPresetIncludedPaths(baseReport, 'full'));
    setSelectedFile(null);
  }, [filesSignature, baseReport]);

  // Resolve real browser width x height for renderable images asynchronously
  useEffect(() => {
    let cancelled = false;
    setResolvedImages(baseReport.images);
    if (baseReport.images.length === 0) return;

    void enrichImageDimensions(baseReport.images).then((enriched) => {
      if (!cancelled) setResolvedImages(enriched);
    });
    return () => {
      cancelled = true;
    };
  }, [baseReport.images]);

  const report: ProjectStudyReport = useMemo(
    () => ({ ...baseReport, images: resolvedImages }),
    [baseReport, resolvedImages]
  );

  const improvementSteps = useMemo(
    () => buildImprovementPlan(report, activeFiles),
    [report, activeFiles]
  );

  const healthScore = useMemo(
    () => calculateHealthScore(report, activeFiles),
    [report, activeFiles]
  );

  const groupedFiles = useMemo(() => {
    const q = fileSearch.trim().toLowerCase();
    const map = new Map<FileCategory, AnalyzedFile[]>();
    for (const cat of CATEGORY_ORDER) map.set(cat, []);
    for (const file of report.files) {
      if (categoryFilter !== 'all' && file.category !== categoryFilter) continue;
      if (q) {
        const hitPath = file.path.toLowerCase().includes(q);
        const hitSym =
          file.symbols.components.some((s) => s.toLowerCase().includes(q)) ||
          file.symbols.functions.some((s) => s.toLowerCase().includes(q)) ||
          file.symbols.storageKeys.some((s) => s.toLowerCase().includes(q)) ||
          file.symbols.rulesMatches.some((s) => s.toLowerCase().includes(q));
        if (!hitPath && !hitSym) continue;
      }
      map.get(file.category)?.push(file);
    }
    return CATEGORY_ORDER.map((cat) => ({
      category: cat,
      files: map.get(cat) || [],
    })).filter((g) => g.files.length > 0);
  }, [report.files, fileSearch, categoryFilter]);

  const filteredImages = useMemo(() => {
    if (imageFilter === 'unused') return report.images.filter((i) => i.isUnused);
    if (imageFilter === 'duplicate') return report.images.filter((i) => Boolean(i.duplicateOf));
    return report.images;
  }, [report.images, imageFilter]);

  const commitStudioFilesChange = (
    nextFiles: ProjectFile[],
    label: string,
    changedPaths: string[],
    openPreview = false
  ) => {
    const prevSnapshot = activeFiles.map((f) => ({ ...f }));
    const logEntry: SessionActionLog = {
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      timestamp: Date.now(),
    };

    if (sourceMode === 'external') {
      setExternalUndoStack((prev) => [...prev.slice(-14), prevSnapshot]);
      setExternalFiles(nextFiles);
      setExternalSessionLog((prev) => [logEntry, ...prev.slice(0, 14)]);
      if (openPreview && !isSelfSourceLoaded) {
        onImportAsProject(externalName, nextFiles, true);
      } else if (openPreview && isSelfSourceLoaded) {
        onShowToast(
          `${label} — per attivare la modifica su questa app usa "Carica su GitHub".`
        );
      } else {
        onShowToast(label);
      }
    } else if (onUpdateActiveProjectFiles) {
      setActiveUndoStack((prev) => [...prev.slice(-14), prevSnapshot]);
      setActiveSessionLog((prev) => [logEntry, ...prev.slice(0, 14)]);
      onUpdateActiveProjectFiles(nextFiles, label, changedPaths, openPreview);
    }
  };

  const handleUndoLastStudioChange = () => {
    if (currentUndoStack.length === 0) return;
    const prevFiles = currentUndoStack[currentUndoStack.length - 1];
    if (sourceMode === 'external') {
      setExternalUndoStack((prev) => prev.slice(0, -1));
      setExternalFiles(prevFiles);
      setExternalSessionLog((prev) => prev.slice(1));
      onShowToast('Ultimo passo annullato.');
    } else if (onUpdateActiveProjectFiles) {
      setActiveUndoStack((prev) => prev.slice(0, -1));
      setActiveSessionLog((prev) => prev.slice(1));
      onUpdateActiveProjectFiles(prevFiles, 'Annullato ultimo passo Studio Codice', []);
    }
  };

  const handleApplyImprovementStep = (
    kind: ImprovementActionKind,
    selectedPaths?: string[]
  ) => {
    const result = applyImprovementToFiles(activeFiles, kind, selectedPaths);
    if (result.changedPaths.length === 0) {
      onShowToast(result.summary);
      return;
    }
    commitStudioFilesChange(result.nextFiles, result.summary, result.changedPaths);
  };

  const handleDeleteSinglePath = (path: string) => {
    const nextFiles = activeFiles.filter((f) => f.path !== path);
    if (nextFiles.length === activeFiles.length) return;
    setConfirmDeleteFilePath(null);
    setConfirmDeleteImgPath(null);
    commitStudioFilesChange(nextFiles, `Eliminato ${path}`, [path]);
  };

  const handleOpenQuickEdit = (
    filePath: string,
    suggestedContent?: string,
    subtitle?: string
  ) => {
    const existing = activeFiles.find((f) => f.path === filePath && !f.isBinary);
    setQuickEditTarget({
      path: filePath,
      initialContent: existing?.content ?? '',
      suggestedContent,
      subtitle,
    });
  };

  const handleSaveQuickEdit = (filePath: string, content: string, label: string) => {
    const now = Date.now();
    const exists = activeFiles.some((f) => f.path === filePath);
    const nextFiles = exists
      ? activeFiles.map((f) =>
          f.path === filePath
            ? { ...f, content, isBinary: false, sizeBytes: content.length, updatedAt: now }
            : f
        )
      : [
          ...activeFiles,
          { path: filePath, content, sizeBytes: content.length, updatedAt: now },
        ];
    commitStudioFilesChange(nextFiles, label, [filePath]);
  };

  const handleDownloadCleanZip = async () => {
    if (activeFiles.length === 0) return;
    setIsExportingZip(true);
    try {
      const pseudoProject: Project = {
        ...project,
        name: activeName,
        files: activeFiles,
      };
      const blob = await buildProjectZipBlob(pseudoProject);
      triggerFileDownload(
        blob,
        `${slugifyName(activeName)}-pulito.zip`,
        'application/zip'
      );
      onShowToast('ZIP pulito scaricato!');
    } catch {
      onShowToast('Impossibile creare lo ZIP in questo momento.');
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleImportCleanOnly = () => {
    const keepPaths = new Set(
      report.files.filter((af) => !af.isNoise && !af.excludedByDefault).map((af) => af.path)
    );
    const cleaned = externalFiles.filter((f) => keepPaths.has(f.path));
    onImportAsProject(externalName, cleaned.length > 0 ? cleaned : externalFiles);
  };

  const triggerAiFromStudio = (prompt: string, filePaths?: string[]) => {
    if (!onAskAiWithPrompt) return;
    if (sourceMode === 'external') {
      const keepPaths = new Set(
        report.files.filter((af) => !af.isNoise && !af.excludedByDefault).map((af) => af.path)
      );
      const cleaned = externalFiles.filter((f) => keepPaths.has(f.path));
      onAskAiWithPrompt(prompt, filePaths, {
        name: externalName,
        files: cleaned.length > 0 ? cleaned : externalFiles,
      });
    } else {
      onAskAiWithPrompt(prompt, filePaths);
    }
  };

  const aiStudioPack = useMemo(
    () => buildAiStudioPack(report, activeFiles, userGoal, includedPaths),
    [report, activeFiles, userGoal, includedPaths]
  );

  const aiStudioPackTokens = useMemo(
    () => estimateTokens(aiStudioPack),
    [aiStudioPack]
  );

  const geminiPack = useMemo(
    () => buildGeminiDigestPack(report, activeFiles, userGoal),
    [report, activeFiles, userGoal]
  );

  const geminiPackTokens = useMemo(
    () => estimateTokens(geminiPack),
    [geminiPack]
  );

  const currentPackText = packTarget === 'aistudio' ? aiStudioPack : geminiPack;
  const currentPackTokens = packTarget === 'aistudio' ? aiStudioPackTokens : geminiPackTokens;
  const currentPackChunks = useMemo(
    () => splitPromptIntoMessages(currentPackText, GEMINI_SAFE_MSG_CHARS),
    [currentPackText]
  );

  const handleDownloadPackTxt = async (text: string, prefix: string) => {
    const filename = buildTxtFilename(report.projectName, prefix);
    triggerFileDownload(text, filename, 'text/plain;charset=utf-8');
    const companion = buildTxtAttachmentCompanionMessage(
      packTarget === 'aistudio' ? 'AI Studio' : 'Gemini',
      filename,
      userGoal
    );
    try {
      await navigator.clipboard.writeText(companion);
      onShowToast(`Scaricato ${filename} + messaggio breve copiato!`);
    } catch {
      onShowToast(`Scaricato ${filename}! Allegalo nella chat AI.`);
    }
  };

  const processUpload = async (fileList: FileList | File[]) => {
    const list = Array.from(fileList);
    if (list.length === 0) return;
    setIsLoadingUpload(true);
    setUploadProgress({
      stage: 'reading',
      current: 0,
      total: list.length,
      currentFile: list[0]?.name || 'file',
    });
    try {
      const { imported, skipped } = await importUploadedFiles(list, (progress) => {
        setUploadProgress(progress);
      });
      if (imported.length === 0) {
        onShowToast(
          skipped.length > 0
            ? `Nessun file leggibile (${skipped.slice(0, 2).join(', ')}).`
            : 'Nessun file caricato.'
        );
        return;
      }

      const zipFile = list.find((f) => f.name.toLowerCase().endsWith('.zip'));
      const inferredName = zipFile
        ? zipFile.name.replace(/\.zip$/i, '').replace(/[_-]+/g, ' ').trim()
        : externalFiles.length > 0
          ? externalName
          : list.length === 1
            ? list[0].name.replace(/\.[^.]+$/, '')
            : `Progetto (${imported.length} file)`;

      // Merge by path when adding extra files to an already-loaded external batch
      setExternalFiles((prev) => {
        if (zipFile) return imported;
        const map = new Map(prev.map((f) => [f.path, f]));
        imported.forEach((f) => map.set(f.path, f));
        return Array.from(map.values());
      });
      setExternalUndoStack([]);
      setExternalSessionLog([]);
      setExternalName(inferredName || 'Progetto importato');
      setSkippedNames(skipped);
      setSourceMode('external');
      setActiveTab('improve');
      onShowToast(
        skipped.length > 0
          ? `Analizzati ${imported.length} file (${skipped.length} non supportati).`
          : `Analizzati ${imported.length} file con successo.`
      );
    } finally {
      setIsLoadingUpload(false);
      setUploadProgress(null);
    }
  };

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      setIsSelfSourceLoaded(false);
      void processUpload(e.target.files);
      e.target.value = '';
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer?.files?.length) {
      setIsSelfSourceLoaded(false);
      void processUpload(e.dataTransfer.files);
    }
  };

  const handleLoadSelfSource = async (openInPreview = false) => {
    if (openInPreview) {
      pendingOpenSelfInPreviewRef.current = true;
    }
    if (isLoadingSelfSource) return;

    setIsLoadingSelfSource(true);
    try {
      const res = await fetch('/api/self/source');
      const data = (await res.json()) as {
        ok?: boolean;
        name?: string;
        files?: ProjectFile[];
        error?: string;
      };
      if (!res.ok || !data.ok || !Array.isArray(data.files) || data.files.length === 0) {
        throw new Error(data.error || 'Impossibile leggere i sorgenti dell’app.');
      }
      const loadedName = data.name || 'PatchStudio';
      setExternalName(loadedName);
      setExternalFiles(data.files);
      setExternalUndoStack([]);
      setExternalSessionLog([]);
      setSkippedNames([]);
      setIsSelfSourceLoaded(true);
      setSourceMode('external');
      setActiveTab('improve');

      if (pendingOpenSelfInPreviewRef.current) {
        pendingOpenSelfInPreviewRef.current = false;
        onImportAsProject(loadedName, data.files, true);
      } else {
        onShowToast(
          `PatchStudio caricata (${data.files.length} file): clicca 2 volte per aprirla nell’editor e preview.`
        );
      }
    } catch (err) {
      pendingOpenSelfInPreviewRef.current = false;
      onShowToast(
        err instanceof Error
          ? err.message
          : 'Lettura sorgenti non disponibile: carica lo ZIP della repository.'
      );
    } finally {
      setIsLoadingSelfSource(false);
    }
  };

  const handleSelfSourceTap = () => {
    const now = Date.now();
    const delta = now - lastSelfTapRef.current;
    lastSelfTapRef.current = now;
    const isDoubleTap = delta >= 40 && delta <= 420;

    if (isDoubleTap) {
      lastSelfTapRef.current = 0;
      if (isSelfSourceLoaded && externalFiles.length > 0 && !isLoadingSelfSource) {
        onImportAsProject(externalName || 'PatchStudio', externalFiles, true);
        return;
      }
      void handleLoadSelfSource(true);
      return;
    }

    if (isLoadingSelfSource) return;
    void handleLoadSelfSource(false);
  };

  const handleUploadButtonTap = () => {
    if (isLoadingUpload) return;
    const now = Date.now();
    const delta = now - lastUploadTapRef.current;
    lastUploadTapRef.current = now;
    const isDoubleTap = delta >= 40 && delta <= 420;

    if (isDoubleTap) {
      lastUploadTapRef.current = 0;
      if (uploadPickerTimerRef.current !== null) {
        window.clearTimeout(uploadPickerTimerRef.current);
        uploadPickerTimerRef.current = null;
      }

      // Smart auto-load on double tap:
      // 1. If a project is open in preview/editor and we're viewing external files, jump to it.
      // 2. Otherwise (empty project or already viewing active project), load PatchStudio itself.
      if (project.files.length > 0 && sourceMode === 'external') {
        setSourceMode('active');
        setActiveTab('improve');
        onShowToast(
          `Caricato "${project.name}" (${project.files.length} file): pronto per "Carica su GitHub"!`
        );
        return;
      }

      if (isSelfSourceLoaded && externalFiles.length > 0 && sourceMode !== 'external') {
        setSourceMode('external');
        setActiveTab('improve');
        onShowToast(
          `Ripristinata "${externalName}" (${externalFiles.length} file): pronta per "Carica su GitHub"!`
        );
        return;
      }

      void handleLoadSelfSource(false);
      return;
    }

    if (uploadPickerTimerRef.current !== null) {
      window.clearTimeout(uploadPickerTimerRef.current);
    }
    uploadPickerTimerRef.current = window.setTimeout(() => {
      uploadPickerTimerRef.current = null;
      lastUploadTapRef.current = 0;
      fileInputRef.current?.click();
    }, 260);
  };

  const handleCopy = async (text: string, id: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onShowToast(`${label} copiato negli appunti!`);
      setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 2200);
    } catch {
      onShowToast('Copia non riuscita: usa il pannello "Pack pronto" per copiare manualmente.');
    }
  };

  const handleDownloadDossier = () => {
    const md = buildMarkdownDossier(report);
    triggerFileDownload(
      md,
      `studio-codice-${slugifyName(report.projectName)}.md`,
      'text/markdown;charset=utf-8'
    );
    onShowToast('Report Markdown scaricato.');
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
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5">
        {/* Header & source switcher */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
              Studio Codice
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              Carica uno ZIP o i file di qualsiasi app (codice, regole DB, config e immagini inclusi DDS).
              Esclude il rumore e prepara il pacchetto pulito da incollare in Google AI Studio o Gemini.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center p-0.5 rounded-lg bg-slate-200/80 dark:bg-[#171B24] border border-slate-200 dark:border-[#242A37]">
              <button
                type="button"
                onClick={() => setSourceMode('external')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  sourceMode === 'external'
                    ? 'bg-white dark:bg-[#252D3B] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                File / ZIP esterni{externalFiles.length > 0 ? ` (${externalFiles.length})` : ''}
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('active')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  sourceMode === 'active'
                    ? 'bg-white dark:bg-[#252D3B] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Progetto attivo ({project.files.length})
              </button>
            </div>

            <button
              type="button"
              onClick={handleSelfSourceTap}
              aria-busy={isLoadingSelfSource}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-[#171B24] hover:bg-blue-50 dark:hover:bg-blue-950/30 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-[#2A3344] transition-colors"
              title="1 clic: carica in Studio Codice · 2 clic rapidi: aprila come progetto in Editor/Anteprima"
            >
              {isLoadingSelfSource ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-blue-500" />
              )}
              <span>{isLoadingSelfSource ? 'Carico app...' : 'Carica questa app'}</span>
            </button>

            <button
              type="button"
              onClick={handleUploadButtonTap}
              disabled={isLoadingUpload}
              title="1 clic: scegli ZIP o file · 2 clic rapidi: carica subito il progetto in modifica (o PatchStudio) pronto per GitHub"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{isLoadingUpload ? 'Analizzo...' : 'Carica ZIP o file'}</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileInput}
            />
          </div>
        </div>

        {/* Upload dropzone when external empty or compact bar when loaded */}
        {!hasData ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragging(false);
            }}
            onDrop={handleDrop}
            className={`rounded-2xl border-2 border-dashed p-8 sm:p-12 text-center transition-colors ${
              isDragging
                ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/20'
                : 'border-slate-300 dark:border-[#2B3242] bg-white dark:bg-[#12161E]'
            }`}
          >
            <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
              <Layers className="w-6 h-6" />
            </div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white mb-1.5">
              {sourceMode === 'external'
                ? 'Trascina qui uno ZIP di Google AI Studio o una cartella di file'
                : 'Il progetto attivo è ancora vuoto'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-lg mx-auto mb-5">
              Analisi locale immediata al 100%: legge codice sorgente, configurazioni, schemi database,
              regole di sicurezza e immagini (PNG, JPG, WEBP, SVG, DDS, PSD e altri formati).
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={handleSelfSourceTap}
                aria-busy={isLoadingSelfSource}
                title="1 clic: carica in Studio Codice · 2 clic rapidi: aprila come progetto in Editor/Anteprima"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-white dark:bg-[#1A202C] hover:bg-blue-50 dark:hover:bg-blue-950/30 text-slate-900 dark:text-white border border-slate-200 dark:border-[#2A3344] transition-colors"
              >
                {isLoadingSelfSource ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4 text-blue-500" />
                )}
                <span>Carica questa app (PatchStudio)</span>
              </button>

              <button
                type="button"
                onClick={handleUploadButtonTap}
                title="1 clic: scegli ZIP o file · 2 clic rapidi: carica subito il progetto in modifica (o PatchStudio) pronto per GitHub"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>Seleziona ZIP, codice o immagini</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Compact external banner when studying an external upload */}
            {sourceMode === 'external' && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border transition-colors ${
                  isDragging
                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/20'
                    : 'border-slate-200 dark:border-[#242B38] bg-white dark:bg-[#12161E]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FolderOpen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      Stai studiando: {externalName}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Trascina altri file qui per aggiungerli allo studio
                      {skippedNames.length > 0 ? ` · ${skippedNames.length} saltati` : ''}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {currentUndoStack.length > 0 && (
                    <button
                      type="button"
                      onClick={handleUndoLastStudioChange}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2C3546] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B2230] transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Annulla</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDownloadCleanZip()}
                    disabled={isExportingZip}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/50 transition-colors disabled:opacity-60"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>ZIP pulito</span>
                  </button>
                  {onGoToGitHub && (
                    <button
                      type="button"
                      onClick={() => onGoToGitHub(externalName, externalFiles, false)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
                    >
                      <Github className="w-3.5 h-3.5" />
                      <span>Carica su GitHub</span>
                    </button>
                  )}
                  {(report.stats.noiseFiles > 0 || report.stats.duplicateFiles > 0) && (
                    <button
                      type="button"
                      onClick={handleImportCleanOnly}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Importa solo puliti</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onImportAsProject(externalName, externalFiles)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      report.stats.noiseFiles > 0 || report.stats.duplicateFiles > 0
                        ? 'border border-slate-200 dark:border-[#2C3546] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B2230]'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    }`}
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Apri tutto nell’editor</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExternalFiles([]);
                      setExternalUndoStack([]);
                      setExternalSessionLog([]);
                      setSkippedNames([]);
                      setExternalName('Progetto importato');
                    }}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                    title="Svuota file esterni caricati"
                    aria-label="Svuota file esterni caricati"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl p-4 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38]">
                <div className="text-xs text-slate-500 dark:text-slate-400">File utili</div>
                <div className="mt-1 text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
                  {report.stats.cleanFiles}{' '}
                  <span className="text-sm font-normal text-slate-500">
                    / {report.stats.totalFiles}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {report.stats.noiseFiles} file di rumore rilevati
                </div>
              </div>

              <div className="rounded-xl p-4 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38]">
                <div className="text-xs text-slate-500 dark:text-slate-400">Token risparmiati</div>
                <div className="mt-1 text-xl font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  -{report.stats.savedPercent}%
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  ~{report.stats.optimizedTokens.toLocaleString('it-IT')} vs{' '}
                  {report.stats.rawTokens.toLocaleString('it-IT')}
                </div>
              </div>

              <div className="rounded-xl p-4 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38]">
                <div className="text-xs text-slate-500 dark:text-slate-400">Immagini & Asset</div>
                <div className="mt-1 text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
                  {report.stats.imageFiles}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {report.images.filter((i) => i.isUnused).length} non riferite nel codice
                </div>
              </div>

              <div className="rounded-xl p-4 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38]">
                <div className="text-xs text-slate-500 dark:text-slate-400">Diagnosi salute</div>
                <div className="mt-1 text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
                  {highOrMediumAuditCount === 0 ? (
                    <span className="text-emerald-600 dark:text-emerald-400">Pulito</span>
                  ) : (
                    `${highOrMediumAuditCount} avvisi`
                  )}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {report.stats.totalLines.toLocaleString('it-IT')} righe scansionate
                </div>
              </div>
            </div>

            {/* Sub-navigation tabs */}
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#171B24] border border-slate-200 dark:border-[#242B38] overflow-x-auto">
              {(
                [
                  { id: 'overview', label: 'Panoramica & Salute', icon: CheckCircle2 },
                  {
                    id: 'improve',
                    label:
                      improvementSteps.length > 0
                        ? `Migliora qui (${improvementSteps.length})`
                        : 'Migliora qui',
                    icon: Wrench,
                  },
                  { id: 'files', label: `Mappa file (${report.stats.totalFiles})`, icon: FileCode2 },
                  { id: 'images', label: `Immagini & Asset (${report.stats.imageFiles})`, icon: ImageIcon },
                  { id: 'pack', label: 'Pack pronto', icon: FileText },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    activeTab === id
                      ? 'bg-white dark:bg-[#252D3B] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {/* TAB 1: Overview & Health */}
            {activeTab === 'overview' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 space-y-4">
                  {/* Direct in-app improvement callout */}
                  {improvementSteps.length > 0 && (
                    <section className="rounded-xl p-4 sm:p-5 bg-white dark:bg-[#12161E] border border-emerald-200 dark:border-emerald-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <Wrench className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                            {improvementSteps.length} miglioramenti eseguibili subito qui dentro
                          </h2>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          Pulisci file inutili, duplicati, immagini non usate, regole Firestore e modifica i file lunghi uno alla volta — salute attuale{' '}
                          <strong className="text-slate-900 dark:text-white">{healthScore.score}/100</strong>.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('improve')}
                        className="shrink-0 flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>Apri Migliora qui</span>
                      </button>
                    </section>
                  )}

                  {/* Stack & dependencies */}
                  <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-3">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Tecnologie e architettura rilevate
                    </h2>
                    {report.stack.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {report.stack.map((tech) => (
                          <span
                            key={tech}
                            className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 dark:bg-[#1B2230] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-[#2A3344]"
                          >
                            {tech}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Progetto web standard (HTML / CSS / JavaScript).
                      </p>
                    )}

                    {report.dependencies.length > 0 && (
                      <div className="pt-2 border-t border-slate-100 dark:border-[#202634]">
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                          Dipendenze ({report.dependencies.length})
                        </div>
                        <p className="text-xs font-mono text-slate-700 dark:text-slate-300 break-words">
                          {report.dependencies.join(', ')}
                        </p>
                      </div>
                    )}
                  </section>

                  {/* Database & security schema */}
                  {(report.database.hasBlueprint ||
                    report.database.hasFirestoreRules ||
                    report.database.hasFirebaseConfig) && (
                    <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-3">
                      <div className="flex items-center gap-2">
                        <Database className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                          Database & regole di sicurezza
                        </h2>
                      </div>
                      {report.database.entities.length > 0 && (
                        <div className="space-y-2">
                          {report.database.entities.map((ent) => (
                            <div
                              key={ent.name}
                              className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#171C26] border border-slate-200/80 dark:border-[#262E3E]"
                            >
                              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                                {ent.name}
                              </div>
                              {ent.fields.length > 0 && (
                                <div className="mt-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                                  {ent.fields.join(', ')}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {report.database.rulePaths.length > 0 && (
                        <div className="text-xs text-slate-600 dark:text-slate-400">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            Percorsi regole:
                          </span>{' '}
                          <span className="font-mono">{report.database.rulePaths.join(', ')}</span>
                        </div>
                      )}
                      {report.database.hasCapabilityKeyIssue && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900/60 dark:bg-amber-950/35 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                          Rilevati accessi con chiave statica senza verifica <span className="font-mono">request.auth</span>
                          {report.database.unauthenticatedRulePaths?.length
                            ? ` (${report.database.unauthenticatedRulePaths.slice(0, 3).join(', ')})`
                            : ''}
                          .
                        </div>
                      )}
                    </section>
                  )}

                  {/* Audit issues */}
                  <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-3">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Diagnosi e suggerimenti automatici
                    </h2>
                    {report.audit.length === 0 ? (
                      <div className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>Struttura pulita: nessuna criticità evidente trovata.</span>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {report.audit.map((issue, idx) => {
                          const Icon = getSeverityIcon(issue.severity);
                          return (
                            <div
                              key={`${issue.title}_${idx}`}
                              className={`rounded-lg border p-3 ${getSeverityStyle(issue.severity)}`}
                            >
                              <div className="flex items-start gap-2.5">
                                <Icon className="w-4 h-4 mt-0.5 shrink-0" />
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-semibold">{issue.title}</span>
                                    <span className="text-[10px] uppercase tracking-wider opacity-75">
                                      {getSeverityLabel(issue.severity)}
                                    </span>
                                    {issue.file && (
                                      <span className="text-[11px] font-mono opacity-85 truncate">
                                        {issue.file}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs leading-relaxed opacity-90">{issue.detail}</p>
                                  {onAskAiWithPrompt && issue.severity !== 'info' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        triggerAiFromStudio(
                                          `Risolvi questo problema rilevato da Studio Codice: ${issue.title}. ${issue.detail}`,
                                          issue.file ? [issue.file] : undefined
                                        )
                                      }
                                      className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold underline underline-offset-2 hover:opacity-80"
                                    >
                                      <Sparkles className="w-3 h-3" />
                                      <span>Risolvi con Ponte AI</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>

                {/* Right column: 1-click export packs */}
                <div className="space-y-4">
                  <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-4">
                    <div className="space-y-1">
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Prepara per l’AI
                      </h2>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        Scrivi cosa vuoi migliorare o potenziare: verrà incluso in testa al pacchetto pulito.
                      </p>
                    </div>

                    <textarea
                      value={userGoal}
                      onChange={(e) => setUserGoal(e.target.value)}
                      rows={3}
                      placeholder="Es: Rendi il codice più modulare, correggi eventuali errori di sicurezza e migliora la lettura dei file..."
                      className="w-full rounded-lg px-3 py-2 text-xs bg-slate-50 dark:bg-[#171C26] border border-slate-200 dark:border-[#2A3344] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                    />

                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Dimensione pack AI Studio
                      </div>
                      <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#171C26] border border-slate-200/80 dark:border-[#242B38]">
                        {(
                          [
                            ['arch', 'Arch + DB'],
                            ['compact', 'Snelli ≤600'],
                            ['full', 'Completo'],
                          ] as const
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => applyPackPreset(id)}
                            className={`px-2 py-1.5 rounded-md text-[11px] font-medium transition-colors ${
                              packPreset === id
                                ? 'bg-white dark:bg-[#262E3E] text-slate-900 dark:text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {aiStudioPackTokens > 150000 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900/60 dark:bg-amber-950/35 p-3 space-y-2">
                        <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                          <span>
                            Pack molto grande (~{aiStudioPackTokens.toLocaleString('it-IT')} token). Per non superare il limite delle chat AI, usa un filtro più snello o il riassunto Gemini.
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => applyPackPreset('arch')}
                            className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-amber-600 hover:bg-amber-500 text-white transition-colors"
                          >
                            Usa Arch + DB
                          </button>
                          <button
                            type="button"
                            onClick={() => applyPackPreset('compact')}
                            className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-[#232A38] border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-[#2C3546] transition-colors"
                          >
                            Usa Snelli ≤600
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(aiStudioPack, 'aistudio', 'Pack Google AI Studio')
                        }
                        className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                      >
                        {copiedId === 'aistudio' ? (
                          <Check className="w-4 h-4" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                        <span>Copia per Google AI Studio</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCopy(geminiPack, 'gemini', 'Digest per Gemini')}
                        className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-medium bg-slate-900 dark:bg-[#232A38] hover:bg-slate-800 dark:hover:bg-[#2C3546] text-white transition-colors"
                      >
                        {copiedId === 'gemini' ? (
                          <Check className="w-4 h-4" />
                        ) : (
                          <Sparkles className="w-4 h-4" />
                        )}
                        <span>Copia riassunto per Gemini</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void handleDownloadPackTxt(geminiPack, 'gemini-riassunto')
                        }
                        className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Scarica file .txt per Gemini</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleDownloadDossier}
                        className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B2230] transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Scarica report .md</span>
                      </button>
                    </div>

                    <div className="pt-2 border-t border-slate-100 dark:border-[#202634] text-[11px] text-slate-500 dark:text-slate-400 space-y-1 tabular-nums">
                      <div>
                        Pack AI Studio: ~{aiStudioPackTokens.toLocaleString('it-IT')} token
                        ({includedPaths.size} file inclusi)
                      </div>
                      <div>
                        Digest Gemini: ~{geminiPackTokens.toLocaleString('it-IT')} token
                      </div>
                      {(report.stats.duplicateFiles > 0 || report.stats.duplicateImages > 0) && (
                        <div>
                          Duplicati rilevati: {report.stats.duplicateFiles} testo · {report.stats.duplicateImages} immagini
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              </div>
            )}

            {/* TAB 2: Potenzia con Gemini + Direct Step-by-Step Improvements */}
            {activeTab === 'improve' && (
              <div className="space-y-4">
                <StudioGeminiPanel
                  projectName={activeName}
                  files={activeFiles}
                  report={report}
                  isSelfSource={sourceMode === 'external' && isSelfSourceLoaded}
                  onApplyUpgradedFiles={commitStudioFilesChange}
                  onPushToGitHub={
                    onGoToGitHub
                      ? () => onGoToGitHub(activeName, activeFiles, sourceMode === 'active')
                      : undefined
                  }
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
                  isExportingZip={isExportingZip}
                  onUndo={handleUndoLastStudioChange}
                  onApplyStep={handleApplyImprovementStep}
                  onDownloadCleanZip={() => void handleDownloadCleanZip()}
                  onSaveExternalToProject={
                    sourceMode === 'external'
                      ? () => onImportAsProject(externalName, externalFiles)
                      : undefined
                  }
                  onOpenQuickEdit={handleOpenQuickEdit}
                  onCopyMicroPrompt={(text, id, label) => void handleCopy(text, id, label)}
                  onAskAiWithPrompt={
                    onAskAiWithPrompt
                      ? (prompt, filePaths) => triggerAiFromStudio(prompt, filePaths)
                      : undefined
                  }
                  copiedId={copiedId}
                />
              </div>
            )}

            {/* TAB 3: File Map */}
            {activeTab === 'files' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={fileSearch}
                        onChange={(e) => setFileSearch(e.target.value)}
                        placeholder="Filtra per nome file, componente, funzione o chiave storage..."
                        className="w-full pl-8 pr-8 py-2 rounded-lg text-xs bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      {fileSearch && (
                        <button
                          type="button"
                          onClick={() => setFileSearch('')}
                          aria-label="Svuota filtro"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value as FileCategory | 'all')}
                      aria-label="Filtra categoria"
                      className="px-3 py-2 rounded-lg text-xs font-medium bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] text-slate-700 dark:text-slate-200 focus:outline-none"
                    >
                      <option value="all">Tutte le categorie</option>
                      {CATEGORY_ORDER.map((cat) => (
                        <option key={cat} value={cat}>
                          {FILE_CATEGORY_META[cat].shortLabel}
                        </option>
                      ))}
                    </select>
                  </div>

                  {groupedFiles.length === 0 && (
                    <div className="rounded-xl p-8 text-center bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] text-xs text-slate-500 dark:text-slate-400">
                      Nessun file corrisponde ai filtri attuali.
                    </div>
                  )}

                  {groupedFiles.map(({ category, files }) => {
                    const meta = FILE_CATEGORY_META[category];
                    return (
                      <section
                        key={category}
                        className="rounded-xl bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] overflow-hidden"
                      >
                        <div className="px-4 py-3 bg-slate-50 dark:bg-[#161B24] border-b border-slate-200 dark:border-[#242B38] flex items-center justify-between gap-2">
                          <div>
                            <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                              {meta.label} ({files.length})
                            </h3>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {meta.description}
                            </p>
                          </div>
                        </div>

                        <div className="divide-y divide-slate-100 dark:divide-[#1F2532]">
                          {files.map((af) => {
                            const checked = includedPaths.has(af.path);
                            const isSelected = selectedFile?.path === af.path;
                            return (
                              <div
                                key={af.path}
                                className={`px-4 py-2.5 flex items-center gap-3 transition-colors ${
                                  isSelected
                                    ? 'bg-blue-50/70 dark:bg-blue-950/25'
                                    : 'hover:bg-slate-50 dark:hover:bg-[#171D28]'
                                }`}
                              >
                                {!af.isBinary ? (
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleIncludeFile(af.path)}
                                    className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
                                    title="Includi nel Pack per Google AI Studio"
                                  />
                                ) : (
                                  <ImageIcon className="w-4 h-4 text-slate-400 shrink-0" />
                                )}

                                <button
                                  type="button"
                                  onClick={() => setSelectedFile(af)}
                                  className="flex-1 min-w-0 text-left"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                                      {af.path}
                                    </span>
                                    {af.isNoise && (
                                      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 shrink-0">
                                        escluso
                                      </span>
                                    )}
                                    {!af.isNoise && af.duplicateOf && (
                                      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-200 dark:bg-[#232A38] text-slate-700 dark:text-slate-300 shrink-0">
                                        duplicato
                                      </span>
                                    )}
                                    {!af.isNoise && !af.duplicateOf && af.excludedByDefault && (
                                      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-200 dark:bg-[#232A38] text-slate-700 dark:text-slate-300 shrink-0">
                                        allegato
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                    {af.summary}
                                  </div>
                                </button>

                                <div className="text-right shrink-0 tabular-nums">
                                  <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                                    {formatBytes(af.sizeBytes)}
                                  </div>
                                  {!af.isBinary && (
                                    <div className="text-[10px] text-slate-500">
                                      ~{af.tokens.toLocaleString('it-IT')} tok
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>

                {/* File symbol inspector */}
                <div>
                  <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-3 lg:sticky lg:top-4">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Dettaglio file
                    </h3>
                    {!selectedFile ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Seleziona un file dalla mappa per vedere componenti, funzioni, hook, chiavi storage e regole rilevate.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        <div>
                          <div className="text-xs font-mono font-semibold text-slate-900 dark:text-white break-all">
                            {selectedFile.path}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {FILE_CATEGORY_META[selectedFile.category].label} ·{' '}
                            {selectedFile.isBinary ? 'Binario' : `${selectedFile.lines} righe`} ·{' '}
                            {formatBytes(selectedFile.sizeBytes)}
                          </div>
                          <div className="mt-2.5 flex flex-col gap-2">
                            {!selectedFile.isBinary && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenQuickEdit(
                                    selectedFile.path,
                                    undefined,
                                    `Modifica rapida diretta (${selectedFile.lines} righe)`
                                  )
                                }
                                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                              >
                                <FileEdit className="w-3.5 h-3.5" />
                                <span>Modifica qui</span>
                              </button>
                            )}
                            {onAskAiWithPrompt && !selectedFile.isBinary && (
                              <button
                                type="button"
                                onClick={() =>
                                  triggerAiFromStudio(
                                    `Analizza e migliora ${selectedFile.path}: proponi modifiche pulite e sicure.`,
                                    [selectedFile.path]
                                  )
                                }
                                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>Modifica con Ponte AI</span>
                              </button>
                            )}
                            {confirmDeleteFilePath === selectedFile.path ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSinglePath(selectedFile.path)}
                                  className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-red-600 hover:bg-red-500 text-white transition-colors"
                                >
                                  Conferma elimina
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteFilePath(null)}
                                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-600 dark:text-slate-300"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteFilePath(selectedFile.path)}
                                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Elimina questo file</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {(
                          [
                            ['Componenti', selectedFile.symbols.components],
                            ['Funzioni / Classi', selectedFile.symbols.functions],
                            ['Hook React', selectedFile.symbols.hooks],
                            ['Export', selectedFile.symbols.exports],
                            ['Import', selectedFile.symbols.imports],
                            ['Chiavi localStorage', selectedFile.symbols.storageKeys],
                            ['ID DOM', selectedFile.symbols.ids],
                            ['Variabili CSS', selectedFile.symbols.cssVars],
                            ['Percorsi regole', selectedFile.symbols.rulesMatches],
                          ] as const
                        )
                          .filter(([, list]) => list.length > 0)
                          .map(([label, list]) => (
                            <div key={label} className="space-y-1">
                              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                {label}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {list.map((item) => (
                                  <span
                                    key={item}
                                    className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-100 dark:bg-[#1B2230] text-slate-700 dark:text-slate-300"
                                  >
                                    {item}
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </section>
                </div>
              </div>
            )}

            {/* TAB 3: Images & Assets */}
            {activeTab === 'images' && (
              <section className="space-y-3">
                {report.images.length === 0 ? (
                  <div className="rounded-xl p-10 text-center bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38]">
                    <ImageIcon className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      Nessuna immagine presente in questo progetto
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Puoi trascinare immagini PNG, JPG, WEBP, SVG, DDS, PSD o un archivio ZIP completo per analizzarle.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          ['all', `Tutte (${report.images.length})`],
                          ['unused', `Non usate (${report.images.filter((i) => i.isUnused).length})`],
                          ['duplicate', `Duplicate (${report.images.filter((i) => Boolean(i.duplicateOf)).length})`],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setImageFilter(id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                            imageFilter === id
                              ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                              : 'bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {filteredImages.map((img) => (
                      <article
                        key={img.path}
                        className="rounded-xl overflow-hidden bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] flex flex-col"
                      >
                        <div className="h-40 bg-slate-100 dark:bg-[#0F131A] flex items-center justify-center p-3 border-b border-slate-200 dark:border-[#242B38]">
                          {img.dataUrl ? (
                            <img
                              src={img.dataUrl}
                              alt={img.path}
                              className="max-h-full max-w-full object-contain rounded"
                            />
                          ) : (
                            <div className="text-center space-y-1">
                              <div className="inline-flex px-3 py-1 rounded-md bg-slate-200 dark:bg-[#1E2533] text-xs font-mono font-semibold text-slate-800 dark:text-slate-200">
                                .{img.format.toLowerCase()}
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-[200px]">
                                {img.note || 'Formato binario analizzato'}
                              </p>
                            </div>
                          )}
                        </div>
                        <div className="p-3.5 space-y-1.5 flex-1">
                          <div className="text-xs font-mono font-semibold text-slate-900 dark:text-white truncate" title={img.path}>
                            {img.path}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                            <span>{img.format}</span>
                            <span>·</span>
                            <span>
                              {img.width && img.height
                                ? `${img.width}×${img.height}px`
                                : 'dimensioni n/d'}
                            </span>
                            <span>·</span>
                            <span>{formatBytes(img.sizeBytes)}</span>
                          </div>
                          <div className="pt-1 text-[11px] space-y-0.5">
                            {img.duplicateOf && (
                              <div className="text-slate-600 dark:text-slate-400 font-medium truncate" title={img.duplicateOf}>
                                Duplicato di {img.duplicateOf}
                              </div>
                            )}
                            {img.isUnused ? (
                              <span className="text-amber-700 dark:text-amber-400 font-medium">
                                Non riferita nel codice
                              </span>
                            ) : (
                              <span className="text-emerald-700 dark:text-emerald-400">
                                Usata in: {img.referencedBy.join(', ')}
                              </span>
                            )}
                          </div>
                          {(img.isUnused || img.duplicateOf) && (
                            <div className="pt-2">
                              {confirmDeleteImgPath === img.path ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSinglePath(img.path)}
                                    className="flex-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-red-600 hover:bg-red-500 text-white transition-colors"
                                  >
                                    Conferma elimina
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteImgPath(null)}
                                    className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-[#2A3344] text-slate-600 dark:text-slate-300"
                                  >
                                    No
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteImgPath(img.path)}
                                  className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-medium border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Elimina immagine</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </article>
                      ))}
                    </div>
                  </>
                )}
              </section>
            )}

            {/* TAB 4: Generated Pack Preview */}
            {activeTab === 'pack' && (
              <section className="rounded-xl bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 dark:bg-[#161B24] border-b border-slate-200 dark:border-[#242B38] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/80 dark:bg-[#1E2430]">
                    <button
                      type="button"
                      onClick={() => setPackTarget('aistudio')}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                        packTarget === 'aistudio'
                          ? 'bg-white dark:bg-[#2A3242] text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Google AI Studio
                    </button>
                    <button
                      type="button"
                      onClick={() => setPackTarget('gemini')}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                        packTarget === 'gemini'
                          ? 'bg-white dark:bg-[#2A3242] text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Gemini Web (leggero)
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {packTarget === 'aistudio' && (
                      <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/80 dark:bg-[#1E2430]">
                        {(
                          [
                            ['arch', 'Arch + DB'],
                            ['compact', 'Snelli ≤600'],
                            ['full', 'Completo'],
                          ] as const
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => applyPackPreset(id)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                              packPreset === id
                                ? 'bg-white dark:bg-[#2A3242] text-slate-900 dark:text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      ~{currentPackTokens.toLocaleString('it-IT')} token
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleDownloadPackTxt(
                          currentPackText,
                          packTarget === 'aistudio' ? 'aistudio-pack' : 'gemini-pack'
                        )
                      }
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Scarica .txt</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          currentPackText,
                          'preview-copy',
                          packTarget === 'aistudio' ? 'Pack Google AI Studio' : 'Digest Gemini'
                        )
                      }
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                    >
                      {copiedId === 'preview-copy' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>Copia tutto</span>
                    </button>
                  </div>
                </div>

                {currentPackChunks.length > 1 && (
                  <div className="px-4 py-3 bg-amber-50/90 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900/60 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                      <span>
                        Testo lungo per una chat unica: <strong>scarica il file .txt</strong> (consigliato per Gemini) oppure invialo in{' '}
                        <strong>{currentPackChunks.length} messaggi</strong>.
                      </span>
                    </div>
                    {currentPackChunks.length <= 12 && (
                      <div className="flex flex-wrap gap-1.5">
                        {currentPackChunks.map((chunk) => (
                          <button
                            key={chunk.index}
                            type="button"
                            onClick={() =>
                              void handleCopy(
                                chunk.content,
                                `pack-part-${chunk.index}`,
                                chunk.title
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-[#1B2230] border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-[#263042] transition-colors"
                          >
                            {copiedId === `pack-part-${chunk.index}` ? (
                              <Check className="w-3 h-3 text-emerald-500" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{chunk.title}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <textarea
                  readOnly
                  value={currentPackText}
                  rows={22}
                  className="w-full p-4 font-mono text-[11px] leading-relaxed bg-white dark:bg-[#0E1118] text-slate-800 dark:text-slate-200 focus:outline-none resize-y"
                />
              </section>
            )}
          </>
        )}
      </div>

      {uploadProgress && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#131822] border border-slate-200 dark:border-[#2A3344] shadow-2xl p-5 space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Loader2 className="w-5 h-5 animate-spin" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {uploadProgress.stage === 'reading'
                    ? 'Apertura file in corso...'
                    : 'Analisi e caricamento in corso...'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {uploadProgress.total > 0 && uploadProgress.current > 0
                    ? `${uploadProgress.current} di ${uploadProgress.total} file elaborati`
                    : 'Preparazione archivio...'}
                </p>
              </div>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-[#202736] overflow-hidden">
              <div
                className={`h-full rounded-full bg-blue-600 transition-all duration-150 ${(() => {
                  if (uploadProgress.total <= 0 || uploadProgress.current <= 0) return 'w-[12%] animate-pulse';
                  const pct = Math.round((uploadProgress.current / uploadProgress.total) * 100);
                  if (pct >= 95) return 'w-full';
                  if (pct >= 85) return 'w-[88%]';
                  if (pct >= 75) return 'w-3/4';
                  if (pct >= 60) return 'w-3/5';
                  if (pct >= 45) return 'w-1/2';
                  if (pct >= 30) return 'w-1/3';
                  if (pct >= 15) return 'w-1/5';
                  return 'w-[12%]';
                })()}`}
              />
            </div>
            {uploadProgress.currentFile && (
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {uploadProgress.currentFile}
              </p>
            )}
          </div>
        </div>
      )}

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
}
