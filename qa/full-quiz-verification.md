# Funktionsprüfung des gesamten Quiztools – 15. Dezember 2026

Die Funktionsprüfung ist **abgeschlossen; der Kapazitätsnachweis bleibt durch
Verbindungsabbrüche im Testweg eingeschränkt**.
Der neue Verwaltungstoken funktioniert. Alle acht Supabase-Funktionsprüfungen,
die lokalen Prüfungen und der vollständige Browserablauf bestehen. Sämtliche
Testkopien wurden entfernt und die Produktionsdaten blieben unverändert.
Die Lasttests mit 150 und 300 gleichzeitig antwortenden Spielern scheiterten an
TCP-Verbindungsabbrüchen; diese Kapazitäten sind daher nicht nachgewiesen.
Ein Kontrolllauf mit 150 Spielern und zehn HTTP-Verbindungen bestätigt alle
450 Antwortübermittlungen ohne Anfragefehler. Dabei warten Anfragen im Testclient;
dieser Lauf ersetzt keinen Nachweis für 150 gleichzeitig verbundene Geräte.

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
| Isolierte Migration-, Anmelde-, Team-, Parallel-, Import-, Bearbeitungs- und Rankingtests einschließlich vollständigem API-Ablauf | Alle 8 Prüfprogramme bestanden |
| Supabase-Lasttest mit 300 simulierten Spielern | Fehlgeschlagen: viele ECONNRESET-Verbindungsabbrüche |
| Supabase-Lasttest mit 150 simulierten Spielern | Alle erhalten die Frage; erste Antwortwelle nur 11/150 bestätigt, 139 ECONNRESET |
| Wiederholung mit erweitertem Netzwerkzugriff | Ebenfalls fehlgeschlagen; Ursache nicht eindeutig zugeordnet |
| Netzwerkdiagnose mit reinen Leseanfragen | Abbrüche auch ohne Antwortspeicherung und bei einer unabhängigen Website vor Abschluss von TLS |
| Kontrolllauf: 150 Spieler, höchstens 10 HTTP-Verbindungen | Funktional bestanden: 450/450 Antwortübermittlungen, 0 Anfragefehler; zwei Latenzziele knapp verfehlt |
| Bereinigung und Produktionsschutz | 0 Testkopien verbleiben; Produktions-Prüfsummen unverändert |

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

Die Supabase-Prüfungen wurden mit dem neuen Token erneut ausgeführt. Sie prüfen
auch Neuberechnung bereits aufgelöster Tiebreaker, erhaltene Timer und Antworten,
Wiederholbarkeit der Migrationen, alle 24 geteilten Schätzränge und Übereinstimmung
zwischen lokalem Backend, Supabase, Präsentation und Excel. Die Registrierung
bleibt ab Frage 1 in allen Phasen geschlossen; vorhandene Spieler können rejoinen.
Die Paralleltests halten echte Transaktionen offen und prüfen Antwortversionen,
Sperre, Reset und Änderungen, die erst nach dem Timerende ausgeführt werden.

Ein Tiebreaker-Testlauf brach bei 24 parallelen Antworten wegen ECONNRESET ab.
Der Wertungsfall wurde anschließend mit allen 24 Antworten nacheinander bestanden.
Parallele Schreibzugriffe werden separat im bestandenen Paralleltest geprüft;
der Lasttest misst die große gleichzeitige Antwortwelle. Der ursprüngliche Fehler
und die erfolgreiche Wiederholung stehen im Suite-Bericht.

Der erste 300-Spieler-Lasttest wurde vor der Antwortwelle abgebrochen. Im Simulator
wurde dabei ein Fehler korrigiert: Eine neue Kontrollversion wird erst nach einem
erfolgreichen Abruf gespeichert, damit ein fehlgeschlagener Abruf erneut versucht
wird. Anschließend erhielten alle 300 Spieler die Frage. Bei der ersten Antwortwelle
wurden im korrigierten Lauf 156 von 300 Anfragen bestätigt, beim Lauf mit erweitertem
Netzwerkzugriff 6 von 300. Die übrigen Antworten scheiterten an ECONNRESET. Weitere
Antwortänderungen und Schätzrunden unter Last wurden deshalb nicht ausgeführt.
Die Läufe senden die Antwortwelle ohne automatische Antwortwiederholung von einer
Testmaschine und einer öffentlichen IP. Die Abbrüche lassen sich aus diesen
Ergebnissen nicht eindeutig Netzwerk, Hosting oder Testclient zuordnen.

Auch der anschließende 150-Spieler-Test bestand nicht: Alle 150 Teilnehmer sahen
Frage 1, mit p95 1.838 ms. In der gleichzeitigen Antwortwelle wurden 11 Anfragen
bestätigt und 139 durch ECONNRESET unterbrochen. Zusätzlich scheiterten 170 von
1.808 Polling-Anfragen. Der Test sendet Antworten ohne automatische Wiederholung;
die tatsächliche Spieleroberfläche versucht vorübergehend fehlgeschlagene Anfragen
bis zu dreimal. Die fehlenden Bestätigungen beweisen daher nicht, wie viele
Antworten im realen Betrieb dauerhaft fehlen würden. Sie reichen aber nicht für
einen Kapazitätsnachweis. Die Testkopie wurde entfernt; Produktions-Prüfsummen
blieben unverändert.

Für einen belastbaren Nachweis sind ein Vergleichslauf aus einem anderen Netzwerk,
ein Lasttest mit den Wiederholungen der tatsächlichen Oberfläche und eine Probe
im Veranstaltungs-WLAN erforderlich. Ziel: alle 150 Antworten einschließlich
Änderungen gespeichert, korrekte Wertung aller 13 Runden und keine dauerhaft
fehlgeschlagenen Anfragen. Anschließend mit 200 Spielern als Reserve und über die
geplante Veranstaltungsdauer prüfen. CPU, Speicher, Verbindungen und API-Fehler
währenddessen beobachten. Mehr Supabase-Compute kann Ressourcenengpässe reduzieren;
es behebt einen ungeklärten TCP-Verbindungsabbruch nicht nachweislich.

Die anschließende Netzwerkdiagnose reproduziert ECONNRESET bei reinen Abrufen
von `quiz_live.control_revision`, ohne Spielerantworten oder Wertungslogik.
150 parallele Anfragen wurden mit beiden HTTP-Implementierungen wiederholt nur
32-mal bestätigt; ein späterer 64-Anfragen-Lauf bestand jedoch vollständig.
Die Grenze ist damit nicht als feste 32-Verbindungen-Grenze bewiesen. An einer
unabhängigen öffentlichen Website wurden 47 von 64 Verbindungen nach TCP-Aufbau,
aber vor Abschluss von TLS zurückgesetzt. Die Testumgebung besitzt konfigurierte
Proxy-Variablen. Diese Befunde sprechen stark für ein Problem mit hoher
Verbindungsparallelität im Netzwerk-/Proxyweg der Testumgebung. Die genaue
Komponente ist nicht identifiziert. Einzelabrufe und der Verwaltungstoken bestehen.

Der Verwaltungstoken authentifiziert ausschließlich die Verwaltungs-API für
Aufbau, Migration und Bereinigung. Spieleranfragen verwenden den öffentlichen
Projektschlüssel; sie enthalten den Verwaltungstoken nicht. Seine Erneuerung
erklärt die Antwortabbrüche daher nicht. Die früheren erfolgreichen 200-Spieler-
Läufe vom 7. Dezember bleiben erhalten; die aktuellen Befunde beweisen keinen
Kapazitätsverlust des Supabase-Projekts.

Ein weiterer isolierter Kontrolllauf begrenzt über `QUIZ_TEST_HTTP_CONNECTIONS=10`
nur den HTTP-Verbindungspool des Simulators. Alle 150 Spieler erhalten die Frage;
alle 450 ersten Antworten, Änderungen und Schätzantworten werden bestätigt und
korrekt gewertet. 2.087 Polling-Anfragen sind fehlerfrei. p95 der Fragezustellung
liegt bei 3.214 ms statt Ziel 3.000 ms, Polling bei 2.018 ms statt Ziel 2.000 ms.
Die funktionale Prüfung besteht, die Latenzziele nicht vollständig. Wartende
Anfragen im Client begrenzen die Aussage zur tatsächlichen Geräteparallelität.
Testobjekte wurden entfernt, Produktions-Prüfsummen blieben unverändert.

Der Testhelfer übernimmt jetzt nur Tabellenstruktur und RPC-Code. Er verwendet
die lokale Demo-Fragenbank, künstliche Teilnehmer und ein zufälliges Testpasswort.
Private Fragen, echte Teilnehmer, Antworten und Host-Zugangsdaten werden nicht als
Testdaten kopiert. Vor und nach erfolgreich bereinigten Läufen bestätigen
Datenbank-Prüfsummen unveränderte Produktionsdaten. Es wurde nichts deployt.

Vier Kopien der früher unterbrochenen Versuche und eine weitere Kopie des
abgebrochenen Tiebreaker-Laufs wurden gezielt entfernt. Alle späteren Prüfungen
und Lasttests bereinigten ihre Kopien selbst. Die abschließende Datenbankprüfung
bestätigt null verbleibende Testschemas und einen funktionierenden Verwaltungstoken.
Der lokale Demo-Server auf Port 3000 bleibt mit neun Teams erhalten.

Aktuelle Belege: browser-functional-report.json, browser-presentation-ranking-report.json,
presentation-fit-report.json, load-test-report.json, supabase-functional-report.json
supabase-suite-report.json, supabase-300-current-load-report.json,
supabase-300-retry-load-report.json, supabase-300-network-load-report.json,
supabase-150-current-load-report.json, supabase-read-network-report.json,
supabase-150-connection-limited-load-report.json
und full-tool-report.json. Screenshots und heruntergeladene Demo-Workbooks liegen
unter dem ignorierten Verzeichnis qa/screenshots/.

Automatische Browser- und API-Prüfungen ersetzen keinen Test auf dem tatsächlichen
Beamer und in den Mobilfunk-/WLAN-Bedingungen der Veranstaltung. Ein neuer
Supabase-Kapazitätsnachweis bleibt offen.
