import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileJson,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Pencil,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import React, { memo, useDeferredValue, useMemo, useState } from 'react';
import { ProjectFile } from '../types';
import { countLines, sanitizeFilePath } from '../utils/patchEngine';

interface FileExplorerProps {
  files: ProjectFile[];
  selectedPath: string;
  onSelectFile: (path: string) => void;
  onCreateFile: (path: string) => void;
  onRenameFile: (oldPath: string, newPath: string) => void;
  onDeleteFile: (path: string) => void;
  onUploadFiles: (fileList: FileList) => void;
  onAskAiForFile?: (path: string) => void;
}

function getFileIcon(file: ProjectFile) {
  if (file.isBinary) return <ImageIcon className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
  const lower = file.path.toLowerCase();
  if (lower.endsWith('.json')) return <FileJson className="w-3.5 h-3.5 text-yellow-500 shrink-0" />;
  if (lower.endsWith('.rules')) return <Shield className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
  if (lower.endsWith('.tsx') || lower.endsWith('.jsx')) {
    return <FileCode2 className="w-3.5 h-3.5 text-cyan-500 shrink-0" />;
  }
  if (lower.endsWith('.ts') || lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return <FileCode2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />;
  }
  if (lower.endsWith('.css') || lower.endsWith('.scss')) {
    return <FileCode2 className="w-3.5 h-3.5 text-violet-400 shrink-0" />;
  }
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    return <FileCode2 className="w-3.5 h-3.5 text-orange-400 shrink-0" />;
  }
  return <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
}

function getDirName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function getBaseName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

export const FileExplorer = memo(function FileExplorer({
  files,
  selectedPath,
  onSelectFile,
  onCreateFile,
  onRenameFile,
  onDeleteFile,
  onUploadFiles,
  onAskAiForFile,
}: FileExplorerProps) {
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const filteredFiles = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return files.map((file) => ({ file, hits: 0 }));

    const result: Array<{ file: ProjectFile; hits: number }> = [];
    for (const file of files) {
      const nameMatch = file.path.toLowerCase().includes(q);
      let hits = 0;
      if (!file.isBinary) {
        const lower = file.content.toLowerCase();
        let idx = lower.indexOf(q);
        while (idx !== -1) {
          hits++;
          if (hits >= 99) break;
          idx = lower.indexOf(q, idx + q.length);
        }
      }
      if (nameMatch || hits > 0) {
        result.push({ file, hits });
      }
    }
    return result;
  }, [files, deferredSearch]);

  const useFolderGrouping = files.length > 8 && !deferredSearch.trim();

  const groupedDirs = useMemo(() => {
    if (!useFolderGrouping) return [];
    const map = new Map<string, Array<{ file: ProjectFile; hits: number }>>();
    for (const item of filteredFiles) {
      const dir = getDirName(item.file.path);
      const list = map.get(dir) || [];
      list.push(item);
      map.set(dir, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => {
      if (a === '' && b !== '') return -1;
      if (b === '' && a !== '') return 1;
      return a.localeCompare(b);
    });
  }, [filteredFiles, useFolderGrouping]);

  const toggleDir = (dir: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    });
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizeFilePath(newPath);
    if (!clean) {
      setError('Nome file non valido');
      return;
    }
    if (files.some((f) => f.path === clean)) {
      setError('Esiste già');
      return;
    }
    onCreateFile(clean);
    setNewPath('');
    setCreating(false);
    setError(null);
  };

  const handleRenameSubmit = (e: React.FormEvent, oldPath: string) => {
    e.preventDefault();
    const clean = sanitizeFilePath(renameValue);
    if (!clean) {
      setError('Nome non valido');
      return;
    }
    if (clean !== oldPath && files.some((f) => f.path === clean)) {
      setError('Esiste già');
      return;
    }
    if (clean !== oldPath) {
      onRenameFile(oldPath, clean);
    }
    setRenamingPath(null);
    setError(null);
  };

  const renderFileRow = (file: ProjectFile, hits: number, showBaseOnly: boolean) => {
    const active = file.path === selectedPath;
    const isRenaming = renamingPath === file.path;

    if (isRenaming) {
      return (
        <form
          key={file.path}
          onSubmit={(e) => handleRenameSubmit(e, file.path)}
          className="p-1"
        >
          <input
            type="text"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={() => setRenamingPath(null)}
            autoFocus
            className="w-full px-2 py-1 text-xs rounded bg-white dark:bg-[#171B23] border border-blue-500 text-slate-900 dark:text-white focus:outline-none"
          />
        </form>
      );
    }

    return (
      <div
        key={file.path}
        title={file.path}
        className={`cv-auto group flex items-center justify-between gap-1 px-2 py-1.5 rounded-md cursor-pointer transition-colors ${
          active
            ? 'bg-blue-50 dark:bg-[#1C2536] text-blue-700 dark:text-blue-300'
            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-[#181C24]'
        }`}
        onClick={() => onSelectFile(file.path)}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {getFileIcon(file)}
          <span className="text-xs font-mono truncate">
            {showBaseOnly ? getBaseName(file.path) : file.path}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {hits > 0 ? (
            <span className="text-[10px] font-mono tabular-nums text-blue-600 dark:text-blue-400 group-hover:hidden">
              {hits}×
            </span>
          ) : (
            !file.isBinary && (
              <span className="text-[10px] tabular-nums text-slate-400 group-hover:hidden">
                {countLines(file.content)}
              </span>
            )
          )}
          <div className="hidden group-hover:flex items-center gap-0.5">
            {onAskAiForFile && !file.isBinary && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAskAiForFile(file.path);
                }}
                title="Chiedi modifica all’AI"
                className="p-0.5 rounded hover:bg-blue-500/20 text-slate-500 hover:text-blue-500"
              >
                <Sparkles className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRenamingPath(file.path);
                setRenameValue(file.path);
              }}
              title="Rinomina"
              className="p-0.5 rounded hover:bg-slate-300/60 dark:hover:bg-[#2A3140] text-slate-500 dark:text-slate-400"
            >
              <Pencil className="w-3 h-3" />
            </button>
            {file.path !== 'index.html' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteFile(file.path);
                }}
                title="Elimina file"
                className="p-0.5 rounded hover:bg-rose-500/20 text-slate-500 hover:text-rose-500"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <aside className="w-56 shrink-0 flex flex-col border-r border-slate-200 dark:border-[#232833] bg-slate-50/70 dark:bg-[#0F1218]">
      <div className="h-10 px-3 flex items-center justify-between border-b border-slate-200 dark:border-[#232833]">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
          File ({files.length})
        </span>
        <div className="flex items-center gap-0.5">
          <label
            title="Carica file, pagine offline MHTML/MHT o progetto ZIP"
            className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#1E232D] cursor-pointer transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            <input
              type="file"
              multiple
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onUploadFiles(e.target.files);
                }
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
          <button
            type="button"
            onClick={() => {
              setCreating((v) => !v);
              setError(null);
            }}
            title="Nuovo file"
            className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#1E232D] transition-colors"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {creating && (
        <form onSubmit={handleCreateSubmit} className="p-2 border-b border-slate-200 dark:border-[#232833]">
          <input
            type="text"
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            placeholder="es. src/utils.ts"
            autoFocus
            className="w-full px-2 py-1 text-xs rounded bg-white dark:bg-[#171B23] border border-slate-300 dark:border-[#2C3341] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
          />
          {error && <p className="mt-1 text-[11px] text-rose-500">{error}</p>}
          <div className="mt-1.5 flex items-center gap-1.5">
            <button
              type="submit"
              className="flex-1 py-1 text-[11px] font-medium rounded bg-blue-600 text-white hover:bg-blue-500"
            >
              Crea
            </button>
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                setError(null);
              }}
              className="flex-1 py-1 text-[11px] font-medium rounded bg-slate-200 dark:bg-[#232834] text-slate-700 dark:text-slate-300"
            >
              Annulla
            </button>
          </div>
        </form>
      )}

      {files.length > 0 && (
        <div className="px-2 py-1.5 border-b border-slate-200 dark:border-[#232833]">
          <div className="relative flex items-center">
            <Search className="w-3 h-3 text-slate-400 absolute left-2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cerca file o codice..."
              className="w-full pl-6 pr-6 py-1 rounded text-[11px] bg-white dark:bg-[#161A22] border border-slate-200 dark:border-[#262D3A] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Svuota ricerca"
                className="absolute right-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
        {filteredFiles.length === 0 && searchQuery.trim() ? (
          <p className="px-2 py-6 text-center text-[11px] text-slate-400">
            Nessun risultato per &ldquo;{searchQuery}&rdquo;
          </p>
        ) : null}

        {useFolderGrouping
          ? groupedDirs.map(([dir, items]) => {
              const isRoot = dir === '';
              const hasActive = items.some((i) => i.file.path === selectedPath);
              const isCollapsed = !isRoot && collapsedDirs.has(dir) && !hasActive;

              if (isRoot) {
                return (
                  <div key="__root__" className="space-y-0.5 pb-1">
                    {items.map(({ file, hits }) => renderFileRow(file, hits, false))}
                  </div>
                );
              }

              return (
                <div key={dir} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleDir(dir)}
                    className="w-full flex items-center justify-between gap-1.5 px-1.5 py-1 rounded-md text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-[#171C25] transition-colors"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {isCollapsed ? (
                        <ChevronRight className="w-3 h-3 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3 h-3 shrink-0" />
                      )}
                      {isCollapsed ? (
                        <Folder className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <FolderOpen className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      )}
                      <span className="truncate font-mono">{dir}</span>
                    </span>
                    <span className="text-[10px] tabular-nums opacity-70 shrink-0">
                      {items.length}
                    </span>
                  </button>
                  {!isCollapsed && (
                    <div className="pl-3 space-y-0.5">
                      {items.map(({ file, hits }) => renderFileRow(file, hits, true))}
                    </div>
                  )}
                </div>
              );
            })
          : filteredFiles.map(({ file, hits }) => renderFileRow(file, hits, false))}
      </div>
    </aside>
  );
});
