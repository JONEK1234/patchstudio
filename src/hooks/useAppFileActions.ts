import { useCallback } from 'react';
import {
  PatchHistoryEntry,
  PatchPreviewItem,
  Project,
  ProjectFile,
  PromptMode,
} from '../types';
import {
  MAX_IMAGE_UPLOAD_BYTES,
  appendBoundedHistory,
  buildHistoryDiffPreviewItems,
  sortProjectFiles,
} from '../utils/appHelpers';
import { applyPatchItems, buildPatchPreview, parsePatchResponse } from '../utils/patchEngine';
import { buildPatchRetryPrompt } from '../utils/protocolEngine';
import { UploadProgress, importUploadedFiles } from '../utils/smartSelect';
import {
  VisualImageEditPayload,
  VisualTextEditPayload,
  applyVisualImageEdit,
  applyVisualTextEdit,
} from '../utils/visualEditEngine';

interface PendingPatchState {
  items: PatchPreviewItem[];
  warnings: string[];
  label: string;
  mode: PromptMode;
  readOnly?: boolean;
  title?: string;
}

interface UseAppFileActionsArgs {
  activeProject: Project;
  selectedFilePath: string;
  setSelectedFilePath: (path: string) => void;
  setMobilePane: (pane: 'chat' | 'preview' | 'code') => void;
  pendingPatch: PendingPatchState | null;
  setPendingPatch: (next: PendingPatchState | null) => void;
  setAttachedError: (err: string) => void;
  setConsoleLogs: (logs: []) => void;
  setPreviewRefreshKey: (fn: (k: number) => number) => void;
  setUploadProgress: (p: UploadProgress | null) => void;
  setPrefillBridge: (req: { id: number; text: string; filePaths?: string[] } | null) => void;
  setFullscreenState: (state: { open: boolean; overrideHtml: string | null; overrideFiles: ProjectFile[] | null; overrideTitle: string | null }) => void;
  updateActiveProject: (updater: (project: Project) => Project) => void;
  showToast: (msg: string) => void;
}

export function useAppFileActions({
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
}: UseAppFileActionsArgs) {
  const handleChangeFileContent = (path: string, content: string) => {
    updateActiveProject((proj) => ({
      ...proj,
      files: proj.files.map((f) => (f.path === path ? { ...f, content, updatedAt: Date.now() } : f)),
    }));
  };

  const handleVisualTextEdit = useCallback(
    (payload: VisualTextEditPayload) => {
      const result = applyVisualTextEdit(activeProject.files, payload, selectedFilePath);
      if (!result.ok) {
        showToast(result.message);
        return;
      }
      const previousSnapshot = activeProject.files;
      const historyEntry: PatchHistoryEntry = {
        id: 'hist_vtext_' + Date.now(),
        timestamp: Date.now(),
        label: `Testo: "${payload.oldText.trim().slice(0, 22)}" → "${payload.newText.trim().slice(0, 22)}"`,
        summary: `Modifica visiva in ${result.changedPaths.join(', ')}`,
        filesChanged: result.changedPaths,
        snapshot: result.nextFiles,
        previousSnapshot,
      };
      updateActiveProject((proj) => ({
        ...proj,
        files: result.nextFiles,
        history: appendBoundedHistory(proj.history, historyEntry, result.nextFiles),
      }));
      showToast(result.message);
    },
    [activeProject.files, selectedFilePath, showToast, updateActiveProject]
  );

  const handleVisualImageReplace = useCallback(
    (payload: VisualImageEditPayload, file: File) => {
      if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
        showToast('Immagine troppo grande (max 6 MB) per evitare blocchi su telefono.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        const result = applyVisualImageEdit(
          activeProject.files,
          payload,
          dataUrl,
          file.name,
          file.type || 'image/png',
          file.size
        );
        if (!result.ok) {
          showToast(result.message);
          return;
        }
        const historyEntry: PatchHistoryEntry = {
          id: 'hist_vimg_' + Date.now(),
          timestamp: Date.now(),
          label: `Immagine sostituita (${file.name})`,
          summary: `Modifica visiva in ${result.changedPaths[0]}`,
          filesChanged: result.changedPaths,
          snapshot: result.nextFiles,
          previousSnapshot: activeProject.files,
        };
        updateActiveProject((proj) => ({
          ...proj,
          files: result.nextFiles,
          history: appendBoundedHistory(proj.history, historyEntry, result.nextFiles),
        }));
        showToast(result.message);
      };
      reader.readAsDataURL(file);
    },
    [activeProject.files, showToast, updateActiveProject]
  );

  const handleReplaceBinaryFile = useCallback(
    (path: string, file: File) => {
      if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
        showToast('Immagine troppo grande (max 6 MB) per evitare blocchi su telefono.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        const now = Date.now();
        const nextFiles = activeProject.files.map((f) =>
          f.path === path
            ? {
                ...f,
                content: dataUrl,
                isBinary: true,
                mimeType: file.type || f.mimeType || 'image/png',
                sizeBytes: file.size,
                updatedAt: now,
              }
            : f
        );
        const historyEntry: PatchHistoryEntry = {
          id: 'hist_bin_' + now,
          timestamp: now,
          label: `Sostituita immagine ${path}`,
          summary: file.name,
          filesChanged: [path],
          snapshot: nextFiles,
          previousSnapshot: activeProject.files,
        };
        updateActiveProject((proj) => ({
          ...proj,
          files: nextFiles,
          history: appendBoundedHistory(proj.history, historyEntry, nextFiles),
        }));
        setPreviewRefreshKey((k) => k + 1);
        showToast(`Immagine aggiornata in ${path}`);
      };
      reader.readAsDataURL(file);
    },
    [activeProject.files, setPreviewRefreshKey, showToast, updateActiveProject]
  );

  const handleCreateFile = (path: string) => {
    const defaultContent = path.endsWith('.css')
      ? `/* ${path} */\n`
      : path.endsWith('.js') || path.endsWith('.mjs')
        ? `// ${path}\n`
        : path.endsWith('.json')
          ? `{\n  \n}\n`
          : '';
    updateActiveProject((proj) => ({
      ...proj,
      files: sortProjectFiles([...proj.files, { path, content: defaultContent, updatedAt: Date.now() }]),
    }));
    setSelectedFilePath(path);
    showToast(`Creato ${path}`);
  };

  const handleRenameFile = (oldPath: string, newPath: string) => {
    updateActiveProject((proj) => ({
      ...proj,
      files: proj.files.map((f) => (f.path === oldPath ? { ...f, path: newPath, updatedAt: Date.now() } : f)),
    }));
    if (selectedFilePath === oldPath) setSelectedFilePath(newPath);
    showToast(`Rinominato in ${newPath}`);
  };

  const handleDeleteFile = (path: string) => {
    updateActiveProject((proj) => ({ ...proj, files: proj.files.filter((f) => f.path !== path) }));
    if (selectedFilePath === path) setSelectedFilePath('index.html');
    showToast(`Eliminato ${path}`);
  };

  const commitPatchItems = useCallback(
    (itemsToApply: PatchPreviewItem[], label: string, mode: PromptMode, note?: string) => {
      const wasEmpty = activeProject.files.length === 0;
      const { nextFiles, changedPaths } = applyPatchItems(activeProject.files, itemsToApply);
      if (changedPaths.length === 0) {
        showToast('Nessuna modifica applicata.');
        setPendingPatch(null);
        return;
      }
      const historyEntry: PatchHistoryEntry = {
        id: 'hist_' + Date.now(),
        timestamp: Date.now(),
        label: note ? note.slice(0, 70) : label,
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
            id: 'msg_' + Date.now(),
            role: 'assistant',
            text:
              note && note.trim()
                ? note.trim()
                : wasEmpty
                  ? `Creata app "${label}" (${changedPaths.length} file).`
                  : `Applicata modifica "${label}" (${changedPaths.length} file).`,
            timestamp: Date.now(),
            appliedFiles: changedPaths,
            historyId: historyEntry.id,
            mode,
          },
        ],
      }));
      if (changedPaths.length > 0 && nextFiles.some((f) => f.path === changedPaths[0])) {
        setSelectedFilePath(changedPaths.includes('index.html') ? 'index.html' : changedPaths[0]);
      }
      if (wasEmpty || mode === 'full') setMobilePane('preview');
      setPendingPatch(null);
      setAttachedError('');
      setConsoleLogs([]);
      setPreviewRefreshKey((k) => k + 1);
      const fileHint = changedPaths.length <= 2 ? ` (${changedPaths.join(', ')})` : '';
      showToast(
        wasEmpty
          ? `App creata con ${changedPaths.length} file!`
          : `Modifica applicata a ${changedPaths.length} file${fileHint}.`
      );
    },
    [
      activeProject.files,
      setAttachedError,
      setConsoleLogs,
      setMobilePane,
      setPendingPatch,
      setPreviewRefreshKey,
      setSelectedFilePath,
      showToast,
      updateActiveProject,
    ]
  );

  const handleInspectPatch = (
    rawResponse: string,
    userRequest: string,
    mode: PromptMode,
    options?: { autoApply?: boolean; note?: string }
  ): boolean => {
    const parsed = parsePatchResponse(rawResponse, activeProject.files);
    if (parsed.operations.length === 0) {
      showToast(parsed.warnings[0] || 'Risposta non riconosciuta.');
      return false;
    }
    const items = buildPatchPreview(parsed.operations, activeProject.files);
    const label =
      userRequest.trim().slice(0, 60) || (mode === 'full' ? 'Generazione progetto' : 'Patch chirurgica');
    const allOk = items.length > 0 && items.every((item) => item.status === 'ok');
    const isNoOp =
      allOk &&
      items.every((item) => item.operation.type !== 'delete' && item.additions === 0 && item.deletions === 0);
    if (isNoOp) {
      showToast('Nessun cambiamento reale: il codice era già identico nel progetto.');
      setPendingPatch(null);
      return false;
    }
    if (options?.autoApply && allOk) {
      commitPatchItems(items, label, mode, options.note);
      return true;
    }
    setPendingPatch({ items, warnings: parsed.warnings, label, mode, readOnly: false });
    return true;
  };

  const handleApplyPatch = (selectedIds: string[]) => {
    if (!pendingPatch || pendingPatch.readOnly) return;
    const toApply = pendingPatch.items.filter((i) => selectedIds.includes(i.id));
    if (toApply.length > 0) commitPatchItems(toApply, pendingPatch.label, pendingPatch.mode);
  };

  const handleOpenLastDiff = (historyId: string) => {
    const entry = activeProject.history.find((h) => h.id === historyId);
    if (!entry) return;
    setPendingPatch({
      items: buildHistoryDiffPreviewItems(entry),
      warnings: [],
      label: entry.label,
      mode: 'patch',
      readOnly: true,
      title: `Modifiche: ${entry.label}`,
    });
  };

  const handleUploadFiles = useCallback(
    async (fileList: FileList) => {
      if (!fileList || fileList.length === 0) return;
      setUploadProgress({
        stage: 'reading',
        current: 0,
        total: fileList.length,
        currentFile: fileList[0]?.name || 'file',
      });
      let imported: ProjectFile[] = [];
      let skipped: string[] = [];
      let summary: string | undefined;
      try {
        const result = await importUploadedFiles(fileList, (p) => setUploadProgress(p));
        imported = result.imported;
        skipped = result.skipped;
        summary = result.summary;
      } catch {
        setUploadProgress(null);
        showToast('Errore durante la lettura dei file caricati.');
        return;
      } finally {
        setUploadProgress(null);
      }
      if (imported.length === 0) {
        showToast(
          skipped.length > 0
            ? `Nessun file compatibile (${skipped.slice(0, 2).join(', ')}).`
            : 'Nessun file caricato.'
        );
        return;
      }
      const fileMap = new Map(activeProject.files.map((f) => [f.path, f]));
      const changedPaths: string[] = [];
      for (const file of imported) {
        fileMap.set(file.path, file);
        if (!changedPaths.includes(file.path)) changedPaths.push(file.path);
      }
      const nextFiles = sortProjectFiles(Array.from(fileMap.values()));
      const historyEntry: PatchHistoryEntry = {
        id: 'hist_upload_' + Date.now(),
        timestamp: Date.now(),
        label: changedPaths.length === 1 ? `Caricato ${changedPaths[0]}` : `Caricati ${changedPaths.length} file`,
        summary: `${changedPaths.length} file importati`,
        filesChanged: changedPaths,
        snapshot: nextFiles,
        previousSnapshot: activeProject.files,
      };
      const uploadMsgText =
        changedPaths.length === 1
          ? `Importato "${changedPaths[0]}". Ora puoi chiedermi cosa cambiare.`
          : `Importati ${changedPaths.length} file. Ora puoi chiedermi cosa cambiare.`;
      updateActiveProject((proj) => {
        const lastMsg = proj.messages[proj.messages.length - 1];
        const nextMessages =
          lastMsg && lastMsg.role === 'system' && lastMsg.text === uploadMsgText
            ? [...proj.messages.slice(0, -1), { ...lastMsg, timestamp: Date.now(), appliedFiles: changedPaths, historyId: historyEntry.id }]
            : [...proj.messages.slice(-29), { id: 'msg_upload_' + Date.now(), role: 'system' as const, text: uploadMsgText, timestamp: Date.now(), appliedFiles: changedPaths, historyId: historyEntry.id }];
        return {
          ...proj,
          files: nextFiles,
          history: appendBoundedHistory(proj.history, historyEntry, nextFiles),
          messages: nextMessages,
        };
      });
      setSelectedFilePath(
        nextFiles.some((f) => f.path === 'index.html')
          ? 'index.html'
          : changedPaths[0] || nextFiles[0]?.path || 'index.html'
      );
      setConsoleLogs([]);
      setPreviewRefreshKey((k) => k + 1);
      setMobilePane('preview');
      showToast(
        summary
          ? skipped.length > 0
            ? `${summary} (${skipped.length} saltati).`
            : summary
          : skipped.length > 0
            ? `Caricati ${changedPaths.length} file (${skipped.length} saltati).`
            : `Caricati ${changedPaths.length} file!`
      );
    },
    [activeProject.files, setConsoleLogs, setMobilePane, setPreviewRefreshKey, setSelectedFilePath, setUploadProgress, showToast, updateActiveProject]
  );

  const handleOpenHtmlFilesFullscreen = useCallback(
    async (fileList: FileList) => {
      if (!fileList || fileList.length === 0) return;
      const pickedName = fileList[0]?.name || 'pagina.html';
      setUploadProgress({ stage: 'reading', current: 0, total: fileList.length, currentFile: pickedName });
      try {
        const result = await importUploadedFiles(fileList, (p) => setUploadProgress(p));
        if (result.imported.length === 0) {
          showToast('Nessun file HTML/MHTML/ZIP compatibile trovato.');
          return;
        }
        setFullscreenState({
          open: true,
          overrideHtml: null,
          overrideFiles: result.imported,
          overrideTitle: pickedName.replace(/\.(html?|mhtml?|zip)$/i, '') || 'Pagina HTML',
        });
      } catch {
        showToast('Impossibile aprire il file HTML selezionato.');
      } finally {
        setUploadProgress(null);
      }
    },
    [setFullscreenState, setUploadProgress, showToast]
  );

  const handleCopyRetryPrompt = useCallback(
    async (item: PatchPreviewItem) => {
      const retryPrompt = buildPatchRetryPrompt({
        projectName: activeProject.name,
        filePath: item.operation.path,
        errorMessage: item.errorMessage,
        files: activeProject.files,
        attemptedFind: item.operation.blocks?.[0]?.search,
      });
      try {
        await navigator.clipboard.writeText(retryPrompt);
        showToast('Righe reali copiate! Incollale nell’AI per riprovare.');
      } catch {
        setPrefillBridge({
          id: Date.now(),
          text: `Correggi la modifica su ${item.operation.path}: ${item.errorMessage || ''}`,
          filePaths: [item.operation.path],
        });
        showToast('Copia manuale richiesta: file allegato in Ponte AI.');
      }
    },
    [activeProject.files, activeProject.name, setPrefillBridge, showToast]
  );

  return {
    handleChangeFileContent,
    handleVisualTextEdit,
    handleVisualImageReplace,
    handleReplaceBinaryFile,
    handleCreateFile,
    handleRenameFile,
    handleDeleteFile,
    handleInspectPatch,
    handleApplyPatch,
    handleOpenLastDiff,
    handleUploadFiles,
    handleOpenHtmlFilesFullscreen,
    handleCopyRetryPrompt,
  };
}
