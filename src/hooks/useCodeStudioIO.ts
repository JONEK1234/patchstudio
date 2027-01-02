import { ChangeEvent, DragEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Project, ProjectFile } from '../types';
import { buildProjectZipBlob } from '../utils/bundler';
import { SessionActionLog } from '../components/StudioImproveTab';
import { UploadProgress, importUploadedFiles } from '../utils/smartSelect';
import { triggerFileDownload } from '../utils/storage';

export const slugifyStudioName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'progetto';

interface UseCodeStudioIOArgs {
  project: Project;
  sourceMode: 'external' | 'active';
  setSourceMode: (mode: 'external' | 'active') => void;
  setActiveTab: (tab: 'overview' | 'improve' | 'files' | 'images' | 'pack') => void;
  activeFiles: ProjectFile[];
  activeName: string;
  externalName: string;
  setExternalName: (v: string) => void;
  externalFiles: ProjectFile[];
  setExternalFiles: (fn: ProjectFile[] | ((prev: ProjectFile[]) => ProjectFile[])) => void;
  isSelfSourceLoaded: boolean;
  setIsSelfSourceLoaded: (v: boolean) => void;
  setSkippedNames: (names: string[]) => void;
  setExternalUndoStack: (fn: ProjectFile[][] | ((prev: ProjectFile[][]) => ProjectFile[][])) => void;
  setActiveUndoStack: (fn: ProjectFile[][] | ((prev: ProjectFile[][]) => ProjectFile[][])) => void;
  setExternalSessionLog: (fn: SessionActionLog[] | ((prev: SessionActionLog[]) => SessionActionLog[])) => void;
  setActiveSessionLog: (fn: SessionActionLog[] | ((prev: SessionActionLog[]) => SessionActionLog[])) => void;
  currentUndoStack: ProjectFile[][];
  onImportAsProject: (name: string, files: ProjectFile[], reuseExisting?: boolean) => void;
  onUpdateActiveProjectFiles?: (
    nextFiles: ProjectFile[],
    label: string,
    changedPaths: string[],
    openPreview?: boolean
  ) => void;
  onShowToast: (message: string) => void;
}

export function useCodeStudioIO({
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
}: UseCodeStudioIOArgs) {
  const [isLoadingSelfSource, setIsLoadingSelfSource] = useState(false);
  const [isLoadingUpload, setIsLoadingUpload] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastSelfTapRef = useRef(0);
  const pendingOpenSelfInPreviewRef = useRef(false);
  const lastUploadTapRef = useRef(0);
  const uploadPickerTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (uploadPickerTimerRef.current !== null) {
        window.clearTimeout(uploadPickerTimerRef.current);
        uploadPickerTimerRef.current = null;
      }
    };
  }, []);

  const commitStudioFilesChange = useCallback(
    (nextFiles: ProjectFile[], label: string, changedPaths: string[], openPreview = false) => {
      const prevSnapshot = activeFiles;
      const maxUndoPrev = activeFiles.length > 35 ? 1 : activeFiles.length > 15 ? 4 : 9;
      const logEntry: SessionActionLog = {
        id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label,
        timestamp: Date.now(),
      };
      if (sourceMode === 'external') {
        setExternalUndoStack((prev) => [...prev.slice(-maxUndoPrev), prevSnapshot]);
        setExternalFiles(nextFiles);
        setExternalSessionLog((prev) => [logEntry, ...prev.slice(0, 14)]);
        if (openPreview && !isSelfSourceLoaded) {
          onImportAsProject(externalName, nextFiles, true);
        } else if (openPreview && isSelfSourceLoaded) {
          onShowToast(`${label} — per attivare la modifica su questa app usa "Carica su GitHub".`);
        } else {
          onShowToast(label);
        }
      } else if (onUpdateActiveProjectFiles) {
        setActiveUndoStack((prev) => [...prev.slice(-maxUndoPrev), prevSnapshot]);
        setActiveSessionLog((prev) => [logEntry, ...prev.slice(0, 14)]);
        onUpdateActiveProjectFiles(nextFiles, label, changedPaths, openPreview);
      }
    },
    [
      activeFiles,
      sourceMode,
      isSelfSourceLoaded,
      externalName,
      onImportAsProject,
      onShowToast,
      onUpdateActiveProjectFiles,
      setActiveSessionLog,
      setActiveUndoStack,
      setExternalFiles,
      setExternalSessionLog,
      setExternalUndoStack,
    ]
  );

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

  const handleDownloadCleanZip = async () => {
    if (activeFiles.length === 0) return;
    setIsExportingZip(true);
    try {
      const blob = await buildProjectZipBlob({ ...project, name: activeName, files: activeFiles });
      triggerFileDownload(blob, `${slugifyStudioName(activeName)}-pulito.zip`, 'application/zip');
      onShowToast('ZIP pulito scaricato!');
    } catch {
      onShowToast('Impossibile creare lo ZIP in questo momento.');
    } finally {
      setIsExportingZip(false);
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
      const { imported, skipped } = await importUploadedFiles(list, (p) => setUploadProgress(p));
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

  const handleLoadSelfSource = async (openInPreview = false) => {
    if (openInPreview) pendingOpenSelfInPreviewRef.current = true;
    if (isLoadingSelfSource) return;
    setIsLoadingSelfSource(true);
    try {
      const res = await fetch('/api/self/source', { cache: 'no-store' });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'Endpoint sorgenti non attivo su questo deploy: aggiorna il repository su GitHub o carica lo ZIP del progetto.'
        );
      }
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
      const msg = err instanceof Error ? err.message : '';
      onShowToast(
        msg && !/unexpected token|not valid json/i.test(msg)
          ? msg
          : 'Lettura sorgenti non disponibile su questo host: carica lo ZIP della repository.'
      );
    } finally {
      setIsLoadingSelfSource(false);
    }
  };

  const handleSelfSourceTap = () => {
    const now = Date.now();
    const delta = now - lastSelfTapRef.current;
    lastSelfTapRef.current = now;
    if (delta >= 40 && delta <= 420) {
      lastSelfTapRef.current = 0;
      if (isSelfSourceLoaded && externalFiles.length > 0 && !isLoadingSelfSource) {
        onImportAsProject(externalName || 'PatchStudio', externalFiles, true);
        return;
      }
      void handleLoadSelfSource(true);
      return;
    }
    if (!isLoadingSelfSource) void handleLoadSelfSource(false);
  };

  const handleUploadButtonTap = () => {
    if (isLoadingUpload) return;
    const now = Date.now();
    const delta = now - lastUploadTapRef.current;
    lastUploadTapRef.current = now;
    if (delta >= 40 && delta <= 420) {
      lastUploadTapRef.current = 0;
      if (uploadPickerTimerRef.current !== null) {
        window.clearTimeout(uploadPickerTimerRef.current);
        uploadPickerTimerRef.current = null;
      }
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
    if (uploadPickerTimerRef.current !== null) window.clearTimeout(uploadPickerTimerRef.current);
    uploadPickerTimerRef.current = window.setTimeout(() => {
      uploadPickerTimerRef.current = null;
      lastUploadTapRef.current = 0;
      fileInputRef.current?.click();
    }, 260);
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

  return {
    fileInputRef,
    isLoadingSelfSource,
    isLoadingUpload,
    uploadProgress,
    isDragging,
    setIsDragging,
    isExportingZip,
    commitStudioFilesChange,
    handleUndoLastStudioChange,
    handleDownloadCleanZip,
    handleSelfSourceTap,
    handleUploadButtonTap,
    handleFileInput,
    handleDrop,
  };
}
