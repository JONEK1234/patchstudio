import {
  ChevronDown,
  ChevronUp,
  Maximize2,
  Monitor,
  MousePointerClick,
  RefreshCw,
  Smartphone,
  Tablet,
  Terminal,
} from 'lucide-react';
import { memo } from 'react';

export type PreviewViewport = 'desktop' | 'tablet' | 'mobile';

interface PreviewToolbarProps {
  viewport: PreviewViewport;
  onSelectViewport: (vp: PreviewViewport) => void;
  isReactVite: boolean;
  reactViewMode: 'live' | 'structure';
  onSelectReactViewMode: (mode: 'live' | 'structure') => void;
  canVisualEdit: boolean;
  editMode: boolean;
  onToggleEditMode: () => void;
  consoleOpen: boolean;
  errorCount: number;
  onToggleConsole: () => void;
  onOpenFullscreen?: () => void;
  onRefresh: () => void;
}

export const PreviewToolbar = memo(function PreviewToolbar({
  viewport,
  onSelectViewport,
  isReactVite,
  reactViewMode,
  onSelectReactViewMode,
  canVisualEdit,
  editMode,
  onToggleEditMode,
  consoleOpen,
  errorCount,
  onToggleConsole,
  onOpenFullscreen,
  onRefresh,
}: PreviewToolbarProps) {
  return (
    <div className="h-11 px-2.5 sm:px-3 flex items-center justify-between gap-2 bg-white dark:bg-[#0F1218] border-b border-slate-200/80 dark:border-[#1E232E] shrink-0 overflow-x-auto no-scrollbar">
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-[#171B24] p-0.5 rounded-lg">
          {(
            [
              { id: 'desktop', icon: Monitor, title: 'Vista Desktop' },
              { id: 'tablet', icon: Tablet, title: 'Vista Tablet' },
              { id: 'mobile', icon: Smartphone, title: 'Vista Smartphone' },
            ] as const
          ).map(({ id, icon: Icon, title }) => (
            <button
              key={id}
              type="button"
              onClick={() => onSelectViewport(id)}
              title={title}
              aria-label={title}
              className={`min-w-[30px] min-h-[30px] flex items-center justify-center rounded-md transition-colors ${
                viewport === id
                  ? 'bg-white dark:bg-[#262D3B] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
        </div>

        {isReactVite && (
          <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-[#171B24] p-0.5 rounded-lg text-[11px] font-medium">
            <button
              type="button"
              onClick={() => onSelectReactViewMode('live')}
              className={`px-2.5 min-h-[30px] rounded-md whitespace-nowrap transition-colors ${
                reactViewMode === 'live'
                  ? 'bg-white dark:bg-[#262D3B] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Live
            </button>
            <button
              type="button"
              onClick={() => onSelectReactViewMode('structure')}
              className={`px-2.5 min-h-[30px] rounded-md whitespace-nowrap transition-colors ${
                reactViewMode === 'structure'
                  ? 'bg-white dark:bg-[#262D3B] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Struttura
            </button>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {canVisualEdit && (
          <button
            type="button"
            onClick={onToggleEditMode}
            title="Attiva modifica diretta: clicca su testi o immagini nell'anteprima"
            className={`flex items-center gap-1.5 px-2.5 min-h-[30px] rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              editMode
                ? 'bg-blue-600 text-white shadow-sm hover:bg-blue-500'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#181D27]'
            }`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
            <span>{editMode ? 'Fine modifica' : 'Modifica'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => onToggleConsole()}
          className={`flex items-center gap-1 px-2 min-h-[30px] rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
            errorCount > 0
              ? 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#181D27]'
          }`}
        >
          <Terminal className="w-3.5 h-3.5" />
          <span className="tabular-nums hidden sm:inline">
            {errorCount > 0 ? `${errorCount} errori` : 'Console'}
          </span>
          {errorCount > 0 && <span className="tabular-nums sm:hidden">{errorCount}</span>}
          {consoleOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
        </button>

        {onOpenFullscreen && (
          <button
            type="button"
            onClick={onOpenFullscreen}
            title="Apri a schermo intero (perfetto su iPhone)"
            aria-label="Apri a schermo intero"
            className="flex items-center gap-1 px-2.5 min-h-[30px] rounded-lg text-[11px] font-medium bg-slate-100 dark:bg-[#171B24] text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-[#232938] whitespace-nowrap shrink-0 transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Schermo intero</span>
          </button>
        )}

        <button
          type="button"
          onClick={onRefresh}
          title="Ricarica anteprima"
          aria-label="Ricarica anteprima"
          className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#181D27] shrink-0 transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
});
