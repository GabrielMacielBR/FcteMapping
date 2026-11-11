# Modelo de detecção de rostos

`face_detection_yunet_2023mar.onnx` — YuNet, de Shiqi Yu, distribuído pelo
[OpenCV Zoo](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet)
sob **licença MIT** (Copyright (c) 2020 Shiqi Yu <shiqi.yu@gmail.com>).

- Tamanho: 232.589 bytes
- SHA-256: `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`
- Origem: `https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx`

Para verificar a cópia local:

```bash
shasum -a 256 config/models/face_detection_yunet_2023mar.onnx
```

O backend usa este arquivo quando ele existe. Sem ele, cai para os cascatas Haar
que acompanham o OpenCV, cuja detecção é bem pior. Nenhum dos dois garante que
todos os rostos sejam encontrados: a censura manual continua sendo a garantia.
