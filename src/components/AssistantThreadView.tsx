import {
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  FileSearch,
  FileText,
  GitFork,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { RefObject, memo } from 'react';
import { ChatMessage, PromptMode } from '../types';
import { estimateTokens } from '../utils/patchEngine';
import { PromptChunk } from '../utils/protocolEngine';
import { ActiveBridgeSession, RelayStep } from './assistantTypes';

interface AssistantThreadViewProps {
  chatScrollRef: RefObject<HTMLDivElement | null>;
  isEmptyProject: boolean;
  aiName: string;
  aiUrl: string;
  messages: ChatMessage[];
  session: ActiveBridgeSession | null;
  expandedStepId: string | null;
  setExpandedStepId: (id: string | null) => void;
  showPasteBox: boolean;
  setShowPasteBox: (open: boolean) => void;
  pasteText: string;
  setPasteText: (text: string) => void;
  composerText: string;
  copiedId: string | null;
  copiedParts: Record<string, Set<number>>;
  notice: string | null;
  setNotice: (msg: string | null) => void;
  onOpenLastDiff: (historyId: string) => void;
  onRestoreHistory: (historyId: string, toPrevious: boolean) => void;
  onCopyChunk: (stepId: string, chunk: PromptChunk) => void;
  onDownloadStepTxt: (step: RelayStep) => void;
  onCopyAgain: (text: string, id: string) => void;
  onPasteFromClipboard: () => void;
  onProcessAiReply: (text: string) => void;
  onStartBridgeTurn: (rawRequest: string, forcedMode?: PromptMode, forceOnlyMap?: boolean) => void;
  onCloseSession: () => void;
}

export const AssistantThreadView = memo(function AssistantThreadView({
  chatScrollRef,
  isEmptyProject,
  aiName,
  aiUrl,
  messages,
  session,
  expandedStepId,
  setExpandedStepId,
  showPasteBox,
  setShowPasteBox,
  pasteText,
  setPasteText,
  composerText,
  copiedId,
  copiedParts,
  notice,
  setNotice,
  onOpenLastDiff,
  onRestoreHistory,
  onCopyChunk,
  onDownloadStepTxt,
  onCopyAgain,
  onPasteFromClipboard,
  onProcessAiReply,
  onStartBridgeTurn,
  onCloseSession,
}: AssistantThreadViewProps) {
  return (
    <div
      ref={chatScrollRef}
      className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 sm:px-4 py-4 space-y-3"
    >
      {/* Clear onboarding when empty */}
      {!session && messages.length === 0 && (
        <div className="space-y-3 pt-2">
          <div className="space-y-2">
            <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
              {isEmptyProject ? 'Cosa vuoi creare?' : 'Parla con la tua app'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              {isEmptyProject
                ? `Scrivi la tua idea qui sotto: preparo io il messaggio per ${aiName}. Oppure premi la graffetta per caricare file, pagine offline MHTML/MHT o un progetto ZIP.`
                : `Scrivi qualsiasi richiesta in italiano: PatchStudio invia a ${aiName} la mappa del progetto e risponde in automatico quando ${aiName} vuole leggere file o cercare codice.`}
            </p>
          </div>
        </div>
      )}

      {/* Saved applied messages */}
      {messages.map((msg) => (
        <div
          key={msg.id}
          className="p-3.5 rounded-xl bg-slate-50/90 dark:bg-[#141821] border border-slate-200/80 dark:border-[#202633] space-y-1.5"
        >
          <p className="text-[13px] font-medium text-slate-800 dark:text-slate-100 leading-relaxed">
            {msg.text}
          </p>
          {msg.appliedFiles && msg.appliedFiles.length > 0 && (
            <p className="text-[11px] font-mono text-blue-600 dark:text-blue-400 truncate">
              {msg.appliedFiles.join(' · ')}
            </p>
          )}
          {msg.historyId && (
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onOpenLastDiff(msg.historyId!)}
                className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Vedi modifiche
              </button>
              <button
                type="button"
                onClick={() => onRestoreHistory(msg.historyId!, true)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Annulla</span>
              </button>
            </div>
          )}
        </div>
      ))}

      {/* Live 2-way PatchStudio <-> AI Bridge Thread */}
      {session && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <div className="max-w-[88%] px-4 py-2.5 rounded-2xl rounded-br-md bg-blue-600 text-white text-sm leading-relaxed">
              {session.requestText}
            </div>
          </div>

          {session.steps.map((step, index) => {
            const isLatest = index === session.steps.length - 1;
            const expanded = expandedStepId === step.id;

            return (
              <div
                key={step.id}
                className="p-4 rounded-2xl rounded-bl-md bg-slate-100 dark:bg-[#171C25] border border-slate-200 dark:border-[#262E3C] space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    {step.kind === 'tool_reply' ? (
                      <FileSearch className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    ) : (
                      <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    )}
                    <span>{step.title}</span>
                  </p>
                  <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                    Passo {step.round}
                  </span>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {step.description}
                </p>

                {step.items && step.items.length > 0 && (
                  <div className="space-y-1 pt-0.5">
                    {step.items.map((item, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/80 dark:bg-[#10141D] border border-slate-200/80 dark:border-[#242C3B] text-[11px]"
                      >
                        <span className="flex items-center gap-1.5 font-mono text-slate-800 dark:text-slate-200 truncate">
                          {item.label.startsWith('Cerca') ? (
                            <Search className="w-3 h-3 text-blue-500 shrink-0" />
                          ) : item.label.startsWith('Dipendenze') ? (
                            <GitFork className="w-3 h-3 text-violet-500 shrink-0" />
                          ) : item.label.includes('CF2~') ? (
                            <ShieldCheck className="w-3 h-3 text-emerald-500 shrink-0" />
                          ) : item.label.startsWith('Indice') ? (
                            <FileSearch className="w-3 h-3 text-amber-500 shrink-0" />
                          ) : (
                            <FileSearch className="w-3 h-3 text-emerald-500 shrink-0" />
                          )}
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span
                          className={`shrink-0 tabular-nums ${
                            item.found
                              ? 'text-slate-500 dark:text-slate-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {item.detail}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Smart split / .txt export when prompt is long */}
                {step.chunks.length > 1 && (
                  <div className="p-2.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                      <span className="flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 shrink-0" />
                        <span>Testo lungo: scegli come inviarlo</span>
                      </span>
                      <span className="font-normal opacity-80 tabular-nums">
                        ~{estimateTokens(step.promptCopied).toLocaleString('it-IT')} tok
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDownloadStepTxt(step)}
                      className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                    >
                      {copiedId === `${step.id}_txt` ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {copiedId === `${step.id}_txt`
                          ? 'Scaricato! Allegalo su ' + aiName
                          : 'Scarica file .txt (consigliato)'}
                      </span>
                    </button>

                    <div className="grid grid-cols-2 gap-1.5">
                      {step.chunks.map((chunk) => {
                        const key = `${step.id}_p${chunk.index}`;
                        const isDone = copiedParts[step.id]?.has(chunk.index);
                        const isJustCopied = copiedId === key;
                        return (
                          <button
                            key={chunk.index}
                            type="button"
                            onClick={() => onCopyChunk(step.id, chunk)}
                            className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                              isDone
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                                : 'bg-white dark:bg-[#1A202C] border-amber-200 dark:border-amber-800/70 text-slate-800 dark:text-slate-100 hover:bg-amber-100/70 dark:hover:bg-[#232A38]'
                            }`}
                          >
                            {isJustCopied || isDone ? (
                              <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            ) : (
                              <Copy className="w-3 h-3 shrink-0" />
                            )}
                            <span className="truncate">{chunk.title}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {isLatest && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <a
                      href={aiUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-w-[115px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#232A38] border border-slate-200 dark:border-[#323B4D] text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-[#2A3242] transition-colors"
                    >
                      <span>Apri {aiName}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>

                    <button
                      type="button"
                      onClick={onPasteFromClipboard}
                      className="flex-1 min-w-[130px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                      <span>{isEmptyProject ? 'Incolla e crea' : 'Incolla risposta'}</span>
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onCopyAgain(step.promptCopied, step.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    >
                      {copiedId === step.id ? (
                        <Check className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>
                        {copiedId === step.id
                          ? 'Copiato!'
                          : step.chunks.length > 1
                            ? 'Copia tutto'
                            : 'Copia di nuovo'}
                      </span>
                    </button>

                    {step.chunks.length === 1 && (
                      <button
                        type="button"
                        onClick={() => onDownloadStepTxt(step)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                      >
                        <Download className="w-3 h-3" />
                        <span>Scarica .txt</span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedStepId(expanded ? null : step.id)}
                    className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  >
                    {expanded ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronRight className="w-3 h-3" />
                    )}
                    <span>Messaggio tecnico</span>
                  </button>
                </div>

                {expanded && (
                  <pre className="max-h-40 overflow-auto p-2.5 rounded-lg bg-white dark:bg-[#0D1118] border border-slate-200 dark:border-[#262E3C] text-[10px] font-mono text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-words">
                    {step.promptCopied}
                  </pre>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={onCloseSession}
            className="text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 px-1"
          >
            Chiudi questo scambio
          </button>
        </div>
      )}

      {/* Fallback manual paste box */}
      {showPasteBox && (
        <div className="p-3.5 rounded-2xl border border-blue-500/40 bg-blue-50/40 dark:bg-[#141C2B] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-900 dark:text-white">
              Incolla qui la risposta di {aiName}
            </span>
            <button
              type="button"
              onClick={() => setShowPasteBox(false)}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={5}
            autoFocus
            placeholder="Ctrl+V (o tieni premuto -> Incolla)..."
            className="w-full p-2.5 rounded-xl text-xs font-mono bg-white dark:bg-[#0D1118] border border-slate-200 dark:border-[#2A3344] text-slate-900 dark:text-white resize-none focus:outline-none focus:border-blue-500"
          />
          <button
            type="button"
            onClick={() => {
              if (!pasteText.trim()) {
                setNotice(`Incolla prima il testo copiato da ${aiName}.`);
                return;
              }
              onProcessAiReply(pasteText);
            }}
            className="w-full py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors"
          >
            {isEmptyProject ? 'Crea app adesso' : 'Elabora risposta'}
          </button>
          {!isEmptyProject && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  onStartBridgeTurn(
                    session?.requestText || composerText || 'Analizza il progetto e dimmi cosa cambiare',
                    'patch',
                    true
                  )
                }
                className="py-1.5 rounded-xl text-[11px] font-medium bg-white dark:bg-[#1E2532] border border-slate-200 dark:border-[#303848] text-slate-700 dark:text-slate-200"
              >
                Riprova solo mappa
              </button>
              <button
                type="button"
                onClick={() =>
                  onStartBridgeTurn(
                    session?.requestText || composerText || 'Riscrivi e migliora tutta l’app',
                    'full'
                  )
                }
                className="py-1.5 rounded-xl text-[11px] font-medium bg-white dark:bg-[#1E2532] border border-slate-200 dark:border-[#303848] text-slate-700 dark:text-slate-200"
              >
                Chiedi file completi
              </button>
            </div>
          )}
        </div>
      )}

      {notice && (
        <p className="text-[11px] text-amber-600 dark:text-amber-400 text-center leading-relaxed">
          {notice}
        </p>
      )}
    </div>
  );
});
