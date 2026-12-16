# Prüfung für 100 Teilnehmende – 16. Dezember 2026

Das Quiz ist funktional für 100 Teilnehmende ausgelegt. Ein zuverlässiger Betrieb
mit 100 gleichzeitig antwortenden Geräten ist mit den aktuellen Messungen
jedoch nicht nachgewiesen. Die größten offenen Punkte betreffen die
Verbindungsstabilität und den Test unter den tatsächlichen Veranstaltungsbedingungen.

## Aktuelle Ergebnisse

Alle Lasttests liefen gegen temporäre Kopien der aktuell installierten
Supabase-Funktionen auf demselben Projekt, mit 100 künstlichen Teilnehmenden,
Statusabfragen etwa alle 1,5 Sekunden und zwei Realtime-Bildschirmen. Es wurden
Demo-Fragen verwendet. Keine Migration wurde auf das echte Quiz angewandt.
In allen fünf Durchläufen wurden die Testobjekte entfernt und Prüfsummen
bestätigten unveränderte echte Fragen, Teilnehmende, Antworten, Admin-Sitzungen
und Live-Daten.

| Test | Ergebnis |
| --- | --- |
| Automatisierte Funktionstests | 71 von 71 erfolgreich |
| Syntax und Fragenprüfung | Erfolgreich, 72 JavaScript-Dateien und Fragenbank geprüft |
| Lokaler Produktionsbuild | Erfolgreich; Supabase-Frontend gebaut |
| 100 gleichzeitige erste Antworten, HTTPS ohne Wiederholungen | 51 von 100 bestätigt; 49 Verbindungsabbrüche (`ECONNRESET`) |
| 100 Teilnehmende, auf zehn HTTP-Verbindungen gebündelt | Alle 300 Abgaben bestätigt: 100 erste Antworten, 100 Korrekturen, 100 Schätzungen. Wertung und Live-Zähler korrekt |
| HTTPS mit zwei Wiederholungen wie in der App, erster Versuch | Unvollständig: zusätzliche Datenbankprüfung brach ab; keine vollständige Antwortwelle im Bericht |
| HTTPS mit zwei Wiederholungen, erneuter Versuch | 69 von 100 ersten Antworten bestätigt; 31 ohne Bestätigung nach den Wiederholungen |
| Node-Fetch mit zwei Wiederholungen | 46 von 100 ersten Antworten bestätigt; 54 ohne Bestätigung nach den Wiederholungen |

Beim ersten Durchlauf erhielten alle 100 Geräte die Frage; 95 Prozent innerhalb
von rund 2,0 Sekunden. Der gebündelte Durchlauf benötigte für die vollständigen
Antwortwellen 2,1 bis 2,7 Sekunden. Er verfehlte aber die selbst gesetzten
Reaktionsziele: Frage sichtbar für 95 Prozent nach 3,7 Sekunden statt höchstens
3 Sekunden, Statusabfragen nach 2,7 Sekunden statt höchstens 2 Sekunden.

Der vorhandene 100-Personen-Bericht vom 14. Dezember war erfolgreich. Die neuen
Ergebnisse belegen deshalb eine schwankende Zuverlässigkeit und keine feste
Grenze unterhalb von 100 Personen. Die Architektur verwendet bereits parallele
Antwortspeicherung, getrennte Sperren pro Person, eine verbindliche
Datenbankfrist und nur zwei Realtime-Verbindungen für die Host-Bildschirme.
Eine weitere Änderung der Punkteberechnung ist aufgrund dieser Messungen
nicht erforderlich.

## Einordnung und Grenzen

- Eine fehlende Bestätigung beweist keinen Datenverlust. Die zusätzliche
  Prüfung der gespeicherten Werte scheiterte in den beiden vollständigen
  Wiederholungs-/Fetch-Durchläufen ebenfalls mit Verbindungsabbrüchen.
- Die Fehler traten auch bei der Management-API auf. Damit ist ihre Ursache
  nicht auf die Antwortfunktion eingegrenzt. Möglich sind der Netzwerkpfad
  des Testrechners, eine Zwischenstelle oder der Hosting-Zugang. Eine
  eindeutige Zuordnung ist mit diesen Messungen nicht möglich.
- Die App wiederholt Netzwerk- und HTTP-5xx-Fehler bereits zweimal. Dieses
  Verhalten wurde in den späteren Durchläufen nachgebildet. Ihre zusätzliche
  Wiederherstellung durch Lesen der gespeicherten Antwort nach einem Fehler
  wurde nicht simuliert.
- Zehn gebündelte Verbindungen erzeugen eine Warteschlange im Testrechner.
  Der erfolgreiche gebündelte Test beweist daher keine 100 gleichzeitigen
  Smartphone-Verbindungen. Node-Fetch ist ebenfalls kein vollständiger
  Smartphone-Browsertest und simuliert dessen HTTP/2-Verhalten nicht.
- Die Tests verwendeten eine 600-Sekunden-Frist, um Backend-Latenz von
  Timerablauf zu trennen. Sie liefen kurz und prüften Antwortwellen für
  Multiple Choice und Schätzungen, keinen gesamten Veranstaltungsabend mit
  100 Personen und allen 13 Runden.
- Das Veranstaltungs-WLAN und Mobilfunkverbindungen wurden nicht getestet.
  Die aktuelle Supabase-Compute-Größe wurde nicht unabhängig verifiziert.
  Die unveränderte historische Kennzeichnung „Nano“ in den ersten beiden
  neuen Rohberichten ist keine aktuelle Messung.

## Priorisierte Verbesserungen

1. **Netzwerk unter Veranstaltungsbedingungen prüfen.** Einen vollständigen
   Probelauf im vorgesehenen WLAN durchführen, mit mehreren unabhängigen
   Testgeräten/-rechnern und möglichst 100 Teilnehmenden. Dabei insbesondere
   gleichzeitige Antworten kurz vor Ablauf, Neuladen und Wiederverbinden
   testen. Netzwerk- und Hosting-Metriken zeitgleich beobachten. Erst damit
   lässt sich zwischen Testumgebung und Hosting unterscheiden. Ein teureres
   Compute-Paket allein behebt einen Netzwerkfehler nicht nachweislich.
2. **Vorhandene Wiederholungen robuster machen.** In
   `public/supabase-transport.js` feste Wartezeiten von 250/500 ms um
   Zufallsabstände ergänzen, damit Geräte nach einer gemeinsamen Störung
   nicht gleichzeitig erneut senden. Explizite Anfrage-Zeitlimits einführen;
   derzeit gibt es dort kein eigenes Abbruchsignal. Wiederholungen und
   anschließende Prüfung der gespeicherten Antwort müssen die verbleibende
   Antwortzeit berücksichtigen. Die Revisionsprüfung und Bestätigung nach
   Speicherung beibehalten. Diese Änderungen beheben die gemessene Ursache
   noch nicht nachweislich und wurden nicht implementiert.
3. **Unnötige Statusabfragen reduzieren.** Aktuell erzeugen 100 Smartphones
   bei etwa 1,5 Sekunden Abstand ohne zusätzliche Latenz rund 67 Abfragen
   pro Sekunde, unabhängig von der Quizphase. Außerhalb offener Fragen
   längere Intervalle verwenden und Hintergrund-Tabs pausieren; beim
   Zurückkehren sofort aktualisieren. Das aktive Frageintervall nicht ohne
   Prüfung der Sichtbarkeitsverzögerung verlängern.
4. **Ablauf und Rückmeldung absichern.** Bei 100 Personen zunächst mindestens
   30 Sekunden Antwortzeit vorsehen, vor Frage 1 alle registrieren und
   Teams kontrollieren. Neue Registrierungen schließen mit dem Start;
   Wiederbeitritt bestehender Personen bleibt möglich. Die vorhandene
   „Answer saved“-Rückmeldung ist entscheidend. Bei fehlender Bestätigung
   muss eindeutig erkennbar bleiben, ob gespeichert oder noch unbestätigt.
   Ergebnisse vor einem Reset exportieren.

## Änderungen dieser Prüfung

Die Quiz-App und der produktive Datenbestand wurden nicht verändert.
`scripts/supabase-load-isolated.mjs` wurde ausschließlich für die Prüfung
erweitert: optionale Wiederholungen und Node-Fetch, getrennte Aufzeichnung von
Fehlversuchen und erfolgreichen Wiederholungen, zusätzliche Prüfung der
gespeicherten Werte sowie Beibehaltung der Antwortmetriken bei Ausfall dieser
Prüfung. Die Compute-Größe wird nicht mehr ungeprüft als „Nano“ angegeben.
Standardmäßig bleiben HTTPS und null Wiederholungen aktiv.

## Nachweise und Wiederholung

- `qa/supabase-100-review-20261216-load-report.json`
- `qa/supabase-100-review-20261216-pooled-report.json`
- `qa/supabase-100-review-20261216-retry-report.json` (unvollständiger Versuch)
- `qa/supabase-100-review-20261216-retry-repeat-report.json`
- `qa/supabase-100-review-20261216-fetch-report.json`
- `qa/supabase-100-current-load-report.json` (historischer Erfolg)

Standardtest in einer neuen PowerShell:

```powershell
npm.cmd run test:supabase:load -- 100 qa/supabase-100-new-load-report.json
```

Mit der Wiederholungspolitik der aktuellen App:

```powershell
$env:QUIZ_TEST_RPC_RETRIES = '2'
npm.cmd run test:supabase:load -- 100 qa/supabase-100-new-retry-report.json
```

Optional für einen Vergleich mit Node-Fetch vor dem Test:

```powershell
$env:QUIZ_TEST_HTTP_TRANSPORT = 'fetch'
```

Für eine Diagnose mit gebündelten HTTPS-Verbindungen vor dem Test:

```powershell
$env:QUIZ_TEST_HTTP_CONNECTIONS = '10'
```

Die Umgebungsvariablen gelten jeweils für die aktuelle PowerShell. Für einen
neuen Standardtest eine neue PowerShell öffnen oder die Testvariablen entfernen.
