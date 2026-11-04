from io import BytesIO
from pathlib import Path
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError


class ImageError(ValueError):
    pass


def supported_upload(content_type: str | None, filename: str | None) -> bool:
    mime = (content_type or '').lower()
    if mime in {'image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp'}:
        return True
    return mime in {'', 'application/octet-stream'} and Path(filename or '').suffix.lower() in {'.jpg', '.jpeg', '.jfif', '.png', '.webp'}


def sanitize_image(raw: bytes) -> bytes:
    """Reencode pixels only; never forward EXIF, GPS, filenames or other metadata."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(BytesIO(raw)) as image:
                if image.format not in {'JPEG', 'PNG', 'WEBP'}:
                    raise ImageError('Use uma imagem JPEG, PNG ou WebP.')
                if image.width * image.height > 25_000_000:
                    raise ImageError('A imagem excede o limite de 25 megapixels.')
                image.load()
                pixels = ImageOps.exif_transpose(image).convert('RGB')
                pixels.thumbnail((1600, 1600))
                clean = Image.new('RGB', pixels.size)
                clean.paste(pixels)
                output = BytesIO()
                clean.save(output, format='JPEG', quality=85)
                return output.getvalue()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError,
            Image.DecompressionBombWarning) as exc:
        if isinstance(exc, ImageError):
            raise
        raise ImageError('Arquivo inválido ou imagem não suportada.') from None
