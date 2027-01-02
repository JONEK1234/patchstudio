import {
  Check,
  Download,
  FileCode2,
  FolderArchive,
  FolderOpen,
  HardDriveDownload,
  Maximize2,
  RefreshCw,
  Smartphone,
  Upload,
  Wrench,
} from 'lucide-react';
import React, { memo, useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { Project } from '../types';
import { buildProjectZipBlob, buildSingleFileHtml } from '../utils/bundler';
import { exportWorkspaceJson, triggerFileDownload } from '../utils/storage';

interface ExportViewProps {
  project: Project;
  allProjects: Project[];
  onImportProjects: (imported: Project[]) => void;
  onOpenFullscreen?: () => void;
  onOpenHtmlFullscreen?: (fileList: FileList) => void;
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'progetto'
  );
}

export const ExportView = memo(function ExportView({
  project,
  allProjects,
  onImportProjects,
  onOpenFullscreen,
  onOpenHtmlFullscreen,
}: ExportViewProps) {
  const [includeVercelJson, setIncludeVercelJson] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pwaRepairMsg, setPwaRepairMsg] = useState<string | null>(null);
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isSecure,
    swReady,
    manifestOk,
    install,
    repairPwa,
    checkDiagnostics,
  } = usePWAInstall();

  const showDone = (msg: string) => {
    setError(null);
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3500);
  };

  const handleDownloadProjectHtml = () => {
    const html = buildSingleFileHtml(project.files, {
      forPreview: false,
      titleFallback: project.name,
    });
    triggerFileDownload(html, `${slugify(project.name)}.html`, 'text/html;charset=utf-8');
    showDone(`Scaricato ${slugify(project.name)}.html in un file unico.`);
  };

  const handleDownloadProjectZip = async () => {
    setBusy('zip');
    try {
      const blob = await buildProjectZipBlob(project, { includeVercelJson });
      triggerFileDownload(blob, `${slugify(project.name)}.zip`, 'application/zip');
      showDone(`Scaricato archivio ${slugify(project.name)}.zip con ${project.files.length} file.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore nella creazione ZIP.');
    } finally {
      setBusy(null);
    }
  };

  const handleDownloadStudioSelfHtml = async () => {
    setBusy('studio');
    setError(null);
    try {
      const res = await fetch('./patchstudio-standalone.html');
      if (res.ok) {
        const htmlText = await res.text();
        if (htmlText.includes('<!doctype html') || htmlText.includes('<html')) {
          triggerFileDownload(htmlText, 'PatchStudio.html', 'text/html;charset=utf-8');
          showDone('Scaricato PatchStudio.html autonomo.');
          return;
        }
      }
      // Fallback: serialize currently loaded single-file document if already running standalone
      const currentHtml = `<!doctype html>\n${document.documentElement.outerHTML}`;
      triggerFileDownload(currentHtml, 'PatchStudio.html', 'text/html;charset=utf-8');
      showDone('Scaricata copia HTML dell’editor corrente.');
    } catch {
      setError('Impossibile scaricare il pacchetto standalone in questo momento.');
    } finally {
      setBusy(null);
    }
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as { projects?: Project[] } | Project[];
        const list = Array.isArray(parsed) ? parsed : parsed.projects;
        if (!Array.isArray(list) || list.length === 0) {
          setError('File backup non valido.');
          return;
        }
        onImportProjects(list);
        showDone(`Importati ${list.length} progetti nel tuo workspace.`);
      } catch {
        setError('Impossibile leggere il file JSON.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-8 bg-slate-50 dark:bg-[#0C0E12]">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="pb-4 border-b border-slate-200 dark:border-[#232833]">
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Esporta e Backup
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Scarica il progetto attivo come file HTML singolo o ZIP multi-file, oppure salva una copia HTML autonoma di PatchStudio.
          </p>
        </div>

        {feedback && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}
        {error && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-5">
          {/* 0. In-app PWA install & test card */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#13161C] border border-emerald-200 dark:border-emerald-800/50 flex flex-col justify-between gap-4 md:col-span-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Smartphone className="w-5 h-5 text-emerald-500" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {isInstalled ? 'PatchStudio è già installata' : 'Installa PatchStudio sul dispositivo (App)'}
                  </h2>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] font-medium">
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      isSecure
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/50 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    HTTPS {isSecure ? 'OK' : 'No'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      manifestOk === true
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300'
                        : manifestOk === false
                        ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/50 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-50 dark:bg-[#1C212B] border-slate-200 dark:border-[#2A3140] text-slate-500'
                    }`}
                  >
                    Manifest {manifestOk === true ? 'OK' : manifestOk === false ? 'Errore' : '—'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      swReady
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/50 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    SW {swReady ? 'Attivo' : 'Attesa'}
                  </span>
                </div>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {isInstalled
                  ? 'Stai già usando la versione app installata con avvio rapido e cache locale.'
                  : isInstallable
                  ? 'Il browser è pronto: premi il pulsante qui sotto per installare subito l’app sulla schermata Home.'
                  : isIOS
                  ? 'Su iPhone apri il link Vercel in Safari → Condividi → Aggiungi alla schermata Home.'
                  : 'Premi "Verifica PWA" per controllare i requisiti oppure apri il menu 3 puntini di Chrome → Installa app / Aggiungi alla schermata Home.'}
              </p>
              {pwaRepairMsg && (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300">{pwaRepairMsg}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {!isInstalled && (
                <button
                  type="button"
                  onClick={async () => {
                    if (isInstallable) {
                      const ok = await install();
                      if (ok) showDone('PatchStudio installata!');
                      return;
                    }
                    const diag = await checkDiagnostics();
                    setPwaRepairMsg(diag.detail);
                  }}
                  className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isInstallable ? 'Scarica / Installa App ora' : 'Verifica e prepara installazione'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy === 'pwa'}
                onClick={async () => {
                  setBusy('pwa');
                  setPwaRepairMsg(null);
                  const res = await repairPwa();
                  setPwaRepairMsg(res.message);
                  setBusy(null);
                }}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-[#2E3646] text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#1D232E] disabled:opacity-60 transition-colors"
              >
                {busy === 'pwa' ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wrench className="w-3.5 h-3.5" />
                )}
                <span>Ripara PWA e cache</span>
              </button>
            </div>
          </div>

          {/* 1. Single HTML export of active project */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <FileCode2 className="w-5 h-5 text-blue-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Progetto in un solo file HTML
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Unisce <code className="font-mono">index.html</code>, CSS, JS e immagini in un unico file <strong>.html</strong> offline-ready con supporto integrato per i download su iPhone (foto, file, bottoni di scaricamento).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleDownloadProjectHtml}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Scarica {slugify(project.name)}.html</span>
              </button>
              {onOpenFullscreen && (
                <button
                  type="button"
                  onClick={onOpenFullscreen}
                  className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg text-xs font-semibold border border-slate-300 dark:border-[#2E3646] text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#1D232E] transition-colors"
                  title="Apri progetto a schermo intero"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Apri intero</span>
                </button>
              )}
            </div>
          </div>

          {/* 1b. Dedicated iPhone HTML opener */}
          {onOpenHtmlFullscreen && (
            <div className="p-5 rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] flex flex-col justify-between gap-4 md:col-span-2">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <Maximize2 className="w-5 h-5 text-emerald-500" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Apri file HTML a schermo intero (iPhone &amp; offline)
                  </h2>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Su iPhone i file <code className="font-mono">.html</code> e <code className="font-mono">.mhtml</code> non si aprono bene dall’app File. Caricali qui per eseguirli a tutto schermo con JavaScript attivo, memoria locale salvata e tasti <strong>Scarica foto / file</strong> funzionanti anche offline.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <label className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer transition-colors">
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Scegli file HTML / MHTML / ZIP</span>
                  <input
                    type="file"
                    accept=".html,.htm,.mhtml,.mht,.zip,text/html,application/zip"
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        onOpenHtmlFullscreen(e.target.files);
                      }
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
                {onOpenFullscreen && project.files.length > 0 && (
                  <button
                    type="button"
                    onClick={onOpenFullscreen}
                    className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-semibold border border-slate-300 dark:border-[#2E3646] text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#1D232E] transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Apri progetto attuale a schermo intero</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 2. ZIP export of active project */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <FolderArchive className="w-5 h-5 text-blue-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Archivio completo ZIP
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Esporta tutti i {project.files.length} file separati, incluse eventuali icone PNG PWA, <code className="font-mono">manifest.json</code> e <code className="font-mono">sw.js</code>.
              </p>
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeVercelJson}
                  onChange={(e) => setIncludeVercelJson(e.target.checked)}
                  className="accent-blue-600 rounded"
                />
                <span>Includi vercel.json</span>
              </label>
            </div>
            <button
              type="button"
              disabled={busy === 'zip'}
              onClick={handleDownloadProjectZip}
              className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-[#232A38] hover:bg-slate-800 dark:hover:bg-[#2D3546] text-white transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{busy === 'zip' ? 'Creazione ZIP...' : `Scarica ${slugify(project.name)}.zip`}</span>
            </button>
          </div>

          {/* 3. Standalone PatchStudio self-HTML */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <HardDriveDownload className="w-5 h-5 text-blue-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Scarica PatchStudio (.html singolo)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Porta via questo stesso studio in un unico file HTML autonomo. Funzionano editor, patch chirurgiche, anteprima live, export HTML/ZIP, generatore PWA e push GitHub (con token).
              </p>
            </div>
            <button
              type="button"
              disabled={busy === 'studio'}
              onClick={handleDownloadStudioSelfHtml}
              className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-xs font-semibold border border-slate-300 dark:border-[#2E3646] text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#1D232E] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{busy === 'studio' ? 'Preparazione...' : 'Scarica PatchStudio.html'}</span>
            </button>
          </div>

          {/* 4. Workspace JSON backup/restore */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <Upload className="w-5 h-5 text-blue-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Backup progetti ({allProjects.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Esporta tutti i tuoi progetti salvati nel browser in un file <code className="font-mono">.json</code> o ripristinali su un altro computer.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  exportWorkspaceJson(allProjects);
                  showDone('Backup JSON scaricato.');
                }}
                className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg text-xs font-semibold border border-slate-300 dark:border-[#2E3646] text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#1D232E] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Esporta JSON</span>
              </button>
              <label className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg text-xs font-semibold border border-slate-300 dark:border-[#2E3646] text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#1D232E] cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                <span>Importa JSON</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  onChange={handleImportJson}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
