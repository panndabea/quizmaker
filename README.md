# Quizmaker

Eine vollständige **Single-Page-Webanwendung** zum Erstellen, Importieren und Spielen von Quiz – vollständig lokal im Browser, ohne Backend, ohne Server.

---

## 🚀 Schnellstart

Einfach `index.html` im Browser öffnen – keine Installation, kein Build-Schritt erforderlich.

```bash
# Option 1: Direkt per Doppelklick auf index.html öffnen
# Option 2: Lokaler Dev-Server (optional)
python3 -m http.server 8080
# → http://localhost:8080
```

> **Hinweis:** Excel-Import erfordert eine aktive Internetverbindung beim ersten Laden (SheetJS CDN). Alle anderen Funktionen laufen vollständig offline.

---

## 📁 Projektstruktur

```
quizmaker/
├── index.html      → Gesamte HTML-Struktur (zwei Tabs: Editor + Quiz)
├── style.css       → Modernes, responsives Design (CSS Custom Properties)
├── script.js       → Vollständige Applikationslogik (Vanilla JS, keine Abhängigkeiten*)
├── example.csv     → Beispiel-CSV mit allen Fragetypen
└── README.md       → Diese Datei
```

*\* Ausnahme: SheetJS für Excel-Import (CDN)*

---

## 🏗 Architektur

Die App ist in klar getrennte Module aufgeteilt (alle in `script.js`):

| Modul | Verantwortung |
|---|---|
| `Utils` | Hilfsfunktionen: ID-Generierung, Shuffle, CSV-Parser, Datei-Download |
| `DataStore` | Fragen-Array, localStorage-Persistenz, JSON-Export/-Import |
| `EditorUI` | Fragenliste, Formular (Neu/Bearbeiten), CRUD-Operationen |
| `ImportUI` | CSV- und Excel-Import, Validierung, Vorschau |
| `QuizUI` | Quiz-Einstellungen, Quiz-Player (inkl. Timer), Auswertung |
| `App` | Bootstrap, Tab-Routing, globale JSON-Datei I/O |

---

## ✨ Funktionen

### Quiz-Editor
- Fragen **manuell** hinzufügen, bearbeiten, duplizieren und löschen
- Vier Fragetypen: **Einfachauswahl**, **Mehrfachauswahl**, **Wahr/Falsch**, **Freitext**
- Optionale Felder: Kategorie, Schwierigkeit, Erklärung
- **Suche** und Filter (Kategorie, Typ)
- Daten werden automatisch im **localStorage** gespeichert

### Import
- **CSV-Import** (eigene robuste Parser-Implementierung)
- **Excel-Import** (`.xlsx`, `.xls`) via SheetJS
- Vorschau mit Fehlerausgabe vor dem Bestätigen
- **Beispiel-CSV** herunterladen
- **Demo-Daten** direkt laden (8 Beispielfragen)

### Daten-Management
- **JSON-Export** (alle Fragen als strukturierte Datei speichern)
- **JSON-Import** (gespeichertes Quiz wieder laden)
- Automatische Zwischenspeicherung im Browser (localStorage)

### Quiz spielen
- Anzahl Fragen, Kategorie, Schwierigkeit wählen
- Fragen und Antworten mischen (optional)
- **Timer** pro Frage (optional, 0 = kein Timer)
- Erklärungen direkt nach jeder Frage anzeigen (optional)
- Fortschrittsbalken während des Quiz

### Auswertung
- Prozentwert mit animiertem Score-Ring
- Richtig/Falsch-Statistik
- Detailübersicht aller Fragen mit Nutzerantwort und richtiger Antwort
- Quiz nochmal spielen oder neue Einstellungen wählen

---

## 📋 CSV/Excel-Format

| Spalte | Beschreibung | Pflicht |
|---|---|---|
| `question` | Fragetext | ✓ |
| `type` | `single` \| `multiple` \| `boolean` \| `text` | ✓ |
| `option1` … `option6` | Antwortoptionen | für single/multiple |
| `correct` | Richtige Antwort(en); bei mehreren mit `;` trennen | ✓ |
| `category` | Kategorie (frei wählbar) | – |
| `difficulty` | `leicht` \| `mittel` \| `schwer` | – |
| `explanation` | Erklärungstext | – |

---

## 📦 Datenmodell (intern)

```json
{
  "id": "q_abc123",
  "type": "single",
  "question": "Was ist die Hauptstadt von Frankreich?",
  "options": ["Berlin", "Madrid", "Paris", "Rom"],
  "correctAnswers": ["Paris"],
  "category": "Geografie",
  "difficulty": "leicht",
  "explanation": "Paris ist die Hauptstadt Frankreichs."
}
```

---

## 📚 Excel-Import: verwendete Bibliothek

**SheetJS (xlsx)** – geladen via CDN (`xlsx@0.18.5`)

- Vollständig client-seitig, keine Daten werden gesendet
- Liest `.xlsx` und `.xls` direkt im Browser via `FileReader`
- Konvertiert das erste Tabellenblatt in JSON-Zeilen mit `sheet_to_json`
