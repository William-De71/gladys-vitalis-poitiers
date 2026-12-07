# Vitalis Poitiers

## Überblick

Diese Integration bringt das **Vitalis-Netz** in Gladys: die Busse von Grand Poitiers. Sie liefert die **nächsten Abfahrten, in Echtzeit korrigiert, mit ihrer Verspätung**, an den Haltestellen deiner Wahl (drei im Formular, bis zu 10 weitere per Schaltfläche), gefiltert nach Linie und Richtung. Jede Haltestelle wird zu einem Gerät, das du auf einem Dashboard anzeigen und in Szenen nutzen kannst.

Die Daten stammen aus den **offiziellen Open Data von Vitalis** (veröffentlicht von Grand Poitiers) unter der Licence Ouverte 2.0 (Etalab): kein Konto und kein Schlüssel anzulegen. Der **Fahrplan** (GTFS) wird einmal am Tag erneut abgefragt, nur bei Änderungen heruntergeladen und von der Integration gespeichert. Die **Echtzeit** (GTFS-RT) des ganzen Netzes wird in **einer einzigen Anfrage für alle verfolgten Haltestellen** gelesen, standardmäßig jede Minute (alle 10 Minuten, wenn keine Haltestelle in der nächsten halben Stunde etwas ankündigt, nachts).

Vitalis liefert die **geschätzte Zeit seiner Busse für die nächsten zwei Stunden**: Diese Abfahrten haben ihre geschätzte Zeit und ihre Verspätung. Die anderen sind der **Fahrplan**, markiert mit „(Fahrplan)“. **Ausfallende Fahrten** und **nicht bediente Haltestellen** (verkürzte Fahrt, Umleitung) werden angezeigt; ein bereits durchgefahrener Bus wird nicht mehr angekündigt, auch wenn er zu früh war.

Vitalis veröffentlicht **keine Verkehrsmeldungen** in seinen Open Data: Die Integration zeigt daher keine an. Die Störungsmeldungen bleiben auf [vitalis-poitiers.fr](https://www.vitalis-poitiers.fr/).

Dies ist eine **Cloud**-Integration: Sie kontaktiert nur `data.gouv.fr` und `data.grandpoitiers.fr` (Fahrplan und Echtzeit). Nichts anderes verlässt dein Netzwerk.

## Voraussetzungen

- Gladys Assistant 5.3.0 oder neuer.
- Sonst nichts: Die Open Data von Vitalis brauchen kein Konto.

## Konfiguration

| Feld                | Was eintragen                                                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Haltestelle 1, 2, 3 | Der Name der Haltestelle, wie er dort steht („Notre-Dame“, „Gare Grand Cerf“), oder die Kennung eines Bahnsteigs („20187“). |
| Linie               | Nur diese Linie: „1“, „2A“, „11“, „E“, „N2B“. Leer: alle Linien der Haltestelle.                                            |
| Richtung            | Nur die Ziele mit diesen Wörtern: „Glières“, „Milétrie \| Futuroscope“. Leer: beide Richtungen.                             |
| Lesen der Echtzeit  | Alle 30 Sekunden, jede Minute, alle 2 Minuten oder alle 5 Minuten.                                                          |
| Sprache der Texte   | Namen der Geräte, Zusammenfassungen und Ausgaben der Szenen. Haltestellennamen und Ziele bleiben auf Französisch.           |

Eine Haltestelle fasst die Bahnsteige eines Namens an einem Ort zusammen: „Notre-Dame“ liefert die Busse beider Richtungen. Derselbe Name an zwei Orten ergibt zwei Haltestellen: Ihre Linien unterscheiden sie. Die Schaltfläche **Haltestelle suchen** liefert die Haltestellen mit einigen Wörtern, mit den Kennungen ihrer Bahnsteige und ihren Linien („Gare Grand Cerf [20001, 20002] → 2A, 2B, 13, N2B, O“). Einige Wörter reichen, wenn nur eine Haltestelle sie enthält. **Verbindung testen** fragt den Fahrplan erneut ab und liest jede Haltestelle sofort.

Eine Linie wird wie auf dem Bus geschrieben: „1“ bis „35“, „2A“ und „2B“ (die Pictaviennes), „1E“, „A“ bis „E“, die Noctambus „N2A“, „N2B“, „N11“, die Schullinien („S1“, „P20“…). Die Routenkennungen von Vitalis sind andere Zahlen („114“ ist die Linie 1): Gib immer den Namen ein. Haltestellen **auf Bestellung** (der Flex’e-bus, manche Abendfahrten der Linien 10, 11, 13, 27…) werden nie als Abfahrten angekündigt, und eine nur auf Bestellung bediente Linie wird nicht angeboten.

Mehr Haltestellen als die drei des Formulars (Zuhause, Arbeit, Schule…): **Haltestelle hinzufügen** nimmt dieselben drei Felder — Haltestelle, Linie, Richtung — und verfolgt bis zu 10 weitere Haltestellen. **Haltestellen auflisten** zeigt alle verfolgten Haltestellen nummeriert; **Haltestelle entfernen** nimmt diese Nummer (oder den Namen). Die hinzugefügten Haltestellen werden in der Konfiguration von Gladys gespeichert, also auch in seinen Sicherungen.

## Verwendung

### Geräte

Lege im Tab **Entdecken** die gewünschten Geräte an: **Vitalis \<Haltestelle\>**, mit der nächsten Abfahrt als Text („1 → Les Glières · 3 Min. (+1 Min. Verspätung)“), der Wartezeit der nächsten und der folgenden Abfahrt (Minuten) und der Verspätung der nächsten (Minuten, nur veröffentlicht, wenn sie in Echtzeit verfolgt wird).

Nachts, ohne Abfahrt in den nächsten drei Stunden, liefert das Gerät die erste Abfahrt des Morgens.

### Dashboard-Widget

![Das Widget der Vitalis-Abfahrten an Notre-Dame (generierte Illustration, kein Screenshot)](https://raw.githubusercontent.com/William-De71/gladys-vitalis-poitiers/main/docs/assets/widgets.de.png)

**Abfahrten in Poitiers**: die nächsten Abfahrten einer Haltestelle, kompakt. Eine Zeile pro Linie und Ziel, mit den nächsten zwei Abfahrten, jede mit ihrer Einheit („2 Min. · 17 Min.“; die Uhrzeit ab einer Stunde Wartezeit: „23:55 · 00:05“). Eine Abfahrt eines anderen Tages nennt ihren Tag („morgen 05:40“) und wird dann allein angezeigt. Innerhalb der Stunde ausfallende Fahrten und nicht bediente Haltestellen werden angezeigt („7 Min. · entfällt 18:58 · 22 Min.“) und färben die Zeile orange, wie eine Verspätung ab 5 Minuten. Ist eine Zeile zu lang, fällt zuerst die übernächste Abfahrt weg, dann die Ausfälle: Die nächste Abfahrt bleibt immer. Die Einstellung **Angezeigte Fahrten** legt die Zahl der Zeilen fest. Wähle eine verfolgte Haltestelle oder gib in den Widget-Einstellungen eine beliebige Haltestelle (und eine Linie) ein. Mit **Mehrere Haltestellen** zeigt ein Widget mehrere Haltestellen-Geräte: Die einer Haltestelle werden unter ihrem Namen zusammengefasst; bei verschiedenen Haltestellen beginnt jede mit einer Zeile mit ihrem Namen.

### Szenen

Auslöser, einmal pro Änderung (die erste Lesung dient nur als Ausgangswert):

- **Vitalis: Abfahrt bald**: Eine Abfahrt einer verfolgten Haltestelle fährt in 2, 3, 5, 10, 15 oder 20 Minuten ab, gerechnet nach ihrer Echtzeit-Schätzung.
- **Vitalis: Abfahrt entfällt**: Eine Fahrt der nächsten Stunde an einer verfolgten Haltestelle entfällt oder bedient die Haltestelle nicht (Umleitung).

Jeder liefert einen fertigen Satz, `{{triggerEvent.data.summary}}`, und seine Werte (Linie, Ziel, Uhrzeit, Verspätung…). Die Aktion **Vitalis: nächste Abfahrten** liefert dieselbe Art von Werten, für eine Nachricht oder eine Bedingung.

Beispiele:

- Wenn die 1 Richtung Les Glières in 10 Minuten an Notre-Dame abfährt → die Flurlampe grün schalten.
- Wenn eine Abfahrt deiner Haltestelle entfällt → die Zusammenfassung vor dem Losgehen aufs Handy schicken.
- Jeden Werktag um 7:30 → die nächsten Abfahrten deiner Haltestelle lesen und vom Küchenlautsprecher ansagen lassen.

### Transport

Nur Cloud: Die Daten kommen aus dem Internet. Der Fahrplan einmal am Tag, die Echtzeit des ganzen Netzes in einer Anfrage.

## Fehlerbehebung

- **„Unbekannt oder mehrdeutig“**: Nutze **Haltestelle suchen** und kopiere den genauen Namen oder eine Bahnsteigkennung; für eine Linie ihren Namen wie auf dem Bus („1“, „2A“, „11“, „N2B“).
- **„(Fahrplan)“ nach einer Abfahrt**: Die Fahrt wird noch nicht in Echtzeit verfolgt (Vitalis sendet die nächsten zwei Stunden); die Uhrzeit ist die des Fahrplans.
- **Keine Abfahrt in der eingegebenen Richtung**: Die Ziele sind die letzten Haltestellen der Fahrten („Les Glières“, „Milétrie Laborit“, „Poitiers Sud“, „Lavoisier“); leere die Richtung, um alle zu sehen.
- **Keine Verkehrsmeldungen**: Vitalis veröffentlicht keine in seinen Open Data; siehe vitalis-poitiers.fr.
- **„Die Open Data von Vitalis antworten nicht“**: Die Integration versucht es bei jeder Lesung erneut; bis dahin kommen die Abfahrten aus dem gespeicherten Fahrplan.
- **Ein Problem melden**: Drücke **Diagnose** und kopiere die Zeilen, die mit „Vitalis diagnostic“ beginnen, aus dem Tab Protokolle in ein GitHub-Issue oder eine Antwort im Forum, mit den Versionen von Gladys und der Integration.
