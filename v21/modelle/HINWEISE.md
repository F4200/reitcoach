# Modelle in v21/

Alle fünf Modelle stehen unter der Apache License 2.0 (Text: `LIZENZ-Apache-2.0.txt`).
Die Dateien sind nach ONNX umgewandelt. Die Gewichte sind unverändert, es wurden keine eigenen Daten zum Lernen benutzt.

| Datei | Aufgabe | Herkunft | Lizenz | Trainingsdaten laut Anbieter |
|---|---|---|---|---|
| `pferd_yolox_tiny_256.onnx` | Pferderahmen (und Mensch) | YOLOX-Tiny, Megvii, https://github.com/Megvii-BaseDetection/YOLOX, Eingang auf 256x256 festgelegt | Apache 2.0, Copyright (c) 2021-2022 Megvii Inc. | COCO |
| `reiterin_rtmpose_t_aic.onnx` | Körperpunkte der Reiterin (17 Punkte, COCO-Reihenfolge) | RTMPose-t, OpenMMLab MMPose, https://github.com/open-mmlab/mmpose, Fassung AIC+COCO, 256x192 | Apache 2.0, Copyright (c) OpenMMLab | COCO und AI Challenger |
| `kopf_rtmdet_ins_tiny_320.onnx` | Umriss des Pferdes für die Kopfhaltung (1x je Sekunde) | RTMDet-Ins Tiny, OpenMMLab MMDetection, https://github.com/open-mmlab/mmdetection, nur Klassen Pferd und Mensch, 320x320 | Apache 2.0, Copyright (c) OpenMMLab | COCO, Vortraining mit ImageNet |
| `beine_rtmdet_ins_tiny_256.onnx` | Umriss des Pferdes für den Beintakt (jedes Bild ab Trabtempo) | wie `kopf_rtmdet_ins_tiny_320.onnx`, gleiche Gewichte, Eingang 256x256 | Apache 2.0, Copyright (c) OpenMMLab | COCO, Vortraining mit ImageNet |
| `pferd_rtmdet_ins_tiny_192.onnx` | Ein Modell für Pferderahmen, Beine und Kopfhaltung (App ab v2.2.0 und `geschwindigkeit2.html`) | wie `beine_rtmdet_ins_tiny_256.onnx`, gleiche Gewichte. Geändert: Eingang auf 192x192 festgelegt, Rasterpunkte und Maskengröße dafür angepasst | Apache 2.0, Copyright (c) OpenMMLab | COCO, Vortraining mit ImageNet |

Hinweise:
- Die Bilder in COCO stammen von Flickr und haben unterschiedliche Lizenzen. Für AI Challenger und das ImageNet-Vortraining sind die Nutzungsbedingungen der Daten nicht abschließend geklärt. Die Lizenz der Gewichte (Apache 2.0) ist davon getrennt zu sehen. Vor einer kommerziellen Nutzung sollte das jemand mit Fachwissen prüfen.
- Austauschbar: In `core.js` steht `MODELLE` mit einer Einstellung je Aufgabe (`pferd`, `reiterin`, `kopf`, `beine`). Dort stehen Datei, Art der Ausgabe und Eingangsgröße.
- v21/ lädt keine YOLO-Dateien.
