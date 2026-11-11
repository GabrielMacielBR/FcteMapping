"""Exporta registros e fotos pela API protegida do aplicativo, sem chave Supabase."""
import argparse
from datetime import datetime, timezone
from getpass import getpass
import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID
import zipfile

import httpx


def main():
    parser = argparse.ArgumentParser(description='Exportar todas as coletas e fotos para ZIP privado.')
    parser.add_argument('--url', required=True, help='URL HTTPS do aplicativo no Render')
    parser.add_argument('--username', default='equipe')
    parser.add_argument('--output', default=f"coletas-{datetime.now(timezone.utc):%Y%m%d-%H%M%S}.zip")
    args = parser.parse_args()
    url = urlsplit(args.url)
    if (url.scheme != 'https' and not (url.scheme == 'http' and url.hostname in ('127.0.0.1', 'localhost'))
            or url.username or url.password or url.path not in ('', '/') or url.query or url.fragment):
        parser.error('Use a URL HTTPS do app sem caminhos, senhas ou parâmetros; HTTP somente em localhost.')
    output = Path(args.output)
    partial = output.with_suffix(output.suffix + '.partial')
    if output.exists() or partial.exists():
        parser.error('O destino ou arquivo parcial já existe. Escolha outro nome para preservar a cópia anterior.')
    password = getpass('Senha da equipe (não é a chave Gemini/Supabase): ')
    try:
        with httpx.Client(base_url=args.url.rstrip('/'), auth=(args.username, password),
                          timeout=180, follow_redirects=False) as client:
            response = client.get('/api/records')
            response.raise_for_status()
            records = response.json()
            manifest = []
            with zipfile.ZipFile(partial, 'x', compression=zipfile.ZIP_DEFLATED) as archive:
                archive.writestr('records.json', json.dumps(records, ensure_ascii=False, indent=2))
                for record in records:
                    record_id = str(UUID(record['id']))
                    # Principal em <id>.jpg; adicionais em <id>-1.jpg, <id>-2.jpg…
                    for index in range(int(record.get('photo_count') or 1)):
                        path = f'photos/{record_id}.jpg' if index == 0 else f'photos/{record_id}-{index}.jpg'
                        digest = hashlib.sha256()
                        with client.stream('GET', f'/api/records/{record_id}/photo', params={'index': index}) as photo:
                            photo.raise_for_status()
                            with archive.open(path, 'w') as target:
                                for block in photo.iter_bytes():
                                    target.write(block)
                                    digest.update(block)
                        manifest.append({'record_id': record_id, 'index': index, 'photo': path, 'sha256': digest.hexdigest()})
                archive.writestr('manifest.json', json.dumps({
                    'schema_version': 2, 'exported_at': datetime.now(timezone.utc).isoformat(),
                    'photos': manifest,
                }, ensure_ascii=False, indent=2))
            partial.replace(output)
        print(f'Exportados {len(records)} registros com fotos para {output}. Proteja este arquivo.')
    except (httpx.HTTPError, ValueError, KeyError, OSError) as exc:
        # Não imprime exceções HTTP que poderiam conter dados sensíveis de resposta.
        print(f'Exportação incompleta ({type(exc).__name__}). Confira conexão, senha e espaço em disco.')
        print('Se foi criado, o arquivo .partial não é um backup completo. Use outro nome ao repetir.')
        raise SystemExit(1) from None


if __name__ == '__main__':
    main()
