import { Project, PromptMode } from '../types';
import {
  GEMINI_SAFE_MSG_CHARS,
  GeminiToolRequest,
  PromptChunk,
  executeGeminiToolRequests,
  splitPromptIntoMessages,
} from '../utils/protocolEngine';

export interface RelayStep {
  id: string;
  kind: 'sent' | 'tool_reply';
  round: number;
  title: string;
  description: string;
  promptCopied: string;
  chunks: PromptChunk[];
  items?: Array<{ label: string; detail: string; found: boolean }>;
}

export interface ActiveBridgeSession {
  id: string;
  requestText: string;
  mode: PromptMode;
  round: number;
  latestPrompt: string;
  steps: RelayStep[];
}

export async function copyTextWithStatus(
  text: string
): Promise<'ok' | 'manual'> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return 'ok';
    }
  } catch {
    // fallback below for iOS Safari / embedded WebViews
  }
  try {
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.top = '0';
    helper.style.left = '0';
    helper.style.opacity = '0.01';
    document.body.appendChild(helper);
    helper.focus();
    helper.select();
    helper.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(helper);
    return ok ? 'ok' : 'manual';
  } catch {
    return 'manual';
  }
}

export async function copyTextSafely(text: string): Promise<boolean> {
  return (await copyTextWithStatus(text)) === 'ok';
}

export interface BuildToolReplyStepArgs {
  project: Project;
  originalRequest: string;
  requests: GeminiToolRequest[];
  round: number;
  aiName: string;
  kind: 'pure' | 'mixed';
  applied?: boolean;
}

export async function buildToolReplyStep({
  project,
  originalRequest,
  requests,
  round,
  aiName,
  kind,
  applied,
}: BuildToolReplyStepArgs): Promise<{
  step: RelayStep;
  replyPrompt: string;
  copied: boolean;
  isMulti: boolean;
}> {
  const executed = executeGeminiToolRequests({
    projectName: project.name,
    originalRequest,
    requests,
    files: project.files,
    round,
  });

  const chunks = splitPromptIntoMessages(executed.replyPrompt, GEMINI_SAFE_MSG_CHARS);
  const isMulti = chunks.length > 1;
  const copied = await copyTextSafely(isMulti ? chunks[0].content : executed.replyPrompt);
  const prefix = kind === 'mixed' ? 'step_mix_' : 'step_tool_';

  const title =
    kind === 'mixed'
      ? applied
        ? 'Modifica applicata + risposta pronta'
        : `Ho risposto a ${aiName}`
      : isMulti
        ? `Risposta lunga divisa in ${chunks.length} parti`
        : `Ho già risposto a ${aiName}`;

  const securityNote =
    executed.redactedSecretsCount && executed.redactedSecretsCount > 0
      ? ` (Protetti ${executed.redactedSecretsCount} segreto/i in chiaro prima della copia.)`
      : '';

  const description =
    (kind === 'mixed'
      ? isMulti
        ? `${executed.humanSummary} Risposta lunga: divisa in ${chunks.length} parti o scaricabile come .txt.`
        : `${executed.humanSummary} Risposta copiata: incollala su ${aiName}.`
      : isMulti
        ? `${executed.humanSummary} Risposta lunga: inviala in ${chunks.length} parti (Parte 1 copiata) oppure allega il file .txt.`
        : `${executed.humanSummary} Risposta con il codice reale già copiata: incollala su ${aiName} e torna qui.`) +
    securityNote;

  return {
    step: {
      id: prefix + Date.now(),
      kind: 'tool_reply',
      round,
      title,
      description,
      promptCopied: executed.replyPrompt,
      chunks,
      items: executed.items,
    },
    replyPrompt: executed.replyPrompt,
    copied,
    isMulti,
  };
}
