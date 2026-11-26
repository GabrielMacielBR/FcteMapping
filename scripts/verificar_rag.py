"""Confere a integração configurada, sem imprimir token nem consumir geração por padrão.

Uso: python -m scripts.verificar_rag [--pergunta 'A biblioteca tem cabines individuais?']
"""
import argparse
import json
from urllib.parse import urlsplit

import httpx

from backend.config import Settings
from backend.consultas_rag import cabecalhos_integracao, normalizar_resposta


def conferir(url, token, pergunta=None, *, transport=None):
    p = urlsplit(url.strip())
    if (not p.hostname or p.scheme not in {'http', 'https'} or p.path not in ('', '/')
            or p.username or p.password or p.query or p.fragment):
        raise ValueError('G09_API_URL deve ser a URL base, sem /perguntar, credenciais ou outros caminhos.')
    if p.scheme != 'https' and p.hostname not in {'localhost', '127.0.0.1', '::1'}:
        raise ValueError('Use HTTPS para a API pública do RAG.')
    if not token:
        raise ValueError('Configure G09_API_TOKEN no backend da coleta.')
    base = url.strip().rstrip('/')
    headers = cabecalhos_integracao(base, token)
    with httpx.Client(headers=headers, timeout=httpx.Timeout(120, connect=10), follow_redirects=False, transport=transport) as client:
        health = client.get(base + '/api/v1/health')
        health.raise_for_status()
        info = health.json()
        if info.get('status') != 'ready':
            raise ValueError('A API respondeu, mas o RAG ainda não está pronto.')
        # Corpo inválido verifica token/rota sem disparar o Gemini.
        sem_token = client.post(base + '/perguntar', headers={'Authorization': ''}, json={})
        if sem_token.status_code != 401:
            raise ValueError('A integração pública precisa recusar consultas sem token (HTTP 401).')
        autenticada = client.post(base + '/perguntar', json={})
        if autenticada.status_code != 422:
            raise ValueError(f'Não foi possível validar token e contrato (HTTP {autenticada.status_code}); confira a integração.')
        resultado = {'api_pronta': True, 'token_validado': True, 'sem_token_rejeitado': True,
                     'perfil': info.get('retrievalProfile'), 'busca': info.get('retrievalMethod'),
                     'reranker': info.get('rerankerEnabled'), 'armazenamento': info.get('vectorStore'),
                     'fontes': info.get('sources'), 'chunks': info.get('chunks')}
        if pergunta:
            r = client.post(base + '/perguntar', json={'pergunta': pergunta, 'contexto': {'campus': 'gama'}, 'max_trechos': 5})
            r.raise_for_status()
            parte = normalizar_resposta(r.json(), 'grupo09')
            if parte['status'] == 'unavailable':
                raise ValueError('A API está acessível, mas não conseguiu responder a consulta.')
            resultado['consulta'] = {k: parte.get(k) for k in ('status', 'resposta', 'fontes', 'request_id', 'modelo')}
        return resultado


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--env-file', help='arquivo privado com G09_API_URL e G09_API_TOKEN; padrão: .env da coleta')
    parser.add_argument('--pergunta', help='opcional: executa uma consulta real, que usa a cota Gemini')
    args = parser.parse_args()
    settings = Settings(_env_file=args.env_file or '.env')
    try:
        resultado = conferir(settings.g09_api_url, settings.g09_api_token.get_secret_value().strip(), args.pergunta)
    except (httpx.HTTPError, ValueError, KeyError) as erro:
        # Não imprimir requisição, cabeçalhos ou detalhes que possam conter credenciais.
        mensagem = str(erro) if isinstance(erro, ValueError) else 'Confira se o Mac, a API e o ngrok estão ligados e se a URL está correta.'
        print(json.dumps({'integracao': 'falhou', 'motivo': mensagem}, ensure_ascii=False))
        return 1
    print(json.dumps(resultado, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
