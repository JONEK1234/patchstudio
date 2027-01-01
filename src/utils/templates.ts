import { Project, ProjectFile, ProjectTemplateId } from '../types';

export interface TemplateDefinition {
  id: ProjectTemplateId;
  name: string;
  subtitle: string;
  description: string;
  defaultThemeColor: string;
  createFiles: () => ProjectFile[];
}

function file(path: string, content: string): ProjectFile {
  return { path, content, updatedAt: Date.now() };
}

export const TEMPLATES: TemplateDefinition[] = [
  {
    id: 'blank',
    name: 'Progetto Vuoto',
    subtitle: 'Parti subito da zero',
    description: 'Nessun esempio precaricato: scrivi cosa vuoi creare, incolla la risposta di Gemini e la tua app nasce subito.',
    defaultThemeColor: '#2563EB',
    createFiles: () => [],
  },
  {
    id: 'webapp',
    name: 'App Interattiva (Base)',
    subtitle: 'HTML · CSS · JS puliti',
    description: 'Struttura minima già collegata (index.html, styles.css, app.js) pronta da personalizzare.',
    defaultThemeColor: '#2563EB',
    createFiles: () => [
      file(
        'index.html',
        `<!doctype html>
<html lang="it">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>La Mia App</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <main class="app">
      <h1>La Mia App</h1>
      <p>Descrivi in chat cosa vuoi aggiungere o caricare.</p>
    </main>
    <script src="app.js"></script>
  </body>
</html>
`
      ),
      file(
        'styles.css',
        `* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  font-family: system-ui, -apple-system, sans-serif;
  background: #0f172a;
  color: #f8fafc;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px;
}

.app {
  max-width: 520px;
  text-align: center;
}

h1 {
  font-size: 32px;
  margin-bottom: 10px;
}

p {
  color: #94a3b8;
  font-size: 15px;
}
`
      ),
      file(
        'app.js',
        `// Logica della tua app\n`
      ),
    ],
  },
  {
    id: 'landing',
    name: 'Sito Vetrina',
    subtitle: 'Pagina responsiva',
    description: 'Base pulita per landing page con hero, sezioni e stile moderno.',
    defaultThemeColor: '#0F172A',
    createFiles: () => [
      file(
        'index.html',
        `<!doctype html>
<html lang="it">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Nuovo Sito</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <header class="header">
      <strong>Nuovo Sito</strong>
      <a href="#contatti" class="btn">Contattaci</a>
    </header>
    <main class="hero">
      <h1>Il tuo titolo principale qui</h1>
      <p>Chiedi in chat di personalizzare sezioni, colori e contenuti.</p>
    </main>
    <section id="contatti" class="section">
      <h2>Contatti</h2>
      <p>Aggiungi qui il tuo modulo o i tuoi riferimenti.</p>
    </section>
    <script src="app.js"></script>
  </body>
</html>
`
      ),
      file(
        'styles.css',
        `* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: system-ui, sans-serif; color: #0f172a; background: #ffffff; }
.header { display: flex; justify-content: space-between; align-items: center; max-width: 1000px; margin: 0 auto; padding: 20px 24px; border-bottom: 1px solid #e2e8f0; }
.btn { background: #0f172a; color: #fff; text-decoration: none; padding: 9px 16px; border-radius: 8px; font-size: 14px; font-weight: 600; }
.hero { max-width: 720px; margin: 0 auto; padding: 80px 24px; text-align: center; }
.hero h1 { font-size: clamp(30px, 5vw, 48px); margin-bottom: 14px; }
.hero p { color: #475569; font-size: 17px; }
.section { max-width: 1000px; margin: 0 auto; padding: 48px 24px; text-align: center; }
`
      ),
      file('app.js', `// Script interazioni sito\n`),
    ],
  },
  {
    id: 'dashboard',
    name: 'Dashboard vuota',
    subtitle: 'Pannello dati',
    description: 'Griglia essenziale per tracker, calcolatori o pannelli personali.',
    defaultThemeColor: '#059669',
    createFiles: () => [
      file(
        'index.html',
        `<!doctype html>
<html lang="it">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Dashboard</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <main class="wrap">
      <h1>Dashboard</h1>
      <div class="grid">
        <div class="card"><span>Indicatore 1</span><strong>0</strong></div>
        <div class="card"><span>Indicatore 2</span><strong>0</strong></div>
        <div class="card"><span>Indicatore 3</span><strong>0</strong></div>
      </div>
    </main>
    <script src="app.js"></script>
  </body>
</html>
`
      ),
      file(
        'styles.css',
        `* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: system-ui, sans-serif; background: #f4f6f8; color: #111827; padding: 32px 16px; }
.wrap { max-width: 820px; margin: 0 auto; }
h1 { margin-bottom: 20px; font-size: 26px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.card { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 20px; display: grid; gap: 6px; }
.card span { font-size: 12px; color: #6b7280; }
.card strong { font-size: 24px; font-variant-numeric: tabular-nums; }
`
      ),
      file('app.js', `// Logica dashboard\n`),
    ],
  },
];

export function createProjectFromTemplate(
  templateId: ProjectTemplateId,
  name: string,
  description = ''
): Project {
  const tpl = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[0];
  const now = Date.now();
  const displayName = name.trim() || 'Nuova App';
  const slug =
    displayName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'nuova-app';

  return {
    id: 'proj_' + now + '_' + Math.random().toString(36).slice(2, 7),
    name: displayName,
    description: description.trim(),
    template: tpl.id,
    files: tpl.createFiles(),
    pwa: {
      enabled: false,
      name: displayName,
      shortName: displayName.slice(0, 12),
      description: description.trim() || 'App web installabile creata con PatchStudio.',
      themeColor: tpl.defaultThemeColor,
      backgroundColor: '#0F172A',
      display: 'standalone',
      startUrl: './',
      scope: './',
      sourceIconDataUrl: null,
      maskablePaddingPercent: 14,
      includeInstallButton: false,
    },
    history: [],
    messages: [],
    github: {
      owner: '',
      repo: slug,
      branch: 'main',
      commitMessage: 'Aggiornamento da PatchStudio',
      isPrivate: false,
      includeVercelJson: true,
      vercelUrl: '',
    },
    createdAt: now,
    updatedAt: now,
  };
}
