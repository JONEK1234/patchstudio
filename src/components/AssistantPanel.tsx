import {
  AlertCircle,
  ArrowUp,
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
  History,
  Paperclip,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Project, PromptMode } from '../types';
import {
  AI_PROVIDERS,
  AiBridgeProvider,
  GEMINI_SAFE_MSG_CHARS,
  ProjectStackMode,
  PromptChunk,
  buildProtocolInitialPrompt,
  buildTxtAttachmentCompanionMessage,
  buildTxtFilename,
  executeGeminiToolRequests,
  parseGeminiProtocolMessage,
  splitPromptIntoMessages,
} from '../utils/protocolEngine';
import { countLines, estimateTokens } from '../utils/patchEngine';
import { autoSelectRelevantFiles } from '../utils/smartSelect';
import { triggerFileDownload } from '../utils/storage';

interface AssistantPanelProps {
  project: Project;
  attachedError: string;
  onClearAttachedError: () => void;
  onInspectPatch: (
    rawResponse: string,
    userRequest: string,
    mode: PromptMode,
    options?: { autoApply?: boolean; note?: string }
  ) => boolean;
  onOpenLastDiff: (historyId: string) => void;
  onRestoreHistory: (historyId: string, toPrevious: boolean) => void;
  onUploadFiles: (fileList: FileList) => void;
  prefillRequest?: { id: number; text: string; filePaths?: string[] } | null;
  onConsumePrefill?: () => void;
}

interface RelayStep {
  id: string;
  kind: 'sent' | 'tool_reply';
  round: number;
  title: string;
  description: string;
  promptCopied: string;
  chunks: PromptChunk[];
  items?: Array<{ label: string; detail: string; found: boolean }>;
}

interface ActiveBridgeSession {
  id: string;
  requestText: string;
  mode: PromptMode;
  round: number;
  latestPrompt: string;
  steps: RelayStep[];
}

export function AssistantPanel({
  project,
  attachedError,
  onClearAttachedError,
  onInspectPatch,
  onOpenLastDiff,
  onRestoreHistory,
  onUploadFiles,
  prefillRequest,
  onConsumePrefill,
}: AssistantPanelProps) {
  const isEmptyProject = project.files.length === 0;

  const [provider, setProvider] = useState<AiBridgeProvider>('gemini');
  const [stackMode, setStackMode] = useState<ProjectStackMode>('auto');
  const [composerText, setComposerText] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [agentOnlyMap, setAgentOnlyMap] = useState(false);
  const [session, setSession] = useState<ActiveBridgeSession | null>(null);
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [showFilePicker, setShowFilePicker] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [manualFiles, setManualFiles] = useState<string[] | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedParts, setCopiedParts] = useState<Record<string, Set<number>>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const chatScrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const textFiles = useMemo(
    () => project.files.filter((f) => !f.isBinary),
    [project.files]
  );

  const aiInfo = AI_PROVIDERS[provider];

  useEffect(() => {
    setSession(null);
    setExpandedStepId(null);
    setPasteText('');
    setShowPasteBox(false);
    setShowFilePicker(false);
    setPickerSearch('');
    setManualFiles(null);
    setNotice(null);
  }, [project.id]);

  // Accept prefilled prompts sent from Studio Codice or FileExplorer
  useEffect(() => {
    if (!prefillRequest) return;
    setComposerText(prefillRequest.text);
    setShowHistory(false);
    if (prefillRequest.filePaths && prefillRequest.filePaths.length > 0) {
      setAgentOnlyMap(false);
      setManualFiles(prefillRequest.filePaths);
    } else {
      setManualFiles(null);
    }
    setTimeout(() => composerRef.current?.focus(), 60);
    onConsumePrefill?.();
  }, [prefillRequest, onConsumePrefill]);

  useEffect(() => {
    if (!session && !showPasteBox) return;
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [session, session?.steps.length, showPasteBox, project.messages.length]);

  const predictedFiles = useMemo(() => {
    if (isEmptyProject) return [];
    if (agentOnlyMap && !manualFiles) return [];
    if (manualFiles) {
      return manualFiles.filter((p) => textFiles.some((f) => f.path === p));
    }
    if (!composerText.trim() && !attachedError) return [];
    return autoSelectRelevantFiles(`${composerText} ${attachedError}`, project.files);
  }, [isEmptyProject, agentOnlyMap, manualFiles, textFiles, composerText, attachedError, project.files]);

  const hasLargePredictedFile = useMemo(() => {
    if (isEmptyProject || (agentOnlyMap && !manualFiles)) return false;
    return predictedFiles.some((p) => {
      const f = textFiles.find((tf) => tf.path === p);
      return f ? countLines(f.content) > 450 : false;
    });
  }, [isEmptyProject, agentOnlyMap, manualFiles, predictedFiles, textFiles]);

  const predictedTokens = useMemo(() => {
    if (isEmptyProject || (agentOnlyMap && !manualFiles)) return 0;
    return predictedFiles.reduce((sum, p) => {
      const f = textFiles.find((tf) => tf.path === p);
      if (!f) return sum;
      return sum + Math.min(estimateTokens(f.content), countLines(f.content) > 450 ? 1200 : estimateTokens(f.content));
    }, 0);
  }, [isEmptyProject, agentOnlyMap, manualFiles, predictedFiles, textFiles]);

  const pickerFilteredFiles = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return textFiles;
    return textFiles.filter((f) => f.path.toLowerCase().includes(q));
  }, [textFiles, pickerSearch]);

  const copyTextSafely = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  };

  const startBridgeTurn = async (
    rawRequest: string,
    forcedMode?: PromptMode,
    forceOnlyMap?: boolean
  ) => {
    const cleanReq = rawRequest.trim() || (attachedError ? 'Correggi l’errore rilevato' : '');
    if (!cleanReq) return;

    const targetMode: PromptMode = forcedMode ?? (isEmptyProject ? 'full' : 'patch');
    const useOnlyMap =
      targetMode === 'patch' && !isEmptyProject && (forceOnlyMap ?? (agentOnlyMap && !manualFiles));

    const validManual = manualFiles
      ? manualFiles.filter((p) => textFiles.some((f) => f.path === p))
      : null;

    const chosenFiles =
      targetMode === 'full' || useOnlyMap
        ? []
        : validManual && validManual.length > 0
          ? validManual
          : autoSelectRelevantFiles(`${cleanReq} ${attachedError}`, project.files);

    const prompt = buildProtocolInitialPrompt({
      projectName: project.name,
      userRequest: cleanReq,
      files: project.files,
      attachedPaths: chosenFiles,
      mode: targetMode,
      agentOnlyMap: useOnlyMap,
      attachedError: attachedError || undefined,
      targetStack: stackMode,
    });

    const chunks = splitPromptIntoMessages(prompt, GEMINI_SAFE_MSG_CHARS);
    const isMultiPart = chunks.length > 1;
    const textToAutoCopy = isMultiPart ? chunks[0].content : prompt;
    const copied = await copyTextSafely(textToAutoCopy);
    if (!copied) {
      setNotice('Premi "Copia di nuovo" oppure scarica il file .txt da allegare.');
    } else if (isMultiPart) {
      setNotice(null);
    } else {
      setNotice(null);
    }

    const stepId = 'step_' + Date.now();
    if (isMultiPart && copied) {
      setCopiedParts((prev) => ({ ...prev, [stepId]: new Set([1]) }));
    }

    const description = isMultiPart
      ? `Messaggio lungo (~${estimateTokens(prompt).toLocaleString('it-IT')} token): l’ho diviso in ${chunks.length} parti sicure per ${aiInfo.name} (Parte 1 già copiata). In alternativa puoi scaricare un unico file .txt da allegare.`
      : isEmptyProject
        ? `Richiesta tradotta e copiata. Incollala su ${aiInfo.name} per creare l’app.`
        : useOnlyMap
          ? `Ho inviato la mappa completa di ${project.files.length} file: ${aiInfo.name} sceglierà da solo cosa leggere.`
          : chosenFiles.length > 0
            ? `Ho inviato la mappa del progetto + ${chosenFiles.join(', ')}. Se serve altro, ${aiInfo.name} me lo chiederà da solo.`
            : `Messaggio tradotto e copiato per ${aiInfo.name}.`;

    setSession({
      id: 'sess_' + Date.now(),
      requestText: cleanReq,
      mode: targetMode,
      round: 1,
      latestPrompt: prompt,
      steps: [
        {
          id: stepId,
          kind: 'sent',
          round: 1,
          title: isMultiPart
            ? `Diviso in ${chunks.length} parti per ${aiInfo.name}`
            : isEmptyProject
              ? `Messaggio pronto per ${aiInfo.name}`
              : `Ponte attivo · Mappa inviata (${project.files.length} file)`,
          description,
          promptCopied: prompt,
          chunks,
        },
      ],
    });
    setExpandedStepId(null);
    setComposerText('');
    setPasteText('');
    setShowPasteBox(false);
    setShowHistory(false);
  };

  const handleCopyChunk = async (stepId: string, chunk: PromptChunk) => {
    const ok = await copyTextSafely(chunk.content);
    if (ok) {
      const key = `${stepId}_p${chunk.index}`;
      setCopiedId(key);
      setCopiedParts((prev) => {
        const next = new Set(prev[stepId] ?? []);
        next.add(chunk.index);
        return { ...prev, [stepId]: next };
      });
      setTimeout(() => setCopiedId((curr) => (curr === key ? null : curr)), 1800);
      setNotice(null);
    } else {
      setNotice('Copia non riuscita: usa il pulsante "Scarica .txt".');
    }
  };

  const handleDownloadStepTxt = async (step: RelayStep) => {
    const suffix = step.kind === 'tool_reply' ? `risposta-${step.round}` : 'richiesta';
    const filename = buildTxtFilename(project.name, `patchstudio-${suffix}`);
    triggerFileDownload(step.promptCopied, filename, 'text/plain;charset=utf-8');
    const companion = buildTxtAttachmentCompanionMessage(
      aiInfo.name,
      filename,
      session?.requestText || ''
    );
    const ok = await copyTextSafely(companion);
    setCopiedId(`${step.id}_txt`);
    setTimeout(() => setCopiedId((curr) => (curr === `${step.id}_txt` ? null : curr)), 2200);
    setNotice(
      ok
        ? `File "${filename}" scaricato! Allegalo su ${aiInfo.name} e incolla il messaggio breve già copiato.`
        : `File "${filename}" scaricato! Allegalo su ${aiInfo.name}.`
    );
  };

  const handleCopyAgain = async (text: string, id: string) => {
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } else {
      setNotice('Usa Chrome o Edge per la copia automatica negli appunti.');
    }
  };

  const processAiReply = async (text: string) => {
    const reqLabel = session?.requestText || (isEmptyProject ? 'Nuova app' : 'Modifica rapida');
    const targetMode: PromptMode = session?.mode || (isEmptyProject ? 'full' : 'patch');

    const parsed = parseGeminiProtocolMessage(text, project.files);

    // Case 1: Gemini issued READ / SEARCH / MAP commands to explore the project!
    if (parsed.toolRequests.length > 0 && parsed.patchResult.operations.length === 0) {
      const nextRound = (session?.round ?? 1) + 1;
      const executed = executeGeminiToolRequests({
        projectName: project.name,
        originalRequest: reqLabel,
        requests: parsed.toolRequests,
        files: project.files,
        round: nextRound,
      });

      const replyChunks = splitPromptIntoMessages(executed.replyPrompt, GEMINI_SAFE_MSG_CHARS);
      const isReplyMulti = replyChunks.length > 1;
      const copied = await copyTextSafely(isReplyMulti ? replyChunks[0].content : executed.replyPrompt);
      if (!copied) {
        setNotice('Premi "Copia di nuovo" oppure scarica il file .txt da allegare.');
      } else {
        setNotice(null);
      }

      const stepId = 'step_tool_' + Date.now();
      if (isReplyMulti && copied) {
        setCopiedParts((prev) => ({ ...prev, [stepId]: new Set([1]) }));
      }
      const newStep: RelayStep = {
        id: stepId,
        kind: 'tool_reply',
        round: nextRound,
        title: isReplyMulti
          ? `Risposta lunga divisa in ${replyChunks.length} parti`
          : `Ho già risposto a ${aiInfo.name}`,
        description: isReplyMulti
          ? `${executed.humanSummary} Risposta lunga: inviala in ${replyChunks.length} parti (Parte 1 copiata) oppure allega il file .txt.`
          : `${executed.humanSummary} Risposta con il codice reale già copiata: incollala su ${aiInfo.name} e torna qui.`,
        promptCopied: executed.replyPrompt,
        chunks: replyChunks,
        items: executed.items,
      };

      setSession((prev) =>
        prev
          ? {
              ...prev,
              round: nextRound,
              latestPrompt: executed.replyPrompt,
              steps: [...prev.steps, newStep],
            }
          : {
              id: 'sess_' + Date.now(),
              requestText: reqLabel,
              mode: targetMode,
              round: nextRound,
              latestPrompt: executed.replyPrompt,
              steps: [newStep],
            }
      );
      setPasteText('');
      setShowPasteBox(false);
      return true;
    }

    // Case 2: Mixed reply (Gemini applied a patch AND asked to read another file)
    if (parsed.toolRequests.length > 0 && parsed.patchResult.operations.length > 0) {
      const applied = onInspectPatch(text, reqLabel, targetMode, {
        autoApply: true,
        note: parsed.note,
      });
      const nextRound = (session?.round ?? 1) + 1;
      const executed = executeGeminiToolRequests({
        projectName: project.name,
        originalRequest: reqLabel,
        requests: parsed.toolRequests,
        files: project.files,
        round: nextRound,
      });
      const mixChunks = splitPromptIntoMessages(executed.replyPrompt, GEMINI_SAFE_MSG_CHARS);
      const isMixMulti = mixChunks.length > 1;
      await copyTextSafely(isMixMulti ? mixChunks[0].content : executed.replyPrompt);
      const mixStepId = 'step_mix_' + Date.now();
      if (isMixMulti) {
        setCopiedParts((prev) => ({ ...prev, [mixStepId]: new Set([1]) }));
      }

      setSession((prev) =>
        prev
          ? {
              ...prev,
              round: nextRound,
              latestPrompt: executed.replyPrompt,
              steps: [
                ...prev.steps,
                {
                  id: mixStepId,
                  kind: 'tool_reply',
                  round: nextRound,
                  title: applied
                    ? `Modifica applicata + risposta pronta`
                    : `Ho risposto a ${aiInfo.name}`,
                  description: isMixMulti
                    ? `${executed.humanSummary} Risposta lunga: divisa in ${mixChunks.length} parti o scaricabile come .txt.`
                    : `${executed.humanSummary} Risposta copiata: incollala su ${aiInfo.name}.`,
                  promptCopied: executed.replyPrompt,
                  chunks: mixChunks,
                  items: executed.items,
                },
              ],
            }
          : null
      );
      setPasteText('');
      setShowPasteBox(false);
      return applied || true;
    }

    // Case 3: Final code/patch reply! Apply immediately!
    const ok = onInspectPatch(text, reqLabel, targetMode, {
      autoApply: true,
      note: parsed.note,
    });
    if (ok) {
      setSession(null);
      setExpandedStepId(null);
      setPasteText('');
      setShowPasteBox(false);
      setNotice(null);
      return true;
    }

    setShowPasteBox(true);
    setNotice(
      /@@FIND@@/i.test(text)
        ? `Ho riconosciuto un blocco @@FIND@@, ma non ho trovato il file corrispondente nel progetto attivo. Verifica di aver caricato il progetto giusto o chiedi a ${aiInfo.name} di aggiungere "PATCH: percorso/file".`
        : `Non ho trovato comandi o codice validi. Premi "Riprova solo con mappa" o "Chiedi file completi".`
    );
    return false;
  };

  const handlePasteFromClipboard = async () => {
    setNotice(null);
    try {
      const clip = await navigator.clipboard.readText();
      if (clip && clip.trim()) {
        setPasteText(clip);
        await processAiReply(clip);
        return;
      }
    } catch {
      // Browser blocked automatic clipboard read
    }
    setShowPasteBox(true);
  };

  const lastHistory = project.history[project.history.length - 1];

  return (
    <section className="w-full h-full min-h-0 md:w-[325px] lg:w-[395px] xl:w-[425px] md:shrink-0 flex flex-col border-r border-slate-200 dark:border-[#232833] bg-white dark:bg-[#11141A] overflow-hidden">
      {/* Clean header with AI target selector */}
      <div className="h-11 px-3.5 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-[#232833] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
            {isEmptyProject ? 'Nuova app' : 'Ponte AI'}
          </span>
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as AiBridgeProvider)}
            aria-label="Scegli AI"
            className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-[#1A1F29] border border-slate-200 dark:border-[#2B3342] text-slate-700 dark:text-slate-200 focus:outline-none"
          >
            <option value="gemini">Gemini</option>
            <option value="aistudio">AI Studio</option>
            <option value="chatgpt">ChatGPT</option>
            <option value="claude">Claude</option>
          </select>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {lastHistory && !showHistory && (
            <button
              type="button"
              onClick={() => onRestoreHistory(lastHistory.id, true)}
              title="Annulla ultima modifica"
              className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1C212C] transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Annulla</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            title="Cronologia"
            className={`p-1.5 rounded-md transition-colors ${
              showHistory
                ? 'bg-slate-200 dark:bg-[#242B38] text-slate-900 dark:text-white'
                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1C212C]'
            }`}
          >
            <History className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main content */}
      {showHistory ? (
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-2.5">
          <p className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
            Versioni salvate ({project.history.length})
          </p>
          {project.history.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
              Ogni creazione o modifica verrà salvata qui così puoi tornare indietro in un clic.
            </p>
          ) : (
            [...project.history].reverse().map((entry) => (
              <div
                key={entry.id}
                className="p-3 rounded-xl border border-slate-200 dark:border-[#252B37] bg-slate-50 dark:bg-[#161A22] space-y-2"
              >
                <p className="text-xs font-medium text-slate-900 dark:text-white">
                  {entry.label}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                  {new Date(entry.timestamp).toLocaleTimeString('it-IT', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  · {entry.filesChanged.join(', ')}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRestoreHistory(entry.id, true)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-[#222936] border border-slate-200 dark:border-[#303848] text-slate-700 dark:text-slate-200"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Torna prima</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRestoreHistory(entry.id, false)}
                    className="px-2.5 py-1 rounded-md text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                  >
                    Ripristina questa
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div
          ref={chatScrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-5 space-y-4"
        >
          {/* Clear onboarding when empty */}
          {!session && project.messages.length === 0 && (
            <div className="space-y-3 pt-2">
              <div className="space-y-2">
                <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
                  {isEmptyProject ? 'Cosa vuoi creare?' : 'Parla con la tua app'}
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                  {isEmptyProject
                    ? `Scrivi la tua idea qui sotto: preparo io il messaggio per ${aiInfo.name}. Oppure premi la graffetta per caricare file, pagine offline MHTML/MHT o un progetto ZIP.`
                    : `Scrivi qualsiasi richiesta in italiano: PatchStudio invia a ${aiInfo.name} la mappa del progetto e risponde in automatico quando ${aiInfo.name} vuole leggere file o cercare codice.`}
                </p>
              </div>
            </div>
          )}

          {/* Saved applied messages */}
          {project.messages.map((msg) => (
            <div
              key={msg.id}
              className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#161A22] border border-slate-200/80 dark:border-[#232936] space-y-1.5"
            >
              <p className="text-xs font-medium text-slate-800 dark:text-slate-100 leading-relaxed">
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
                          onClick={() => void handleDownloadStepTxt(step)}
                          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                        >
                          {copiedId === `${step.id}_txt` ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {copiedId === `${step.id}_txt`
                              ? 'Scaricato! Allegalo su ' + aiInfo.name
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
                                onClick={() => void handleCopyChunk(step.id, chunk)}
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
                          href={aiInfo.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 min-w-[115px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#232A38] border border-slate-200 dark:border-[#323B4D] text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-[#2A3242] transition-colors"
                        >
                          <span>Apri {aiInfo.name}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>

                        <button
                          type="button"
                          onClick={handlePasteFromClipboard}
                          className="flex-1 min-w-[130px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                        >
                          <ClipboardPaste className="w-3.5 h-3.5" />
                          <span>
                            {isEmptyProject ? 'Incolla e crea' : 'Incolla risposta'}
                          </span>
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => handleCopyAgain(step.promptCopied, step.id)}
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
                            onClick={() => void handleDownloadStepTxt(step)}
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
                onClick={() => {
                  setSession(null);
                  setShowPasteBox(false);
                }}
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
                  Incolla qui la risposta di {aiInfo.name}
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
                    setNotice(`Incolla prima il testo copiato da ${aiInfo.name}.`);
                    return;
                  }
                  void processAiReply(pasteText);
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
                      void startBridgeTurn(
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
                      void startBridgeTurn(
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
      )}

      {/* Pinned composer */}
      <div className="p-3 border-t border-slate-200 dark:border-[#232833] bg-white dark:bg-[#11141A] shrink-0 space-y-2">
        {attachedError && (
          <div className="px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate flex-1">Errore pronto da inviare</span>
            <button
              type="button"
              onClick={onClearAttachedError}
              aria-label="Rimuovi errore"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {!isEmptyProject && (predictedFiles.length > 0 || showFilePicker || manualFiles || agentOnlyMap) && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
              <p className="truncate flex-1">
                {agentOnlyMap && !manualFiles ? (
                  <span>
                    Invio solo mappa ({project.files.length} file): {aiInfo.name} chiede cosa leggere
                  </span>
                ) : (
                  <>
                    {manualFiles ? 'Scelti da te: ' : 'Mappa + file: '}
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      {predictedFiles.length > 0 ? predictedFiles.join(', ') : 'solo mappa'}
                    </span>
                    {predictedTokens > 0 && (
                      <span className="ml-1 opacity-75 tabular-nums">
                        (~{predictedTokens.toLocaleString('it-IT')} tok)
                      </span>
                    )}
                  </>
                )}
              </p>
              <button
                type="button"
                onClick={() => setShowFilePicker((v) => !v)}
                className="shrink-0 font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                {showFilePicker ? 'Chiudi' : 'Cambia'}
              </button>
            </div>
            {hasLargePredictedFile && (
              <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50 text-[11px] text-amber-700 dark:text-amber-300">
                <span className="truncate">File molto grande: invierò l’indice numerato.</span>
                <button
                  type="button"
                  onClick={() => {
                    setAgentOnlyMap(true);
                    setManualFiles(null);
                  }}
                  className="shrink-0 font-semibold underline"
                >
                  Solo mappa
                </button>
              </div>
            )}

            {showFilePicker && (
              <div className="max-h-44 overflow-y-auto overscroll-contain p-2 rounded-xl bg-slate-50 dark:bg-[#161A22] border border-slate-200 dark:border-[#262E3C] space-y-1.5">
                <div className="flex items-center justify-between px-1 text-[10px] text-slate-500 dark:text-slate-400">
                  <span>File allegati ({pickerFilteredFiles.length})</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAgentOnlyMap(true);
                        setManualFiles(null);
                      }}
                      className="text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Solo mappa
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAgentOnlyMap(false);
                        setManualFiles(textFiles.map((f) => f.path));
                      }}
                      className="text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Tutti
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAgentOnlyMap(false);
                        setManualFiles(null);
                      }}
                      className="text-slate-500 dark:text-slate-400 hover:underline"
                    >
                      Auto
                    </button>
                  </div>
                </div>
                {textFiles.length > 6 && (
                  <input
                    type="text"
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    placeholder="Filtra percorso file..."
                    className="w-full px-2 py-1 rounded-md text-[11px] bg-white dark:bg-[#10141C] border border-slate-200 dark:border-[#2A3242] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                  />
                )}
                {pickerFilteredFiles.map((f) => {
                  const activeList = manualFiles ?? predictedFiles;
                  const checked = activeList.includes(f.path);
                  const lineCount = countLines(f.content);
                  return (
                    <label
                      key={f.path}
                      className="flex items-center justify-between gap-2 px-1.5 py-1 rounded-md hover:bg-slate-200/60 dark:hover:bg-[#1F2532] cursor-pointer text-[11px] font-mono text-slate-700 dark:text-slate-200"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setAgentOnlyMap(false);
                            const base = manualFiles ?? predictedFiles;
                            const next = checked
                              ? base.filter((p) => p !== f.path)
                              : [...base, f.path];
                            setManualFiles(next);
                          }}
                          className="rounded accent-blue-600 shrink-0"
                        />
                        <span className="truncate">{f.path}</span>
                      </span>
                      <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                        {lineCount}r
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {!isEmptyProject && !session && !composerText.trim() && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            {(
              [
                ['Bug', 'Controlla eventuali errori, stati incoerenti o problemi di logica e correggili.'],
                ['Modulare', 'Individua i file più grandi e proponi una scomposizione pulita in moduli piccoli senza cambiare il comportamento.'],
                ['Sicurezza', 'Controlla regole database, permessi, chiavi esposte e validazione input, poi proponi le correzioni.'],
                ['Grafica', 'Migliora gerarchia visiva, spaziature, contrasto e leggibilità su dark e light mode.'],
                ['Mobile', 'Verifica layout responsive su smartphone: niente overflow, bottoni comodi e testo leggibile.'],
              ] as const
            ).map(([label, promptText]) => (
              <button
                key={label}
                type="button"
                onClick={() => void startBridgeTurn(promptText, 'patch', true)}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 bg-slate-100 dark:bg-[#181C24] border border-slate-200 dark:border-[#262E3C] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-[#364155] transition-colors"
              >
                {label}
              </button>
            ))}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void startBridgeTurn(composerText);
          }}
          className="relative flex items-end gap-1.5 p-2 rounded-2xl bg-slate-100 dark:bg-[#181C24] border border-slate-200 dark:border-[#28303E] focus-within:border-blue-500 transition-colors"
        >
          <label
            title="Carica file, pagine offline MHTML/MHT, immagini o progetto ZIP"
            aria-label="Carica file"
            className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#232A38] cursor-pointer transition-colors"
          >
            <Paperclip className="w-4 h-4" />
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

          <textarea
            ref={composerRef}
            value={composerText}
            onChange={(e) => setComposerText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void startBridgeTurn(composerText);
              }
            }}
            rows={2}
            placeholder={
              isEmptyProject
                ? 'Es. Crea un mini gioco Isola Fluttuante...'
                : 'Scrivi qualsiasi modifica o problema...'
            }
            className="flex-1 bg-transparent px-1 py-1.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 resize-none focus:outline-none leading-relaxed"
          />

          <button
            type="submit"
            disabled={!composerText.trim() && !attachedError}
            title={`Traduci e prepara per ${aiInfo.name}`}
            aria-label="Invia"
            className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center bg-blue-600 hover:bg-blue-500 disabled:bg-slate-300 dark:disabled:bg-[#2A3140] text-white transition-colors"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
        </form>

        <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
          {!isEmptyProject ? (
            <button
              type="button"
              onClick={() => {
                setAgentOnlyMap((v) => !v);
                setManualFiles(null);
              }}
              className="hover:text-slate-900 dark:hover:text-white transition-colors truncate"
              title="In modalità Solo mappa è Gemini a esplorare e chiedere i file giusti"
            >
              {agentOnlyMap ? `Solo mappa (${aiInfo.name} esplora)` : 'Modalità ponte automatico'}
            </button>
          ) : (
            <label className="flex items-center gap-1.5 min-w-0">
              <span className="shrink-0">Tipo:</span>
              <select
                value={stackMode}
                onChange={(e) => setStackMode(e.target.value as ProjectStackMode)}
                aria-label="Tipo progetto"
                className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-[#1A1F29] border border-slate-200 dark:border-[#2B3342] text-slate-700 dark:text-slate-200 focus:outline-none"
              >
                <option value="auto">HTML/JS rapido</option>
                <option value="react-vite">React + Vite</option>
                <option value="react-pwa-cloud">React + PWA + Cloud</option>
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={handlePasteFromClipboard}
            className="text-blue-600 dark:text-blue-400 hover:underline font-medium shrink-0"
          >
            Incolla risposta
          </button>
        </div>
      </div>
    </section>
  );
}
