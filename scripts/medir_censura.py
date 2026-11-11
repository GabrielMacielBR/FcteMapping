"""Mede o acerto da censura automática em fotos reais do campus.

Uso:
    python -m scripts.medir_censura PASTA_DE_FOTOS [--marcacoes rostos.json] [--saida PASTA]

Sem marcações, só gera as fotos censuradas em --saida para conferência visual,
e informa quantos rostos/placas foram achados em cada uma.

Com marcações, calcula quantos rostos marcados por uma pessoa o detector pegou.
O arquivo de marcações é um JSON com uma lista de caixas por foto, em pixels
da foto original:

    {"corredor1.jpg": [[x, y, largura, altura], ...], "sala2.jpg": []}

Foto sem nenhuma pessoa entra com lista vazia: serve para contar falsos alarmes.
Um rosto conta como pego quando ao menos metade da caixa marcada ficou coberta.

As fotos de teste têm rostos reais: guarde-as fora do repositório e apague
depois de medir.
"""
import argparse
import json
from io import BytesIO
from pathlib import Path
import sys

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.config import Settings  # noqa: E402
from backend.faces import Box, FaceRedactor, merge  # noqa: E402
from backend.images import MAX_SIDE, sanitize_image  # noqa: E402

try:
    import numpy
except ImportError:  # pragma: no cover
    numpy = None

EXTENSIONS = {'.jpg', '.jpeg', '.png', '.webp'}


def covered(target: Box, found: list[Box]) -> bool:
    if target.area() == 0:
        return False
    return max((target.intersection(box) for box in found), default=0) >= 0.5 * target.area()


def main():
    parser = argparse.ArgumentParser(description='Medir a censura automática em fotos reais.')
    parser.add_argument('pasta', type=Path)
    parser.add_argument('--marcacoes', type=Path, help='JSON com as caixas dos rostos marcadas à mão')
    parser.add_argument('--saida', type=Path, help='Pasta para gravar as fotos censuradas')
    args = parser.parse_args()

    settings = Settings()
    redactor = FaceRedactor(settings.face_model_path, plates=settings.plate_blur, text=settings.text_blur == 'auto')
    if not redactor.available or numpy is None:
        sys.exit(f'Detector indisponível: {redactor.reason}')
    labels = json.loads(args.marcacoes.read_text(encoding='utf-8')) if args.marcacoes else None
    if args.saida:
        args.saida.mkdir(parents=True, exist_ok=True)

    files = sorted(p for p in args.pasta.iterdir() if p.suffix.lower() in EXTENSIONS)
    if not files:
        sys.exit('Nenhuma foto JPEG, PNG ou WebP na pasta.')
    total_faces = caught = false_alarms = 0
    missed: list[str] = []
    print(f'Detector: {redactor.describe()}\n')
    for path in files:
        raw = path.read_bytes()
        with Image.open(BytesIO(raw)) as image:
            upright = ImageOps.exif_transpose(image).convert('RGB')
        scale = min(1.0, MAX_SIDE / max(upright.size))
        resized = upright.copy()
        resized.thumbnail((MAX_SIDE, MAX_SIDE))
        found = merge(redactor.detect(numpy.asarray(resized)))
        faces = [box for box in found if box.kind == 'face']
        line = f'{path.name}: {len(faces)} rosto(s), {sum(1 for b in found if b.kind == "plate")} placa(s)'
        if labels is not None and path.name in labels:
            targets = [Box(int(x * scale), int(y * scale), int(w * scale), int(h * scale)) for x, y, w, h in labels[path.name]]
            hits = sum(1 for target in targets if covered(target, faces))
            total_faces += len(targets)
            caught += hits
            alarms = sum(1 for box in faces if not any(box.intersection(t) for t in targets))
            false_alarms += alarms
            if hits < len(targets):
                missed.append(path.name)
            line += f' · marcados {len(targets)}, pegos {hits}, falsos {alarms}'
        print(line)
        if args.saida:
            clean = sanitize_image(raw, redactor=redactor)
            (args.saida / f'{path.stem}-censurada.jpg').write_bytes(clean.data)

    if labels is not None:
        print()
        if total_faces:
            print(f'Acerto: {caught} de {total_faces} rostos marcados ({100 * caught / total_faces:.1f}%).')
        print(f'Falsos alarmes: {false_alarms} área(s) borrada(s) sem rosto marcado.')
        if missed:
            print('Fotos com rosto que escapou: ' + ', '.join(missed))
        unlabeled = [p.name for p in files if p.name not in labels]
        if unlabeled:
            print(f'{len(unlabeled)} foto(s) sem marcação ficaram de fora da conta.')
    if args.saida:
        print(f'\nFotos censuradas em {args.saida}. Confira uma a uma.')


if __name__ == '__main__':
    main()
