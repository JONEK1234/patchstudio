import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { CATEGORY_ORDER } from '../components/StudioFilesTab';
import { ProjectFile } from '../types';
import {
  AnalyzedFile,
  FileCategory,
  ImageAssetInfo,
  PackPreset,
  ProjectStudyReport,
  analyzeProjectFiles,
  buildAiStudioPack,
  buildGeminiDigestPack,
  buildImprovementPlan,
  calculateHealthScore,
  enrichImageDimensions,
  estimateDigestTokensFromReport,
  estimatePackTokensFromReport,
  getPresetIncludedPaths,
} from '../utils/codeStudio';
import { GEMINI_SAFE_MSG_CHARS, splitPromptIntoMessages } from '../utils/protocolEngine';

const MAX_TEXTAREA_PREVIEW_CHARS = 240_000;

interface UseCodeStudioReportArgs {
  activeName: string;
  activeFiles: ProjectFile[];
  activeTab: 'overview' | 'improve' | 'files' | 'images' | 'pack';
  packTarget: 'aistudio' | 'gemini';
  userGoal: string;
  fileSearch: string;
  categoryFilter: FileCategory | 'all';
  imageFilter: 'all' | 'unused' | 'duplicate';
  setPackPreset: (preset: PackPreset) => void;
  includedPaths: Set<string>;
  setIncludedPaths: (paths: Set<string>) => void;
  setSelectedFile: (file: AnalyzedFile | null) => void;
}

export function useCodeStudioReport({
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
}: UseCodeStudioReportArgs) {
  const [resolvedImages, setResolvedImages] = useState<ImageAssetInfo[]>([]);

  const baseReport: ProjectStudyReport = useMemo(
    () => analyzeProjectFiles(activeName, activeFiles),
    [activeName, activeFiles]
  );

  const filesSignature = useMemo(
    () => activeFiles.map((f) => `${f.path}:${f.updatedAt}`).join('|'),
    [activeFiles]
  );

  useEffect(() => {
    setPackPreset('full');
    setIncludedPaths(getPresetIncludedPaths(baseReport, 'full'));
    setSelectedFile(null);
  }, [filesSignature, baseReport, setIncludedPaths, setPackPreset, setSelectedFile]);

  useEffect(() => {
    let cancelled = false;
    setResolvedImages(baseReport.images);
    if (baseReport.images.length === 0) return;
    void enrichImageDimensions(baseReport.images).then((enriched) => {
      if (cancelled) return;
      const changed = enriched.some((img, idx) => {
        const prev = baseReport.images[idx];
        return !prev || img.width !== prev.width || img.height !== prev.height;
      });
      if (changed) setResolvedImages(enriched);
    });
    return () => {
      cancelled = true;
    };
  }, [baseReport.images]);

  const deferredFileSearch = useDeferredValue(fileSearch);
  const deferredUserGoal = useDeferredValue(userGoal);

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
    const q = deferredFileSearch.trim().toLowerCase();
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
    return CATEGORY_ORDER.map((cat) => ({ category: cat, files: map.get(cat) || [] })).filter(
      (g) => g.files.length > 0
    );
  }, [report.files, deferredFileSearch, categoryFilter]);

  const filteredImages = useMemo(() => {
    if (imageFilter === 'unused') return report.images.filter((i) => i.isUnused);
    if (imageFilter === 'duplicate') return report.images.filter((i) => Boolean(i.duplicateOf));
    return report.images;
  }, [report.images, imageFilter]);

  const aiStudioPackTokens = useMemo(
    () => estimatePackTokensFromReport(report, includedPaths, deferredUserGoal),
    [report, includedPaths, deferredUserGoal]
  );
  const geminiPackTokens = useMemo(
    () => estimateDigestTokensFromReport(report, deferredUserGoal),
    [report, deferredUserGoal]
  );
  const aiStudioPack = useMemo(
    () =>
      activeTab === 'pack' && packTarget === 'aistudio'
        ? buildAiStudioPack(report, activeFiles, deferredUserGoal, includedPaths)
        : '',
    [activeTab, packTarget, report, activeFiles, deferredUserGoal, includedPaths]
  );
  const geminiPack = useMemo(
    () =>
      activeTab === 'pack' && packTarget === 'gemini'
        ? buildGeminiDigestPack(report, activeFiles, deferredUserGoal)
        : '',
    [activeTab, packTarget, report, activeFiles, deferredUserGoal]
  );

  const currentPackText = packTarget === 'aistudio' ? aiStudioPack : geminiPack;
  const currentPackTokens = packTarget === 'aistudio' ? aiStudioPackTokens : geminiPackTokens;
  const currentPackPreviewText =
    currentPackText.length > MAX_TEXTAREA_PREVIEW_CHARS
      ? `${currentPackText.slice(0, MAX_TEXTAREA_PREVIEW_CHARS)}\n\n... [Anteprima troncata a 240 KB per fluidità massima. I pulsanti "Copia tutto" e "Scarica .txt" includono il 100% dei file.]`
      : currentPackText;

  const currentPackChunks = useMemo(
    () =>
      activeTab === 'pack' && currentPackText
        ? splitPromptIntoMessages(currentPackText, GEMINI_SAFE_MSG_CHARS)
        : [],
    [activeTab, currentPackText]
  );

  return {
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
  };
}
