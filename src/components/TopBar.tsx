import { memo } from 'react';
import { ChevronDown, FolderKanban, Moon, Plus, Sun } from 'lucide-react';
import { Project, WorkspaceSection } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface TopBarProps {
  project: Project;
  activeSection: WorkspaceSection;
  theme: 'dark' | 'light';
  onSelectSection: (section: WorkspaceSection) => void;
  onOpenProjects: () => void;
  onNewProject: () => void;
  onToggleTheme: () => void;
  onReloadApp?: () => void;
}

const NAV_ITEMS: { id: WorkspaceSection; label: string; shortLabel?: string }[] = [
  { id: 'editor', label: 'Crea' },
  { id: 'studio', label: 'Studio Codice', shortLabel: 'Studio' },
  { id: 'snippets', label: 'Codici utili', shortLabel: 'Codici' },
  { id: 'pwa', label: 'App (PWA)', shortLabel: 'PWA' },
  { id: 'github', label: 'Pubblica' },
  { id: 'export', label: 'Scarica' },
];

const VEID_CODE = typeof __VEID_CODE__ !== 'undefined' ? __VEID_CODE__ : '';
const VEID_PARTS = (() => {
  const iso = typeof __VEID_ISO__ !== 'undefined' ? __VEID_ISO__ : '';
  if (iso) {
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) {
      try {
        const parts = new Intl.DateTimeFormat('it-IT', {
          timeZone: 'Europe/Rome',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }).formatToParts(d);
        const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
        const hh = get('hour') === '24' ? '00' : get('hour');
        return {
          date: `${get('day')}/${get('month')}/${get('year')}`,
          time: `${hh}:${get('minute')}:${get('second')}`,
        };
      } catch {
        const p = (n: number) => String(n).padStart(2, '0');
        return {
          date: `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`,
          time: `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`,
        };
      }
    }
  }
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?$/.exec(VEID_CODE);
  if (m) {
    const [, yyyy, mm, dd, hh, min, ss] = m;
    return {
      date: `${dd}/${mm}/${yyyy}`,
      time: ss ? `${hh}:${min}:${ss}` : `${hh}:${min}`,
    };
  }
  return VEID_CODE ? { date: VEID_CODE, time: '' } : null;
})();

const VEID_TITLE = VEID_PARTS
  ? `VEid attivo — Data: ${VEID_PARTS.date}${VEID_PARTS.time ? ` · Ora: ${VEID_PARTS.time}` : ''} (doppio clic per ricaricare)`
  : 'Doppio clic per ricaricare l’app (i progetti restano salvati)';

export const TopBar = memo(function TopBar({
  project,
  activeSection,
  theme,
  onSelectSection,
  onOpenProjects,
  onNewProject,
  onToggleTheme,
  onReloadApp,
}: TopBarProps) {
  const triggerReload = () => {
    if (onReloadApp) {
      onReloadApp();
    } else {
      window.location.reload();
    }
  };
  const veidParts = VEID_PARTS;
  const veidTitle = VEID_TITLE;

  return (
    <header className="min-h-14 shrink-0 flex items-center justify-between gap-2 sm:gap-4 px-3 sm:px-5 pt-[env(safe-area-inset-top)] bg-white dark:bg-[#11141A] border-b border-slate-200 dark:border-[#232833] overflow-hidden">
      {/* Zone 1: Brand + active project breadcrumb */}
      <div className="flex items-center gap-2 min-w-0 shrink">
        <div
          role="button"
          tabIndex={0}
          onDoubleClick={triggerReload}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              triggerReload();
            }
          }}
          title={veidTitle}
          className="flex flex-col justify-center shrink-0 select-none cursor-pointer hover:opacity-80 transition-opacity leading-none"
        >
          <span className="text-sm sm:text-[15px] font-semibold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            PatchStudio
          </span>
          {veidParts && (
            <span className="mt-0.5 flex items-center gap-1 text-[8px] sm:text-[9px] font-mono tabular-nums tracking-tight whitespace-nowrap leading-none text-slate-400 dark:text-slate-500">
              <span>veid</span>
              <span className="text-slate-500 dark:text-slate-400">{veidParts.date}</span>
              {veidParts.time && (
                <>
                  <span aria-hidden="true" className="opacity-60">·</span>
                  <span className="font-semibold text-slate-600 dark:text-slate-300">
                    {veidParts.time}
                  </span>
                </>
              )}
            </span>
          )}
        </div>
        <span className="hidden sm:inline text-slate-300 dark:text-slate-600 select-none" aria-hidden="true">
          /
        </span>
        <button
          type="button"
          onClick={onOpenProjects}
          className="flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-md text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1C212B] transition-colors max-w-[110px] sm:max-w-[190px] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 min-w-0"
          title="Gestisci o cambia progetto"
        >
          <FolderKanban className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="truncate hidden sm:inline">{project.name}</span>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        </button>
      </div>

      {/* Zone 2: Clean single-line section tabs */}
      <nav
        className="flex items-center gap-0.5 sm:gap-1 bg-slate-100 dark:bg-[#181C24] p-0.5 sm:p-1 rounded-lg overflow-x-auto max-w-full"
        aria-label="Sezioni studio"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                active
                  ? 'bg-white dark:bg-[#252B37] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {item.shortLabel ? (
                <>
                  <span className="hidden sm:inline">{item.label}</span>
                  <span className="sm:hidden">{item.shortLabel}</span>
                </>
              ) : (
                item.label
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Install PWA + theme toggle + primary action */}
      <div className="flex items-center gap-1 sm:gap-2 shrink-0">
        <PWAInstallButton />
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Attiva tema chiaro' : 'Attiva tema scuro'}
          title={theme === 'dark' ? 'Tema chiaro' : 'Tema scuro'}
          className="p-1.5 sm:p-2 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1C212B] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
        <button
          type="button"
          onClick={onNewProject}
          aria-label="Nuovo progetto"
          className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Nuovo progetto</span>
        </button>
      </div>
    </header>
  );
});
