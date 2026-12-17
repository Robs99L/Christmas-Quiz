# Lasttest mit 100 gleichzeitigen Teilnehmenden – 17. Dezember 2026

**Der erste Durchlauf scheiterte, die Wiederholung bestand die funktionalen
Prüfungen und alle Reaktionszeitziele. Ein durchgehend zuverlässiger Betrieb
ist damit weiterhin nicht belegt.**

Beide Tests liefen mit identischen Parametern außerhalb der Ausführungs-Sandbox:
100 künstliche Personen, Statusabfragen etwa alle 1,5 Sekunden, zwei
Realtime-Bildschirme und bis zu zwei Wiederholungen fehlgeschlagener
Antwortanfragen mit den 250/500-ms-Abständen der aktuellen App. Es gab keine
künstliche Begrenzung auf wenige HTTP-Verbindungen; der HTTPS-Pool erlaubte
bis zu 600 Verbindungen.

Die Tests verwendeten temporäre Kopien der aktuell installierten
Supabase-Funktionen auf demselben Projekt und die Demo-Fragen des Repositorys.
Es wurden keine Änderungen an der Quiz-App oder an produktiven
Supabase-Einstellungen vorgenommen.

## Ergebnisse

| Prüfung | Erster Durchlauf | Wiederholung |
| --- | --- | --- |
| Registrierungen | 100/100 | 100/100 |
| Frage von allen Personen empfangen | Ja | Ja |
| Frage sichtbar für 95 Prozent | 1,820 Sekunden | 2,024 Sekunden |
| Erste Antworten bestätigt und in der Datenbank geprüft | 71/100 | 100/100 |
| Korrekturen bestätigt und gespeicherter Endwert geprüft | Nicht erreicht | 100/100 |
| Schätzungen bestätigt und gespeicherter Wert geprüft | Nicht erreicht | 100/100 |
| Wertung, letzte Antworten und Live-Zähler | Nicht erreicht | Bestanden |
| Alle Testziele für Reaktionszeiten erfüllt | Nein | Ja |
| Gesamtresultat | FAIL | PASS |
| Temporäre Testobjekte entfernt | Ja | Ja |
| Echte Quizdaten unverändert, durch Prüfsummen bestätigt | Ja | Ja |

Der erste Durchlauf startete um 09:25 Uhr, die Wiederholung um 09:26 Uhr
(Europe/Berlin). Im ersten Durchlauf waren nach Abschluss der Wiederholungen
nur 71 Antworten gespeichert. Der Test stoppt danach und prüft keine weiteren
Antwortwellen oder Wertungen.

In der Wiederholung wurden alle 300 Abgaben bestätigt: 100 erste Antworten,
100 Änderungen derselben Antworten und 100 Schätzungen. Die vollständigen
Wellen benötigten 1,520, 1,218 und 1,284 Sekunden. Das Testskript prüfte die
gespeicherten Werte, die Wertung der neuesten Antworten und die Antwortzähler
auf beiden Live-Bildschirmen. Korrekturen ersetzen bestehende Antwortzeilen;
300 bestätigte Abgaben sind deshalb keine 300 separaten Antwortzeilen.

## Verbindungsstabilität

Auch die erfolgreiche Wiederholung war nicht frei von Netzwerkfehlern.
233 Antwortversuche brachen mit `ECONNRESET` ab und wurden anschließend
erfolgreich wiederholt. Bei 176 der 300 Abgaben war mindestens eine
Wiederholung erforderlich. Dazu kamen 52 fehlgeschlagene Statusabfragen
von insgesamt 1.521 und zwei fehlgeschlagene Bildschirm-Abfragen.
Alle Personen erhielten letztlich die Frage und deren Auflösung.

Der PASS-Status bedeutet erfolgreiche Abgaben, Speicherung, Wertung und
Reaktionszeiten nach Wiederholungen. Er bedeutet keine fehlerfreie
Übertragung und hebt das FAIL-Ergebnis des ersten Durchlaufs nicht auf.

## Datenbank-Stichproben und Grenzen

Im ersten Durchlauf waren in den verfügbaren Stichproben höchstens 28,
in der Wiederholung höchstens 30 Client-Verbindungen bei einem konfigurierten
Limit von 60 belegt. Es wurden keine auf Datenbanksperren wartenden Clients
beobachtet. Eine beziehungsweise zwei Management-Abfragen zur Erfassung
der Stichproben scheiterten ebenfalls mit `ECONNRESET`.

Diese Abfragen erfolgten alle drei Sekunden und sind keine vollständige
Spitzenmessung der kürzeren Antwortwellen. CPU, Arbeitsspeicher und die aktuelle
Compute-Größe wurden nicht gemessen. Die Daten erlauben deshalb keine
eindeutige Ursachenbestimmung und keine konkrete Empfehlung für ein
Compute-Upgrade.

Beide Tests verwendeten einen Rechner und denselben Netzwerkzugang. Sie
simulieren keine 100 physischen Smartphone-Browser, kein Browser-HTTP/2,
kein Veranstaltungs-WLAN und keinen gesamten Abend mit allen 13 Runden.
Das Antwortfenster wurde auf 600 Sekunden gesetzt, um Netzwerk- und
Backend-Latenz von Fristablauf zu trennen. Die zusätzliche App-Prüfung der
eigenen gespeicherten Antwort nach einem Verbindungsfehler ist nicht Teil
dieses Lastskripts.

## Nachweise

- `qa/supabase-100-review-20261217-load-report.json`
- `qa/supabase-100-review-20261217-repeat-report.json`
