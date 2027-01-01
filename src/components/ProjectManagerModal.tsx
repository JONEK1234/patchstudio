import { Copy, Plus, Trash2, X } from 'lucide-react';
import React, { useState } from 'react';
import { Project, ProjectTemplateId } from '../types';
import { TEMPLATES } from '../utils/templates';

interface ProjectManagerModalProps {
  mode: 'switch' | 'create';
  projects: Project[];
  activeProjectId: string;
  onClose: () => void;
  onSelectProject: (id: string) => void;
  onCreateProject: (templateId: ProjectTemplateId, name: string, description: string) => void;
  onDuplicateProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onDeleteAllProjects: () => void;
}

export function ProjectManagerModal({
  mode: initialMode,
  projects,
  activeProjectId,
  onClose,
  onSelectProject,
  onCreateProject,
  onDuplicateProject,
  onDeleteProject,
  onDeleteAllProjects,
}: ProjectManagerModalProps) {
  const [tab, setTab] = useState<'switch' | 'create'>(initialMode);
  const [selectedTemplate, setSelectedTemplate] = useState<ProjectTemplateId>('blank');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const tpl = TEMPLATES.find((t) => t.id === selectedTemplate) ?? TEMPLATES[0];
    onCreateProject(selectedTemplate, newName.trim() || tpl.name, newDesc.trim());
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
      <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#262C38] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-[#232833]">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#181C24]">
            <button
              type="button"
              onClick={() => setTab('switch')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                tab === 'switch'
                  ? 'bg-white dark:bg-[#252C39] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              I tuoi progetti ({projects.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('create')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                tab === 'create'
                  ? 'bg-white dark:bg-[#252C39] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Nuovo progetto
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1E232E]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'switch' ? (
            <div className="space-y-2.5">
              {projects.map((proj) => {
                const isActive = proj.id === activeProjectId;
                return (
                  <div
                    key={proj.id}
                    className={`p-3.5 rounded-lg border flex items-center justify-between gap-4 transition-colors ${
                      isActive
                        ? 'border-blue-500 bg-blue-50/60 dark:bg-[#1A2436]'
                        : 'border-slate-200 dark:border-[#242A36] bg-slate-50/50 dark:bg-[#161A22] hover:border-slate-300 dark:hover:border-[#323A4A]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectProject(proj.id);
                        onClose();
                      }}
                      className="flex-1 min-w-0 text-left"
                    >
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {proj.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {proj.files.length} file
                        {proj.history.length > 0 ? ` · ${proj.history.length} versioni` : ''} ·{' '}
                        {new Date(proj.updatedAt).toLocaleDateString('it-IT')}
                        {proj.pwa.enabled ? ' · PWA' : ''}
                      </p>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onDuplicateProject(proj.id)}
                        title="Duplica progetto"
                        className="p-2 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#232936]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>

                      {confirmDeleteId === proj.id ? (
                        <div className="flex items-center gap-1 pl-1">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              onDeleteProject(proj.id);
                              if (projects.length <= 1) onClose();
                            }}
                            className="px-2 py-1 rounded-md text-[11px] font-semibold bg-rose-600 hover:bg-rose-500 text-white"
                          >
                            Elimina
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(proj.id)}
                          title="Elimina progetto"
                          className="p-2 rounded-md text-slate-500 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => setTab('create')}
                className="w-full mt-2 py-2.5 rounded-lg border border-dashed border-slate-300 dark:border-[#323A4A] text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Crea un altro progetto</span>
              </button>

              <div className="pt-3 mt-2 border-t border-slate-200 dark:border-[#232833] flex items-center justify-between gap-3 flex-wrap">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Salvataggio automatico attivo (anche dopo ricarica o aggiornamenti).
                </span>
                {confirmDeleteAll ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-rose-600 dark:text-rose-400">
                      Sicuro di svuotare tutto?
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteAll(false);
                        onDeleteAllProjects();
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-md text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white"
                    >
                      Sì, elimina tutto
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteAll(false)}
                      className="px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    >
                      Annulla
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteAll(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Elimina tutti i progetti</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="grid sm:grid-cols-2 gap-3">
                {TEMPLATES.map((tpl) => {
                  const selected = selectedTemplate === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setSelectedTemplate(tpl.id)}
                      className={`p-3.5 rounded-lg border text-left transition-colors ${
                        selected
                          ? 'border-blue-500 bg-blue-50/70 dark:bg-[#1A2436]'
                          : 'border-slate-200 dark:border-[#242A36] bg-slate-50 dark:bg-[#161A22] hover:border-slate-300 dark:hover:border-[#323A4A]'
                      }`}
                    >
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {tpl.name}
                      </p>
                      <p className="text-[11px] text-blue-600 dark:text-blue-400 mt-0.5">
                        {tpl.subtitle}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                        {tpl.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Nome del progetto
                  </label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Es. Lista Spesa Famiglia"
                    className="w-full px-3 py-2 rounded-lg text-sm bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Descrizione (opzionale)
                  </label>
                  <input
                    type="text"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="A cosa serve questa app?"
                    className="w-full px-3 py-2 rounded-lg text-sm bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1E232E]"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white"
                >
                  Crea progetto
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
