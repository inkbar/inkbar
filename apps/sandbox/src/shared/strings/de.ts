import { plural, template } from '@inkbar/core'

import type { SandboxStrings } from './types.ts'

// A machine draft awaiting a read by a fluent speaker, like Inkbar's own German. It uses the
// words Inkbar's German set uses for the same things (Schwärzung, Anmerkung, Lesezeichen,
// Dokumentanzeige).

/** The sandbox's own words in German. */
export const de: SandboxStrings = {
  lang: 'de',
  shell: {
    pageTitle: template('de', '{scenario} · {framework} · Inkbar sandbox'),
    home: 'Startseite',
    about:
      'Inkbar ist ein Open-Source-PDF-Viewer und -Editor für React, Vue, Svelte und TypeScript.',
    breadcrumb: 'Brotkrümelnavigation',
    mainLinks: 'Hauptnavigation',
    docs: 'Doku',
    language: 'Sprache',
    scenarios: 'Szenarien',
    framework: 'Framework',
    frameworkNamed: template('de', 'Framework: {name}'),
    frameworks: 'Frameworks',
    view: 'Ansicht',
    preview: 'Vorschau',
    code: 'Code',
    dropHint:
      'Öffnen Sie ein eigenes PDF oder legen Sie es hier ab. Es bleibt in Ihrem Browser.',
    panels: 'Bereiche',
    events: 'Ereignisse',
    values: 'Werte',
    clear: 'Leeren',
    eventCount: plural('de', 'count', {
      one: '{count} Ereignis',
      other: '{count} Ereignisse',
    }),
    eventsEmpty: 'Verwenden Sie die Dokumentanzeige. Ihre Callbacks erscheinen hier.',
    valuesNote: 'Die Feldwerte des Formulars, als Gloss.',
    fieldValues: 'Feldwerte',
    files: 'Dateien',
    copy: 'Kopieren',
    copied: 'Kopiert',
    copyFailed: 'Kopieren fehlgeschlagen',
    viewOnGitHub: 'Auf GitHub ansehen',
    loadingCode: 'Code wird geladen…',
    codeFailed:
      'Der Code konnte nicht geladen werden. Wechseln Sie den Tab, um es erneut zu versuchen.',
    languageFailed: 'Diese Sprache konnte nicht geladen werden.',
    scenarioFailed: 'Dieses Szenario konnte nicht geladen werden.',
    notPdf: template('de', '{name} ist kein PDF.'),
    unreadable: template('de', '{name} konnte nicht gelesen werden.'),
    opened: template('de', '{name} wurde geöffnet.'),
    noViewer: template('de', 'Keine Dokumentanzeige ist bereit, {name} zu öffnen.'),
  },
  scenarios: {
    tour: {
      title: 'Rundgang durch Anmerkungen',
      blurb:
        'Jedes Erstellungswerkzeug, in einem Dokument, das bereits eine Anmerkung jeder Art enthält.',
    },
    tools: {
      title: 'Werkzeuge auswählen',
      blurb:
        'Nur die Werkzeuge, die Sie importieren, landen in Ihrem Bundle. Dieses registriert Hervorhebung und Notiz.',
    },
    forms: {
      title: 'Formular ausfüllen',
      blurb:
        'Textfelder, Kontrollkästchen, Optionsfelder, eine Auswahlliste und ein Unterschriftsfeld. Keine Erstellungswerkzeuge nötig.',
    },
    save: {
      title: 'Speichern und erneut öffnen',
      blurb:
        'Herunterladen schreibt Ihre Anmerkungen in das PDF. Öffnen Sie die gespeicherte Datei, und sie sind wieder da, bereit zum Bearbeiten.',
    },
    redactions: {
      title: 'Eigene Plugins',
      blurb:
        'Ein Plugin fügt eigene Befehle, Datensätze, Markierungen und Karten hinzu und läuft in jedem Framework. Dieses schlägt Schwärzungen vor.',
    },
    controlled: {
      title: 'Kontrollierte Anmerkungen',
      blurb:
        'Ihre App verwaltet die Liste der Anmerkungen und erfährt von jeder Änderung.',
    },
    'edit-annotations': {
      title: 'Anmerkungen aus einem anderen Programm bearbeiten',
      blurb:
        'Dieses PDF wurde in einem anderen Programm kommentiert. Verschieben Sie seine Anmerkungen, färben Sie sie um oder löschen Sie sie. Herunterladen schreibt die Änderungen in die Datei.',
    },
    search: {
      title: 'Ein langes Dokument durchsuchen',
      blurb:
        'Zweihundert Seiten. Nur die Seiten nahe dem sichtbaren Bereich werden gerendert, und die Suche läuft über alle.',
    },
    sidebars: {
      title: 'Seitenleisten',
      blurb:
        'Miniaturansichten, Suche und ein eigener Bereich, als Leiste, Tabs oder Stapel, auf beiden Seiten.',
    },
    outline: {
      title: 'Lesezeichen und Links',
      blurb:
        'Springen Sie in einem langen Dokument über seine Lesezeichen, sein Inhaltsverzeichnis, seinen Index und seine Querverweise.',
    },
    locked: {
      title: 'Gesperrte Datei öffnen',
      blurb:
        'Ein passwortgeschütztes PDF. Inkbar fragt vor dem Öffnen nach dem Passwort. Das Passwort lautet „inkbar“.',
    },
    'text-selection': {
      title: 'Text auswählen und markieren',
      blurb:
        'Wählen Sie Text mit dem Werkzeug „Text auswählen“. Neben der Auswahl erscheint ein Menü mit eigenen Schaltflächen. Hervorheben und Schwärzen markieren sie in einem Schritt zum Rückgängigmachen.',
    },
    events: {
      title: 'Drücken und lange drücken',
      blurb:
        'Ein Plugin erkennt kurzes und langes Drücken auf der Seite. Auf einem Smartphone oder Tablet zoomen Sie das Dokument mit zwei Fingern.',
    },
  },
  labels: {
    tools: 'Werkzeuge',
    style: 'Stil',
    history: 'Verlauf',
    file: 'Datei',
    page: 'Seite',
    zoom: 'Zoom',
    pageAndZoom: 'Seite und Zoom',
    openPdf: 'PDF öffnen',
    open: 'Öffnen',
    suggest: 'Vorschlagen',
    layout: 'Layout',
    rail: 'Leiste',
    tabs: 'Tabs',
    stack: 'Stapel',
    outline: 'Lesezeichen',
    pages: 'Seiten',
    search: 'Suche',
    about: 'Info',
    aboutFill:
      'Füllen Sie eine Seitenleiste mit allem, was Sie brauchen: Seitenminiaturen, Suchergebnisse oder eigene Komponenten.',
    aboutRecords:
      'Bereiche können Datensätze eines Plugins lesen und schreiben. Eine Liste hier zeigt also dieselben Daten, die ein Plugin auf der Seite markiert.',
    searchResults: 'Suchergebnisse',
    suggestions: 'Vorschläge',
    accepted: 'Angenommen',
    undoAccept: 'Annahme rückgängig machen',
    nothingAccepted: 'Noch nichts angenommen.',
    acceptedAt: template('de', '{text}, Seite {page}'),
    highlight: 'Hervorheben',
    redact: 'Schwärzen',
    plugin: {
      command: 'Schwärzungen vorschlagen',
      found: plural('de', 'count', {
        one: '{count} Vorschlag',
        other: '{count} Vorschläge',
      }),
      failed: 'Dieses Dokument konnte nicht geprüft werden.',
      mark: template('de', 'Vorgeschlagene Schwärzung: {reason}'),
      card: 'Vorgeschlagene Schwärzung',
      lowConfidence: 'Geringe Sicherheit',
      mediumConfidence: 'Mittlere Sicherheit',
      highConfidence: 'Hohe Sicherheit',
      accept: 'Annehmen',
      dismiss: 'Verwerfen',
      reasons: {
        'ni-number': 'National-Insurance-Nummer',
        email: 'E-Mail-Adresse',
        phone: 'Telefonnummer',
      },
      explanations: {
        'ni-number': 'Zwei Buchstaben, sechs Ziffern und ein abschließender Buchstabe.',
        email: 'Die E-Mail-Adresse eines Kunden.',
        phone: 'Elf Ziffern, beginnend mit 07, wie eine britische Handynummer.',
      },
    },
  },
}
