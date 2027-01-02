import { History, RotateCcw, Trash2 } from 'lucide-react';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Project, ProjectFile, PromptMode } from '../types';
import {
  AI_PROVIDERS,
  AiBridgeProvider,
  GEMINI_SAFE_MSG_CHARS,
  ProjectStackMode,
  PromptChunk,
  buildProtocolInitialPrompt,
  buildTxtAttachmentCompanionMessage,
  buildTxtFilename,
  parseGeminiProtocolMessage,
  splitPromptIntoMessages,
} from '../utils/protocolEngine';
import { countLines, estimateTokens } from '../utils/patchEngine';
import { autoSelectRelevantFiles } from '../utils/smartSelect';
import { triggerFileDownload } from '../utils/storage';
import { AssistantComposer } from './AssistantComposer';
import { AssistantHistoryView } from './AssistantHistoryView';
import { AssistantThreadView } from './AssistantThreadView';
import { ActiveBridgeSession, RelayStep, buildToolReplyStep, copyTextSafely } from './assistantTypes';

interface AssistantPanelProps {
  project: Project;
  attachedError: string;
  onClearAttachedError: () => void;
  onInspectPatch: (rawResponse: string, userRequest: string, mode: PromptMode, options?: { autoApply?: boolean; note?: string }) => boolean;
  onOpenLastDiff: (historyId: string) => void;
  onRestoreHistory: (historyId: string, toPrevious: boolean) => void;
  onUploadFiles: (fileList: FileList) => void;
  onClearMessages?: () => void;
  prefillRequest?: { id: number; text: string; filePaths?: string[] } | null;
  onConsumePrefill?: () => void;
}

export const AssistantPanel = memo(function AssistantPanel({
  project,
  attachedError,
  onClearAttachedError,
  onInspectPatch,
  onOpenLastDiff,
  onRestoreHistory,
  onUploadFiles,
  onClearMessages,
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

  const textFiles = useMemo(() => project.files.filter((f) => !f.isBinary), [project.files]);

  const textFileMap = useMemo(() => {
    const map = new Map<string, ProjectFile>();
    for (let i = 0; i < textFiles.length; i++) {
      map.set(textFiles[i].path, textFiles[i]);
    }
    return map;
  }, [textFiles]);

  const deferredComposerText = useDeferredValue(composerText);
  const deferredPickerSearch = useDeferredValue(pickerSearch);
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
    if (manualFiles) return manualFiles.filter((p) => textFileMap.has(p));
    if (!deferredComposerText.trim() && !attachedError) return [];
    return autoSelectRelevantFiles(`${deferredComposerText} ${attachedError}`, project.files);
  }, [
    isEmptyProject,
    agentOnlyMap,
    manualFiles,
    textFileMap,
    deferredComposerText,
    attachedError,
    project.files,
  ]);

  const hasLargePredictedFile = useMemo(() => {
    if (isEmptyProject || (agentOnlyMap && !manualFiles)) return false;
    return predictedFiles.some((p) => {
      const f = textFileMap.get(p);
      return f ? countLines(f.content) > 450 : false;
    });
  }, [isEmptyProject, agentOnlyMap, manualFiles, predictedFiles, textFileMap]);

  const predictedTokens = useMemo(() => {
    if (isEmptyProject || (agentOnlyMap && !manualFiles)) return 0;
    return predictedFiles.reduce((sum, p) => {
      const f = textFileMap.get(p);
      if (!f) return sum;
      const est = estimateTokens(f.content);
      return sum + Math.min(est, countLines(f.content) > 450 ? 1200 : est);
    }, 0);
  }, [isEmptyProject, agentOnlyMap, manualFiles, predictedFiles, textFileMap]);

  const pickerFilteredFiles = useMemo(() => {
    const q = deferredPickerSearch.trim().toLowerCase();
    if (!q) return textFiles;
    return textFiles.filter((f) => f.path.toLowerCase().includes(q));
  }, [textFiles, deferredPickerSearch]);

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
    const copied = await copyTextSafely(isMultiPart ? chunks[0].content : prompt);
    setNotice(copied ? null : 'Premi "Copia di nuovo" oppure scarica il file .txt da allegare.');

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

    if (parsed.toolRequests.length > 0) {
      const isMixed = parsed.patchResult.operations.length > 0;
      const applied = isMixed
        ? onInspectPatch(text, reqLabel, targetMode, { autoApply: true, note: parsed.note })
        : false;
      const nextRound = (session?.round ?? 1) + 1;
      const { step, replyPrompt, copied, isMulti } = await buildToolReplyStep({
        project,
        originalRequest: reqLabel,
        requests: parsed.toolRequests,
        round: nextRound,
        aiName: aiInfo.name,
        kind: isMixed ? 'mixed' : 'pure',
        applied,
      });

      if (!isMixed) {
        setNotice(copied ? null : 'Premi "Copia di nuovo" oppure scarica il file .txt da allegare.');
      }
      if (isMulti && copied) {
        setCopiedParts((prev) => ({ ...prev, [step.id]: new Set([1]) }));
      }
      setSession((prev) =>
        prev
          ? { ...prev, round: nextRound, latestPrompt: replyPrompt, steps: [...prev.steps, step] }
          : isMixed
            ? null
            : {
                id: 'sess_' + Date.now(),
                requestText: reqLabel,
                mode: targetMode,
                round: nextRound,
                latestPrompt: replyPrompt,
                steps: [step],
              }
      );
      setPasteText('');
      setShowPasteBox(false);
      return true;
    }

    const combinedNote = [
      parsed.note,
      parsed.nextStep ? `Prossimo passo: ${parsed.nextStep}` : '',
      parsed.cf2Count ? `(${parsed.cf2Count} CF2~ rilevati e preservati)` : '',
    ]
      .filter(Boolean)
      .join(' · ') || undefined;

    const ok = onInspectPatch(text, reqLabel, targetMode, {
      autoApply: true,
      note: combinedNote,
    });
    if (ok) {
      setSession(null);
      setExpandedStepId(null);
      setPasteText('');
      setShowPasteBox(false);
      setNotice(parsed.askUser ? `${aiInfo.name} chiede: ${parsed.askUser}` : null);
      return true;
    }

    if (parsed.askUser) {
      setPasteText('');
      setShowPasteBox(false);
      setNotice(`${aiInfo.name} chiede: ${parsed.askUser}`);
      setComposerText('');
      setTimeout(() => composerRef.current?.focus(), 60);
      return true;
    }

    setShowPasteBox(true);
    setNotice(
      /@@FIND@@/i.test(text)
        ? `Ho riconosciuto un blocco @@FIND@@, ma non ho trovato il file corrispondente nel progetto attivo. Verifica di aver caricato il progetto giusto o chiedi a ${aiInfo.name} di aggiungere "PATCH: percorso/file".`
        : parsed.cf2Count
          ? `Rilevate ${parsed.cf2Count} stringhe CF2~: usa la sezione Pubblica/CF2~ per verificarle o incolla il blocco completo con FILE: o PATCH:.`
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

  const handleCloseSession = useCallback(() => {
    setSession(null);
    setShowPasteBox(false);
  }, []);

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
          {onClearMessages && project.messages.length > 0 && !showHistory && (
            <button type="button" onClick={onClearMessages} title="Pulisci messaggi (i file restano salvi)" aria-label="Pulisci chat" className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-[#1C212C] transition-colors">
              <Trash2 className="w-3.5 h-3.5" />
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
        <AssistantHistoryView history={project.history} onRestoreHistory={onRestoreHistory} />
      ) : (
        <AssistantThreadView
          chatScrollRef={chatScrollRef}
          isEmptyProject={isEmptyProject}
          aiName={aiInfo.name}
          aiUrl={aiInfo.url}
          messages={project.messages}
          session={session}
          expandedStepId={expandedStepId}
          setExpandedStepId={setExpandedStepId}
          showPasteBox={showPasteBox}
          setShowPasteBox={setShowPasteBox}
          pasteText={pasteText}
          setPasteText={setPasteText}
          composerText={composerText}
          copiedId={copiedId}
          copiedParts={copiedParts}
          notice={notice}
          setNotice={setNotice}
          onOpenLastDiff={onOpenLastDiff}
          onRestoreHistory={onRestoreHistory}
          onCopyChunk={(stepId, chunk) => void handleCopyChunk(stepId, chunk)}
          onDownloadStepTxt={(step) => void handleDownloadStepTxt(step)}
          onCopyAgain={(text, id) => void handleCopyAgain(text, id)}
          onPasteFromClipboard={() => void handlePasteFromClipboard()}
          onProcessAiReply={(text) => void processAiReply(text)}
          onStartBridgeTurn={(req, mode, onlyMap) => void startBridgeTurn(req, mode, onlyMap)}
          onCloseSession={handleCloseSession}
        />
      )}

      <AssistantComposer
        composerRef={composerRef}
        isEmptyProject={isEmptyProject}
        totalFilesCount={project.files.length}
        aiName={aiInfo.name}
        hasSession={Boolean(session)}
        attachedError={attachedError}
        onClearAttachedError={onClearAttachedError}
        predictedFiles={predictedFiles}
        predictedTokens={predictedTokens}
        hasLargePredictedFile={hasLargePredictedFile}
        agentOnlyMap={agentOnlyMap}
        setAgentOnlyMap={setAgentOnlyMap}
        manualFiles={manualFiles}
        setManualFiles={setManualFiles}
        showFilePicker={showFilePicker}
        setShowFilePicker={setShowFilePicker}
        pickerSearch={pickerSearch}
        setPickerSearch={setPickerSearch}
        textFiles={textFiles}
        pickerFilteredFiles={pickerFilteredFiles}
        composerText={composerText}
        setComposerText={setComposerText}
        stackMode={stackMode}
        setStackMode={setStackMode}
        onUploadFiles={onUploadFiles}
        onStartBridgeTurn={(req, mode, onlyMap) => void startBridgeTurn(req, mode, onlyMap)}
        onPasteFromClipboard={() => void handlePasteFromClipboard()}
      />
    </section>
  );
});
