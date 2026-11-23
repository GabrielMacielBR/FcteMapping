from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Sequence
import warnings

from PIL import Image, ImageDraw, ImageFilter, ImageOps, UnidentifiedImageError

from .faces import Box, FaceRedactor, merge

try:
    import numpy
except ImportError:  # pragma: no cover - sem OpenCV não há detecção automática
    numpy = None

MAX_SIDE = 1600


class ImageError(ValueError):
    pass


@dataclass(frozen=True)
class Sanitized:
    """Resultado do processamento: só isto é guardado ou enviado para a IA."""
    data: bytes
    width: int
    height: int
    faces_blurred: int
    plates_blurred: int
    text_blurred: int
    engine: str


def supported_upload(content_type: str | None, filename: str | None) -> bool:
    mime = (content_type or '').lower()
    if mime in {'image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp'}:
        return True
    return mime in {'', 'application/octet-stream'} and Path(filename or '').suffix.lower() in {'.jpg', '.jpeg', '.jfif', '.png', '.webp'}


def censor(image: Image.Image, boxes: Sequence[Box]) -> None:
    """Pixeliza e borra cada caixa no próprio objeto. Operação não reversível."""
    draw = ImageDraw.Draw(image)
    for box in boxes:
        region = image.crop((box.left, box.top, box.right, box.bottom))
        if region.width < 2 or region.height < 2:
            continue
        block = max(4, min(region.width, region.height) // 6)
        small = region.resize((max(1, region.width // block), max(1, region.height // block)),
                              Image.Resampling.BILINEAR)
        pixelated = small.resize(region.size, Image.Resampling.NEAREST)
        pixelated = pixelated.filter(ImageFilter.GaussianBlur(radius=max(2, block / 2)))
        image.paste(pixelated, (box.left, box.top))
        # Marca visível: quem revisa precisa saber que houve censura naquele ponto.
        draw.rectangle((box.left, box.top, box.right - 1, box.bottom - 1), outline=(255, 255, 255), width=2)


def sanitize_image(raw: bytes, *, redactor: FaceRedactor | None = None,
                   blur_faces: bool = True) -> Sanitized:
    """Reencoda apenas os pixels (nunca EXIF, GPS ou nome de arquivo) e borra rostos.

    Roda no servidor, no momento em que a foto chega. Quem coleta não precisa
    marcar nada: basta enviar a fila.
    """
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(BytesIO(raw)) as image:
                if image.format not in {'JPEG', 'PNG', 'WEBP'}:
                    raise ImageError('Use uma imagem JPEG, PNG ou WebP.')
                if image.width * image.height > 25_000_000:
                    raise ImageError('A imagem excede o limite de 25 megapixels.')
                # JPEG de câmera pode ter poucas centenas de KB e milhões de pixels.
                # Reduzir na decodificação antes de criar cópias RGB e girar por EXIF.
                image.draft(image.mode, (MAX_SIDE, MAX_SIDE))
                image.thumbnail((MAX_SIDE, MAX_SIDE))
                clean = ImageOps.exif_transpose(image).convert('RGB')
                clean.info.clear()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError,
            Image.DecompressionBombWarning) as exc:
        if isinstance(exc, ImageError):
            raise
        raise ImageError('Arquivo inválido ou imagem não suportada.') from None

    width, height = clean.size
    detected: list[Box] = []
    engine = 'desativado' if not blur_faces else (redactor.describe() if redactor else 'unavailable')
    if blur_faces and redactor is not None and redactor.available and numpy is not None:
        detected = merge(redactor.detect(numpy.asarray(clean)))
        if detected:
            # Placa e texto já vêm no tamanho certo; rosto precisa de folga.
            censor(clean, [box.grown(0.25 if box.kind == 'face' else 0.08, width, height)
                           for box in detected])

    output = BytesIO()
    clean.save(output, format='JPEG', quality=85)
    counted = {kind: sum(1 for box in detected if box.kind == kind) for kind in ('face', 'plate', 'text')}
    return Sanitized(data=output.getvalue(), width=width, height=height,
                     faces_blurred=counted['face'], plates_blurred=counted['plate'],
                     text_blurred=counted['text'], engine=engine)


def censor_regions(jpeg: bytes, regions: Sequence[tuple[float, float, float, float]]) -> bytes:
    """Censura manual: regiões em frações da imagem (x, y, largura, altura), de 0 a 1.

    Usada quando o detector deixou passar um rosto ou placa. Sobrescreve a foto
    salva; a versão anterior não é guardada em lugar nenhum.
    """
    try:
        with Image.open(BytesIO(jpeg)) as image:
            image.load()
            clean = image.convert('RGB')
    except (UnidentifiedImageError, OSError, ValueError):
        raise ImageError('A foto salva não pôde ser aberta.') from None
    width, height = clean.size
    boxes = []
    for x, y, w, h in regions:
        left, top = int(max(0.0, x) * width), int(max(0.0, y) * height)
        right, bottom = int(min(1.0, x + w) * width), int(min(1.0, y + h) * height)
        if right - left >= 2 and bottom - top >= 2:
            boxes.append(Box(left, top, right - left, bottom - top, 'face'))
    censor(clean, boxes)
    output = BytesIO()
    clean.save(output, format='JPEG', quality=85)
    return output.getvalue()
