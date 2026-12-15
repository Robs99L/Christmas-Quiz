# Funktionsprüfung des gesamten Quiztools – 15. Dezember 2026

Die Prüfung ist auf Wunsch des Nutzers **mit dokumentierter Supabase-Einschränkung
abgeschlossen**. Die lokalen Prüfungen und der vollständige Browserablauf gegen
eine isolierte Supabase-Testkopie bestehen. Weitere Supabase-Wiederholungen und
die Bereinigung unterbrochener Testkopien bleiben offen: Die Verwaltungs-API
weist den vorhandenen Zugang mit **HTTP 401 – Invalid access token** ab.

| Prüfung dieses Durchlaufs | Ergebnis |
| --- | --- |
| Automatisierte Tests: Wertung, HTTP-API, Anmeldung, Rejoin, Timer, Bearbeitung, Export und Wiederherstellung | 69 bestanden, 0 Fehler |
| JavaScript-Syntax und Validierung der Fragenbank | Bestanden |
| Produktionsbuild der aktuellen Oberfläche | Bestanden |
| Lokaler Lasttest: 300 Anmeldungen, SSE-Verbindungen und gleichzeitige Antworten | 300/300 gespeichert; alle 300 erhalten Frage und Auflösung |
| Lokale Last: Antwortwelle / p95 aller Requests | 700 ms / 641 ms; 67 erfolgreiche Verbindungswiederholungen |
| Präsentation: alle 13 Fragen und Belastungsfälle in acht Fenstergrößen | 458 Layoutprüfungen bestanden |
| Präsentation über echten Backend-Liveablauf | 78 Prüfungen bestanden, zusätzlich 3 Größenwechsel |
| Beide Rankingansichten mit neun Teams und zehn Personen | 23 Browserszenarien bestanden |
| Excel-Dateiauswahl, Abbruch, Fehlerbehandlung, erneute Auswahl und Import | Bestanden |
| Fragenbearbeitung, erhaltene Entwürfe, Versionskonflikte und Schutz gestarteter Fragen im Browser | Bestanden |
| Supabase-API: alle zwölf Runden plus Tiebreaker, Authentifizierung, Rejoin, Wertung, Export und Reset | Bestanden |
| Vollständiger aktueller Browserablauf gegen Supabase mit synthetischen Testdaten | Bestanden, keine Browserausnahmen |
| Weitere isolierte Migration-, Anmelde-, Team-, Parallel-, Import- und Bearbeitungstests | Wiederholung ausgesetzt; Verwaltungszugang ungültig |
| Neuer Supabase-Lasttest | Ausgesetzt; Verwaltungszugang ungültig |

Die Präsentationsprüfung vergleicht den vollständigen Frage- und Optionstext mit
der Quelldatei. Sie prüft Textgrenzen, versteckte Inhalte, Karten außerhalb des
Bildschirms, überlaufende Bereiche und tatsächliche Scrollbewegung. Fenstergrößen:
1920×1080, 1440×900, 1366×768, 1280×720, 1024×768, 1024×600, 800×900 und 390×844.
Die schmalen Ansichten prüfen alle Frageframes; Smartphone-Ranglisten verwenden
eine eigene gestapelte Darstellung. Lange Erklärungen und Schätzlisten wechseln
automatisch zwischen vollständig geprüften Seiten. Die Fragen und Optionen der
mitgelieferten Excel-Vorlage stimmen mit der geprüften JSON-Fragenbank überein.

Der vollständige Supabase-Browserlauf prüft Host-Anmeldung, QR-Bild, Excel-Import,
gespeicherte Reihenfolge und Zeiten, Smartphone-Anmeldung, Teamkorrektur, Sperre
neuer Anmeldungen nach Quizstart, Antwortänderung, Offline-Rejoin und Neuladen.
Er spielt alle 13 Runden, wechselt zwischen dem Stand nach zwölf Fragen und dem
Endstand, prüft wiederholtes Auflösen, lädt Excel tatsächlich herunter und öffnet
alle fünf Tabellenblätter. Gesamtpunkte, ungerundete Teamdurchschnitte und separate
Tiebreaker-Punkte stimmen mit dem Backend überein. Reset, natürliches Timerende
und ein Verbindungsverlust beim ersten Seitenaufruf bestehen.

Ein überprüftes Beispiel zeigt die Durchschnittswertung: Procurement erreicht
48 Gesamtpunkte bei einem Mitglied und gewinnt mit Durchschnitt 48. Polarix hat
49 Gesamtpunkte bei zwei Mitgliedern und folgt mit Durchschnitt 24,5. Beide Teams
zeigen ihre Tiebreaker-Punkte zusätzlich; fehlende Antworten zählen null.

Die 69 automatisierten Tests umfassen auch alle vorab registrierten Teilnehmer im
Tiebreaker, geteilte Schätzränge mit übersprungenen Folgeplätzen, mehr als zehn
punktberechtigte Antworten, verbleibende Gleichstände, leere Teams, fehlende
Antworten, den eingefrorenen Zwischenstand und Schutz vor doppelter Vergabe.

Die älteren separaten Supabase-Berichte für Anmeldung, Tiebreaker und das neunte
Team wurden bereits am 15. Dezember bestanden. Ihr Datum bleibt erhalten; sie
gelten hier nicht als erfolgreich wiederholte Tests. Unterbrochene aktuelle
Versuche scheiterten zunächst an ECONNRESET. Danach bestätigte eine unabhängige
einfache Leseanfrage den ungültigen Verwaltungstoken.

Der Testhelfer übernimmt jetzt nur Tabellenstruktur und RPC-Code. Er verwendet
die lokale Demo-Fragenbank, künstliche Teilnehmer und ein zufälliges Testpasswort.
Private Fragen, echte Teilnehmer, Antworten und Host-Zugangsdaten werden nicht als
Testdaten kopiert. Vor und nach erfolgreich bereinigten Läufen bestätigen
Datenbank-Prüfsummen unveränderte Produktionsdaten. Es wurde nichts deployt.

Die verbleibenden Testkopien wurden wegen des ungültigen Verwaltungszugangs nicht
vollständig entfernt. Eine spätere Bereinigung und Wiederholung benötigt einen
gültigen SUPABASE_ACCESS_TOKEN in .env.local. Der Nutzer hat ausdrücklich den
Abschluss mit dieser Einschränkung gewählt; weitere Supabase-Arbeiten werden
derzeit nicht ausgeführt. Der lokale Demo-Server auf Port 3000 bleibt erhalten.

Aktuelle Belege: browser-functional-report.json, browser-presentation-ranking-report.json,
presentation-fit-report.json, load-test-report.json, supabase-functional-report.json
und full-tool-report.json. Screenshots und heruntergeladene Demo-Workbooks liegen
unter dem ignorierten Verzeichnis qa/screenshots/.

Automatische Browser- und API-Prüfungen ersetzen keinen Test auf dem tatsächlichen
Beamer und in den Mobilfunk-/WLAN-Bedingungen der Veranstaltung. Ein neuer
Supabase-Kapazitätsnachweis bleibt offen.
