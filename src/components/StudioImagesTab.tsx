import { Image as ImageIcon, Trash2 } from 'lucide-react';
import { memo } from 'react';
import { ImageAssetInfo, formatBytes } from '../utils/codeStudio';

interface StudioImagesTabProps {
  allImages: ImageAssetInfo[];
  filteredImages: ImageAssetInfo[];
  imageFilter: 'all' | 'unused' | 'duplicate';
  setImageFilter: (filter: 'all' | 'unused' | 'duplicate') => void;
  confirmDeleteImgPath: string | null;
  setConfirmDeleteImgPath: (path: string | null) => void;
  onDeleteSinglePath: (path: string) => void;
}

export const StudioImagesTab = memo(function StudioImagesTab({
  allImages,
  filteredImages,
  imageFilter,
  setImageFilter,
  confirmDeleteImgPath,
  setConfirmDeleteImgPath,
  onDeleteSinglePath,
}: StudioImagesTabProps) {
  return (
    <section className="space-y-3">
      {allImages.length === 0 ? (
        <div className="rounded-xl p-10 text-center bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38]">
          <ImageIcon className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          <p className="text-sm font-medium text-slate-900 dark:text-white">
            Nessuna immagine presente in questo progetto
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Puoi trascinare immagini PNG, JPG, WEBP, SVG, DDS, PSD o un archivio ZIP completo per
            analizzarle.
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `Tutte (${allImages.length})`],
                ['unused', `Non usate (${allImages.filter((i) => i.isUnused).length})`],
                [
                  'duplicate',
                  `Duplicate (${allImages.filter((i) => Boolean(i.duplicateOf)).length})`,
                ],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setImageFilter(id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  imageFilter === id
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                    : 'bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] text-slate-600 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredImages.map((img) => (
              <article
                key={img.path}
                className="cv-card rounded-xl overflow-hidden bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] flex flex-col"
              >
                <div className="h-40 bg-slate-100 dark:bg-[#0F131A] flex items-center justify-center p-3 border-b border-slate-200 dark:border-[#242B38]">
                  {img.dataUrl ? (
                    <img
                      src={img.dataUrl}
                      alt={img.path}
                      className="max-h-full max-w-full object-contain rounded"
                    />
                  ) : (
                    <div className="text-center space-y-1">
                      <div className="inline-flex px-3 py-1 rounded-md bg-slate-200 dark:bg-[#1E2533] text-xs font-mono font-semibold text-slate-800 dark:text-slate-200">
                        .{img.format.toLowerCase()}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-[200px]">
                        {img.note || 'Formato binario analizzato'}
                      </p>
                    </div>
                  )}
                </div>
                <div className="p-3.5 space-y-1.5 flex-1">
                  <div
                    className="text-xs font-mono font-semibold text-slate-900 dark:text-white truncate"
                    title={img.path}
                  >
                    {img.path}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                    <span>{img.format}</span>
                    <span>·</span>
                    <span>
                      {img.width && img.height ? `${img.width}×${img.height}px` : 'dimensioni n/d'}
                    </span>
                    <span>·</span>
                    <span>{formatBytes(img.sizeBytes)}</span>
                  </div>
                  <div className="pt-1 text-[11px] space-y-0.5">
                    {img.duplicateOf && (
                      <div
                        className="text-slate-600 dark:text-slate-400 font-medium truncate"
                        title={img.duplicateOf}
                      >
                        Duplicato di {img.duplicateOf}
                      </div>
                    )}
                    {img.isUnused ? (
                      <span className="text-amber-700 dark:text-amber-400 font-medium">
                        Non riferita nel codice
                      </span>
                    ) : (
                      <span className="text-emerald-700 dark:text-emerald-400">
                        Usata in: {img.referencedBy.join(', ')}
                      </span>
                    )}
                  </div>
                  {(img.isUnused || img.duplicateOf) && (
                    <div className="pt-2">
                      {confirmDeleteImgPath === img.path ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onDeleteSinglePath(img.path)}
                            className="flex-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-red-600 hover:bg-red-500 text-white transition-colors"
                          >
                            Conferma elimina
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteImgPath(null)}
                            className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-[#2A3344] text-slate-600 dark:text-slate-300"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteImgPath(img.path)}
                          className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-medium border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Elimina immagine</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
});
