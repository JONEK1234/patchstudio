import { Check, Copy, Upload } from 'lucide-react';
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ProjectFile } from '../types';
import { countLines } from '../utils/patchEngine';

interface CodeEditorProps {
  file: ProjectFile | undefined;
  onChangeContent: (path: string, content: string) => void;
  onReplaceBinaryFile?: (path: string, file: File) => void;
}

export const CodeEditor = memo(function CodeEditor({
  file,
  onChangeContent,
  onReplaceBinaryFile,
}: CodeEditorProps) {
  const [copied, setCopied] = useState(false);
  const gutterRef = useRef<HTMLPreElement>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const lineCount = file && !file.isBinary ? Math.max(1, countLines(file.content)) : 0;
  const showGutter = lineCount > 0 && lineCount <= 4000;
  const gutterText = useMemo(() => {
    if (!showGutter) return '';
    const out: string[] = new Array(lineCount);
    for (let i = 0; i < lineCount; i++) out[i] = String(i + 1);
    return out.join('\n');
  }, [showGutter, lineCount]);

  if (!file) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400 bg-white dark:bg-[#0C0E12]">
        Seleziona un file a sinistra per modificarlo.
      </div>
    );
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  if (file.isBinary) {
    return (
      <div className="flex-1 flex flex-col bg-white dark:bg-[#0C0E12] min-w-0">
        <div className="h-10 px-4 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-[#232833] text-xs">
          <span className="font-mono text-slate-700 dark:text-slate-200 truncate">{file.path}</span>
          <span className="text-slate-400 shrink-0">{file.mimeType || 'Immagine'}</span>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-8 gap-4">
          <div className="p-6 rounded-xl bg-slate-100 dark:bg-[#151921] border border-slate-200 dark:border-[#252B37]">
            <img
              src={file.content}
              alt={file.path}
              className="max-w-xs max-h-60 object-contain rounded-lg"
            />
          </div>
          {onReplaceBinaryFile && (
            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white cursor-pointer transition-colors">
              <Upload className="w-3.5 h-3.5" />
              <span>Sostituisci immagine</span>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  if (picked) {
                    onReplaceBinaryFile(file.path, picked);
                  }
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          )}
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
            Asset binario ({file.mimeType || 'immagine'}) pronto per anteprima, export HTML/ZIP e GitHub.
          </p>
        </div>
      </div>
    );
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = file.content.slice(0, start) + '  ' + file.content.slice(end);
      onChangeContent(file.path, next);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      });
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-white dark:bg-[#0C0E12] min-w-0">
      <div className="h-10 px-4 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-[#232833]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-mono font-medium text-slate-800 dark:text-slate-100 truncate">
            {file.path}
          </span>
          <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
            {lineCount.toLocaleString('it-IT')} righe
          </span>
        </div>

        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A1F29] transition-colors whitespace-nowrap shrink-0"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copiato' : 'Copia file'}</span>
        </button>
      </div>

      <div className="flex-1 flex overflow-hidden relative">
        {showGutter && (
          <pre
            ref={gutterRef}
            aria-hidden="true"
            className="w-12 shrink-0 m-0 py-3 pr-2.5 text-right select-none overflow-hidden bg-slate-50/80 dark:bg-[#0E1117] border-r border-slate-200/80 dark:border-[#1D222C] text-[12px] leading-6 font-mono tabular-nums text-slate-400 dark:text-slate-600"
          >
            {gutterText}
          </pre>
        )}

        <textarea
          value={file.content}
          onChange={(e) => onChangeContent(file.path, e.target.value)}
          onKeyDown={handleKeyDown}
          onScroll={(e) => {
            if (gutterRef.current) {
              gutterRef.current.scrollTop = e.currentTarget.scrollTop;
            }
          }}
          spellCheck={false}
          aria-label={`Editor codice per ${file.path}`}
          className="flex-1 w-full h-full py-3 px-4 bg-white dark:bg-[#0C0E12] text-slate-800 dark:text-[#E2E8F0] text-[13px] leading-6 code-surface resize-none focus:outline-none overflow-auto whitespace-pre"
        />
      </div>
    </div>
  );
});
