# Lasttest mit 150 Teilnehmenden – 16. Dezember 2026

**Beide Durchläufe sind fehlgeschlagen. Ein zuverlässiger Betrieb mit 150
gleichzeitig antwortenden Teilnehmenden ist damit nicht bestätigt.**

Der erste Test startete um 21:26 Uhr, der Vergleich um 21:27 Uhr
(Europe/Berlin). Beide verwendeten 150 künstliche Personen, alle neun Teams,
Statusabfragen etwa alle 1,5 Sekunden und zwei Realtime-Bildschirme. Die
Antwort-RPC wurde bei Verbindungsfehlern bis zu zweimal wiederholt, mit den
250/500-ms-Abständen der aktuellen App. Für die Antworten stand ein
600-Sekunden-Fenster zur Verfügung; Fristablauf verursachte die Fehler nicht.

Die Tests verwendeten temporäre Kopien der aktuell installierten
Supabase-Funktionen und Demo-Fragen auf demselben Projekt. Produktive
Einstellungen und Fragen wurden nicht geändert.

## Ergebnisse

| Prüfung | Standard-Ausführung | Vergleich außerhalb der Sandbox |
| --- | --- | --- |
| Registrierungen | 150/150 | 150/150 |
| Live-Bildschirme verbunden | 2/2 | 2/2 |
| Frage an alle Personen geliefert | Ja | Ja |
| Frage sichtbar für 95 Prozent | 3,217 Sekunden | 3,203 Sekunden |
| Erste Antwort bestätigt | 61/150 | 68/150 |
| Passende Antwortzeilen in der Testdatenbank | 61/150 | 68/150 |
| Erste Antworten ohne Bestätigung nach Wiederholungen | 89 | 82 |
| Fehlgeschlagene Antwortversuche insgesamt, inklusive Wiederholungen | 336 | 319 |
| Fehlgeschlagene Statusabfragen | 164/1.752 | 168/1.759 |
| Temporäre Objekte entfernt | Ja | Ja |
| Echte Quizdaten unverändert, durch Prüfsummen geprüft | Ja | Ja |
| Gesamtergebnis | FAIL | FAIL |

Alle protokollierten Anfragefehler waren Verbindungsabbrüche (`ECONNRESET`),
ohne HTTP-Antwort und ohne fachliche Datenbankablehnung. Die unabhängige
Datenbankprüfung funktionierte in beiden Durchläufen: Zum Prüfzeitpunkt lagen
nur die 61 beziehungsweise 68 bestätigten Antworten vor. Die fehlenden
Antworten waren zu diesem Zeitpunkt nicht gespeichert.

Die Tests stoppten nach der unvollständigen ersten Antwortwelle. Korrekturen,
Schätzfragen und Wertung unter 150-Personen-Last wurden daher in diesen
Durchläufen nicht erreicht. Die Sichtbarkeitszeit für 95 Prozent lag außerdem
knapp über dem Testziel von drei Sekunden.

## Datenbank-Stichproben

Alle drei Sekunden wurden über die Management-API die Datenbankverbindungen
und auf Sperren wartende Clients abgefragt. In jedem Durchlauf gelangen acht
Stichproben ohne Fehler.

| Messung | Standard-Ausführung | Vergleich außerhalb der Sandbox |
| --- | --- | --- |
| Konfiguriertes Datenbank-Verbindungslimit | 60 | 60 |
| Höchste beobachtete Anzahl Client-Verbindungen | 22 | 23 |
| Höchste beobachtete Anzahl Clients mit Sperrwartezeit | 0 | 0 |

Diese Stichproben erfassen alle Client-Verbindungen des Projekts. Sie sind
keine kontinuierliche Spitzenmessung: Die Antwortwellen dauerten weniger als
zwei Sekunden und können zwischen den Drei-Sekunden-Abfragen liegen. CPU,
Arbeitsspeicher und die tatsächliche Compute-Größe wurden nicht gemessen.
Aus den Verbindungszahlen allein lässt sich deshalb weder ein Ressourcenengpass
beweisen noch ausschließen. Die 60 Datenbankverbindungen sind keine Grenze
von 60 Teilnehmenden; die HTTP-API verwendet gemeinsame Datenbankverbindungen.

## Einordnung und nächster Schritt

Der Vergleich außerhalb der Sandbox zeigt dieselbe Fehlerklasse. Die
Ausführungs-Sandbox erklärt die Probleme daher nicht allein. Beide Tests
liefen jedoch auf demselben Rechner und über denselben Netzwerkzugang.
Netzwerkpfad, Zwischenstellen und der Hosting-Zugang bleiben mögliche Ursachen;
eine eindeutige Zuordnung ist damit nicht möglich.

Der nächste aussagekräftige Vergleich ist ein Test über einen anderen
Netzwerkzugang oder von mehreren unabhängigen Testrechnern. Parallel sollten
die Supabase-Dashboard-Metriken für CPU, Speicher und Datenbanklast sowie die
Logs zur Testzeit geprüft werden. Erst dann lässt sich eine konkrete
Hosting-Änderung begründen. In dieser Prüfung wurde kein Compute-Upgrade
ausgeführt.

Das Veranstaltungs-WLAN, 150 physische Smartphone-Browser und ein vollständiger
Abend mit allen 13 Runden wurden nicht simuliert. Die zusätzliche App-Prüfung
der eigenen gespeicherten Antwort nach einem Verbindungsfehler ist ebenfalls
nicht Teil des Lastskripts.

## Nachweise

- `qa/supabase-150-review-20261216-load-report.json`
- `qa/supabase-150-review-20261216-network-comparison-report.json`
- `qa/supabase-150-review-20261216-log-diagnostics.json`

### Nachträgliche Prüfung der Supabase-Logs

Die Projektlogs von 21:26 bis 21:30 Uhr wurden anschließend über den aktuellen
Management-API-Logs-Endpunkt aggregiert. Die verfügbaren 4.294 Einträge
enthalten 4.230 HTTP-200-Antworten und vier WebSocket-Upgrades (HTTP 101).
Es sind keine HTTP-Statuscodes ab 400 protokolliert. Die Suche nach bekannten
Meldungen für ausgeschöpfte Datenbankverbindungen, SQL-Timeouts,
Sperrfehler und Speichermangel ergab jeweils null Treffer.

Diese Befunde sprechen eher für den Netzwerkpfad oder den API-Eingang als für
einen nachgewiesenen Datenbankfehler. Sie erlauben keine eindeutige Zuordnung
zwischen dem lokalen Netzwerk, einer Zwischenstelle und der
Supabase-Infrastruktur. CPU und Speicher wurden weiterhin nicht gemessen.
Die Logs sind außerdem kein lückenloser Nachweis: Es erscheinen 128 erfolgreiche
HTTP-Anfragen an Antwort-URLs, während die beiden Tests zusammen 129 Antworten
speicherten. Eine fehlende Logzeile beweist daher nicht, dass eine Anfrage
Supabase überhaupt nicht erreicht hat. Die Aggregation umfasst alle
Projektanfragen im Zeitfenster, keine ausschließlich auf Testanfragen begrenzte
Auswahl.

Das Testskript wurde um optionale Datenbank-Stichproben und eine erneute
Prüfung zuvor nicht lesbarer Antwortzeilen nach dem Ende des Smartphone-Pollings
erweitert. Die Quiz-App und die produktiven Supabase-Funktionen blieben
unverändert. Die Syntaxprüfung (`npm.cmd run check`) war erfolgreich.

Für eine Wiederholung in einer neuen PowerShell:

```powershell
$env:QUIZ_TEST_RPC_RETRIES = '2'
$env:QUIZ_TEST_HTTP_TRANSPORT = 'https'
$env:QUIZ_TEST_HTTP_CONNECTIONS = '600'
$env:QUIZ_TEST_DATABASE_METRICS = '1'
npm.cmd run test:supabase:load -- 150 qa/supabase-150-new-load-report.json
```
