"""Censura automática: rostos, placas de veículo e, opcionalmente, blocos de texto.

Tudo roda no servidor, no momento em que a foto chega, sem chamada de rede e sem
nada a fazer por quem coleta.

Nenhum destes detectores acerta sempre. O de rostos é o mais confiável; o de
placas usa cascatas treinadas em placas russas e erra bastante em placa
brasileira; o de texto marca qualquer bloco denso de letras, inclusive placa de
sala, por isso vem desligado. Meça o acerto com `scripts/medir_censura.py`
antes de prometer qualquer coisa a quem for fotografado.
"""
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

try:  # OpenCV é opcional: sem ele o app sobe, mas não censura nada.
    import cv2
    import numpy
except ImportError:  # pragma: no cover - depende do ambiente
    cv2 = None
    numpy = None

Kind = Literal['face', 'plate', 'text']


@dataclass(frozen=True)
class Box:
    """Retângulo em pixels da imagem já redimensionada."""
    left: int
    top: int
    width: int
    height: int
    kind: Kind = 'face'

    @property
    def right(self):
        return self.left + self.width

    @property
    def bottom(self):
        return self.top + self.height

    def area(self):
        return max(0, self.width) * max(0, self.height)

    def intersection(self, other: 'Box'):
        left, top = max(self.left, other.left), max(self.top, other.top)
        right, bottom = min(self.right, other.right), min(self.bottom, other.bottom)
        return max(0, right - left) * max(0, bottom - top)

    def grown(self, factor: float, width: int, height: int):
        """Alarga a caixa: detectores cortam cabelo, queixo e orelhas."""
        extra_x, extra_y = self.width * factor, self.height * factor
        left = max(0, int(self.left - extra_x))
        top = max(0, int(self.top - extra_y * 1.3))
        right = min(width, int(self.right + extra_x))
        bottom = min(height, int(self.bottom + extra_y))
        return Box(left, top, right - left, bottom - top, self.kind)


FaceEngine = Literal['yunet', 'haar', 'unavailable']


def merge(boxes: list[Box], overlap: float = 0.35) -> list[Box]:
    """União simples: caixas muito sobrepostas viram uma só, a maior."""
    kept: list[Box] = []
    for box in sorted(boxes, key=Box.area, reverse=True):
        if any(box.intersection(other) >= overlap * min(box.area(), other.area()) for other in kept):
            continue
        kept.append(box)
    return kept


class FaceRedactor:
    """Detectores carregados uma vez por processo. Nunca fazem chamada de rede."""

    def __init__(self, model_path: Path | None = None, *, plates: bool = True,
                 text: bool = False):
        self.engine: FaceEngine = 'unavailable'
        self.reason = 'Instale opencv-python-headless para habilitar a censura automática.'
        self.plates_enabled = plates
        self.text_enabled = text
        self._yunet = None
        self._cascades: list = []
        self._plate_cascades: list = []
        if cv2 is None:
            return
        base = Path(getattr(cv2.data, 'haarcascades', '') or '')
        if plates:
            for name in ('haarcascade_russian_plate_number.xml',
                         'haarcascade_license_plate_rus_16stages.xml'):
                cascade = self._load_cascade(base / name)
                if cascade is not None:
                    self._plate_cascades.append(cascade)
        if model_path and Path(model_path).is_file():
            try:
                self._yunet = cv2.FaceDetectorYN.create(
                    str(model_path), '', (320, 320),
                    score_threshold=0.6, nms_threshold=0.3, top_k=2000,
                )
                self.engine = 'yunet'
                self.reason = ''
                return
            except cv2.error:
                self._yunet = None
        for name in ('haarcascade_frontalface_alt2.xml', 'haarcascade_profileface.xml'):
            cascade = self._load_cascade(base / name)
            if cascade is not None:
                self._cascades.append((name, cascade))
        if self._cascades:
            self.engine = 'haar'
            self.reason = ('Modelo YuNet ausente: usando cascatas Haar, que erram muito mais. '
                           'Veja config/models/NOTICE.md.')
        else:
            self.reason = ('Esta build do OpenCV não traz cascatas Haar. '
                           'Adicione config/models/face_detection_yunet_2023mar.onnx.')

    @staticmethod
    def _load_cascade(path: Path):
        if not path.is_file():
            return None
        cascade = cv2.CascadeClassifier(str(path))
        return None if cascade.empty() else cascade

    @property
    def available(self) -> bool:
        return self.engine != 'unavailable'

    def describe(self) -> str:
        parts = [self.engine]
        if self._plate_cascades:
            parts.append('placas')
        if self.text_enabled:
            parts.append('texto')
        return '+'.join(parts)

    # --- detectores ---

    def _detect_yunet(self, bgr, scale: float) -> list[Box]:
        height, width = bgr.shape[:2]
        self._yunet.setInputSize((width, height))
        found = self._yunet.detect(bgr)[1]
        if found is None:
            return []
        return [Box(int(face[0] / scale), int(face[1] / scale),
                    int(face[2] / scale), int(face[3] / scale), 'face') for face in found]

    def _detect_haar(self, bgr, scale: float) -> list[Box]:
        gray = cv2.equalizeHist(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY))
        flipped = cv2.flip(gray, 1)
        width = gray.shape[1]
        boxes: list[Box] = []
        for name, cascade in self._cascades:
            for x, y, w, h in cascade.detectMultiScale(gray, 1.1, 5, minSize=(24, 24)):
                boxes.append(Box(int(x / scale), int(y / scale), int(w / scale), int(h / scale), 'face'))
            if 'profile' in name:  # perfil só é treinado para um dos lados
                for x, y, w, h in cascade.detectMultiScale(flipped, 1.1, 5, minSize=(24, 24)):
                    mirrored = width - x - w
                    boxes.append(Box(int(mirrored / scale), int(y / scale), int(w / scale), int(h / scale), 'face'))
        return boxes

    def _detect_plates(self, bgr, scale: float) -> list[Box]:
        gray = cv2.equalizeHist(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY))
        boxes: list[Box] = []
        for cascade in self._plate_cascades:
            for x, y, w, h in cascade.detectMultiScale(gray, 1.1, 4, minSize=(40, 14)):
                proportion = w / h if h else 0
                # Placa é um retângulo deitado; descarta o que claramente não é.
                if 1.8 <= proportion <= 6.5:
                    boxes.append(Box(int(x / scale), int(y / scale), int(w / scale), int(h / scale), 'plate'))
        return boxes

    def _detect_text(self, bgr, scale: float) -> list[Box]:
        """Blocos densos de letras, por gradiente e fechamento morfológico."""
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        gradient = cv2.morphologyEx(gray, cv2.MORPH_GRADIENT, cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3)))
        _, binary = cv2.threshold(gradient, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
        joined = cv2.morphologyEx(binary, cv2.MORPH_CLOSE,
                                  cv2.getStructuringElement(cv2.MORPH_RECT, (18, 5)))
        contours, _ = cv2.findContours(joined, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        height, width = gray.shape[:2]
        boxes: list[Box] = []
        for contour in contours:
            x, y, w, h = cv2.boundingRect(contour)
            proportion = w / h if h else 0
            fill = cv2.countNonZero(binary[y:y + h, x:x + w]) / max(1, w * h)
            if w < 30 or h < 10 or proportion < 1.5 or fill < 0.18:
                continue
            if w * h > 0.35 * width * height:  # bloco gigante quase nunca é texto
                continue
            boxes.append(Box(int(x / scale), int(y / scale), int(w / scale), int(h / scale), 'text'))
        return boxes

    def detect(self, rgb) -> list[Box]:
        """Recebe um array RGB (numpy) e devolve as caixas a censurar, em pixels."""
        if not self.available or rgb is None or cv2 is None:
            return []
        bgr_full = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        height, width = bgr_full.shape[:2]
        boxes: list[Box] = []
        # Duas escalas: a menor acha rostos grandes de perto, a maior acha rostos ao fundo.
        for longest in (1024, 512):
            scale = min(1.0, longest / max(width, height, 1))
            bgr = (bgr_full if scale >= 1.0
                   else cv2.resize(bgr_full, (max(1, int(width * scale)), max(1, int(height * scale))),
                                   interpolation=cv2.INTER_AREA))
            try:
                found = self._detect_yunet(bgr, scale) if self.engine == 'yunet' else self._detect_haar(bgr, scale)
                if self._plate_cascades:
                    found += self._detect_plates(bgr, scale)
                if self.text_enabled and scale >= 1.0 or (self.text_enabled and longest == 1024):
                    found += self._detect_text(bgr, scale)
            except cv2.error:
                continue
            boxes.extend(box for box in found if box.area() > 0)
            if scale >= 1.0:
                break
        return merge(boxes)
