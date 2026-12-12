# Vokabeltrainer – Einrichtung

Der Vokabeltrainer ist eine Web-App (PWA). Sie besteht nur aus Dateien (HTML, CSS, JavaScript) und braucht keinen eigenen Server und keine Datenbank. Alle Vokabeln, Profile und der Lernstand bleiben im Browser des jeweiligen Geräts.

## Was die App kann

- **Profile** für jedes Kind, jeweils mit Niveau „Grundschule 3. Klasse“ oder „Gymnasium 5. Klasse (Green Line 1)“.
- **Units** zum An- und Abwählen. Für die Grundschule sind Beispiel-Units dabei (Farben, Zahlen, Tiere, Familie, Schulsachen, Körper, Essen, Kleidung, Wochentage, Wetter). Für Green Line 1 sind absichtlich keine Buchlisten enthalten, die scannt ihr aus eurem eigenen Buch ein.
- **Abfragemodi:** Karteikarten, Eintippen, Multiple Choice und „Hören & schreiben“. Die Richtung Deutsch → Englisch oder Englisch → Deutsch ist umschaltbar. Englische Wörter werden mit der Sprachausgabe des Geräts vorgelesen.
- **Karteikasten mit 5 Fächern:** Ein richtig beantwortetes Wort wandert ein Fach weiter und kommt erst später wieder dran (nach 1, 3, 7, 14 bzw. 30 Tagen). Ein falsches Wort geht zurück in Fach 1. Unter „Fällige“ übt man genau die Wörter, die gerade dran sind. Kleine Tippfehler werden als „fast richtig“ gewertet, Artikel und „to“ bei Verben sind beim Eintippen optional.
- **Scanner:** Vokabelseite fotografieren, die Claude-API erkennt die Wortpaare, danach prüft und korrigiert ihr die Liste und ordnet sie einer Unit zu.
- **Sicherung:** Export und Import als JSON-Datei, z. B. zum Ablegen auf der WD My Cloud oder zum Übertragen auf ein anderes Gerät.

## 1. App bereitstellen über GitHub Pages (empfohlen, kostenlos)

1. Auf **github.com** ein kostenloses Konto anlegen, falls noch keins vorhanden ist.
2. Oben rechts auf **„+“ → „New repository“** klicken. Einen Namen vergeben, z. B. `vokabeltrainer`, Sichtbarkeit **Public** wählen und auf **„Create repository“** klicken.
3. Auf der neuen Seite auf **„uploading an existing file“** klicken. Den **Inhalt** des entpackten Ordners `vokabeltrainer` hineinziehen, also `index.html`, `app.js`, `style.css`, `sw.js`, `manifest.webmanifest` sowie die Ordner `data` und `icons`. Dann unten **„Commit changes“** klicken.
4. Im Repository auf **Settings → Pages** gehen. Bei „Source“ **„Deploy from a branch“** wählen, Branch **main** und Ordner **/ (root)**, dann **Save**.
5. Nach ein bis zwei Minuten ist die App erreichbar unter
   `https://<euer-github-name>.github.io/vokabeltrainer/`

Die App-Dateien enthalten keine Buchvokabeln und keinen API-Schlüssel. Die eingescannten Vokabeln bleiben nur auf euren Geräten.

**Alternative ohne GitHub:** Auf **app.netlify.com/drop** den entpackten Ordner per Drag & Drop hochladen. Netlify gibt sofort eine HTTPS-Adresse aus. Für eine dauerhafte Adresse ein kostenloses Netlify-Konto anlegen.

**Zur WD My Cloud (OS 5):** Für das Ausliefern der App ist sie nicht gut geeignet, weil OS 5 keinen nutzbaren Webserver mehr mitbringt und Kamera, Offline-Modus und Installation eine HTTPS-Adresse brauchen. Als Ablage für die Sicherungsdateien ist sie dagegen ideal.

## 2. Auf Handy, Tablet oder PC installieren

- **iPhone/iPad:** Adresse in **Safari** öffnen → Teilen-Symbol → **„Zum Home-Bildschirm“**.
- **Android:** Adresse in **Chrome** öffnen → Menü (⋮) → **„App installieren“** bzw. „Zum Startbildschirm hinzufügen“.
- **PC/Mac:** In Chrome oder Edge rechts in der Adressleiste auf das Installieren-Symbol klicken.

Danach startet die App wie eine normale App und funktioniert auch ohne Internet. Nur der Scanner braucht eine Verbindung.

Wichtig: Jedes Gerät hat seinen eigenen Speicher. Wer auf zwei Geräten lernt, überträgt die Daten per Export und Import. Gerade auf dem iPhone empfiehlt es sich, die App auf dem Home-Bildschirm zu installieren, weil Safari Daten von nur im Browser geöffneten Seiten nach längerer Nichtnutzung löschen kann.

## 3. Scanner einrichten

1. In der Claude-Konsole (**console.anthropic.com**) unter **„API Keys“** einen Schlüssel erstellen und kopieren. Am besten zusätzlich unter „Limits“ ein monatliches Ausgabenlimit setzen.
2. In der App oben rechts auf **⚙︎ Einstellungen** tippen, den Schlüssel bei **„API-Schlüssel“** einfügen und **„Verbindung testen“** drücken.
3. Modell: **Claude Haiku 5.5** ist voreingestellt und kostet pro Vokabelseite deutlich unter einem Cent. Wenn eine Seite schlecht erkannt wird (z. B. Handschrift), auf **Sonnet 5.5** umstellen.

Der Schlüssel wird nur im Browser des jeweiligen Geräts gespeichert und nur an api.anthropic.com geschickt. Er steht weder in den App-Dateien noch in den Sicherungsdateien. Auf jedem Gerät, auf dem gescannt werden soll, muss er einmal eingetragen werden. Es reicht aber auch, wenn nur ein Elternteil scannt und die Vokabeln per Export an die anderen Geräte weitergibt.

## 4. Vokabeln einscannen

1. Profil öffnen → **„📷 Vokabeln einscannen“**.
2. **„Foto aufnehmen“** oder **„Bild wählen“**. Bis zu 5 Seiten pro Durchgang. Tipps: gerade von oben, gutes Licht, Seite möglichst flach.
3. **„Vokabeln erkennen“** – nach 10 bis 40 Sekunden erscheint die Liste.
4. Einträge prüfen, korrigieren, überflüssige Zeilen mit ✕ löschen.
5. Eine bestehende Unit wählen oder eine neue anlegen (der Unit-Name wird, wenn sichtbar, schon vorgeschlagen) → **„Vokabeln speichern“**. Doppelte Wörter werden übersprungen.

Hinweis zu Green Line: Die Vokabellisten gehören dem Klett-Verlag. Für den privaten Gebrauch in der Familie digitalisieren ist in Ordnung, die Listen bzw. Sicherungsdateien aber nicht öffentlich ins Netz stellen (also nicht ins GitHub-Repository hochladen).

## 5. Sicherung auf der My Cloud

**⚙︎ Einstellungen → „Exportieren“** erzeugt eine Datei `vokabeltrainer-sicherung-<Datum>.json` mit Profilen, Vokabeln und Lernstand. Diese Datei z. B. über die My-Cloud-App oder den Netzwerkordner auf der My Cloud ablegen. Wiederherstellen über **„Importieren“**: Bei einer vollständigen Sicherung fragt die App, ob alles ersetzt oder nur die Vokabeln ergänzt werden sollen.

„Nur Vokabellisten exportieren“ ist praktisch, um die eingescannten Units an ein zweites Gerät oder Kind weiterzugeben, ohne dessen Lernstand zu überschreiben.

## 6. Updates

Wenn eine neue Version der App kommt, einfach die Dateien im GitHub-Repository ersetzen. Die gespeicherten Vokabeln und der Lernstand bleiben dabei erhalten, weil sie im Browser liegen und nicht in den App-Dateien.

## Lokal ausprobieren

Doppelklick auf `index.html` funktioniert eingeschränkt (kein Offline-Modus). Besser im Ordner einen kleinen Webserver starten, z. B. `python3 -m http.server 8000`, und dann `http://localhost:8000` öffnen.
