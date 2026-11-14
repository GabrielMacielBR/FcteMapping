"""Login por página (/entrar) com cookie de sessão assinado, no lugar da janela de senha do navegador.

O cookie leva "conta|validade" e uma assinatura HMAC-SHA256. A chave sai de SESSION_SECRET
ou, sem ela, das próprias senhas configuradas: trocar uma senha derruba as sessões abertas.
O cabeçalho Basic continua aceito (scripts, testes e quem já usava).
"""
import base64
import hashlib
import hmac
import secrets
import time

COOKIE = 'fcte_sessao'
DURACAO_S = 30 * 24 * 3600


def chave(accounts: dict[str, str], segredo: str = '') -> bytes:
    if segredo:
        return hashlib.sha256(('fcte-sessao|' + segredo).encode()).digest()
    material = '|'.join(f'{k}:{v}' for k, v in sorted(accounts.items()))
    return hashlib.sha256(('fcte-sessao|' + material).encode()).digest()


def _assinar(k: bytes, corpo: str) -> str:
    return base64.urlsafe_b64encode(hmac.new(k, corpo.encode(), hashlib.sha256).digest()).decode().rstrip('=')


def criar(conta: str, k: bytes, agora: float | None = None) -> str:
    validade = int((time.time() if agora is None else agora) + DURACAO_S)
    corpo = base64.urlsafe_b64encode(f'{conta}|{validade}'.encode()).decode().rstrip('=')
    return f'{corpo}.{_assinar(k, corpo)}'


def conta_do_cookie(valor: str, k: bytes, accounts: dict[str, str], agora: float | None = None) -> str | None:
    """Conta da sessão, se a assinatura confere, não venceu e a conta ainda existe."""
    try:
        corpo, assinatura = valor.split('.', 1)
        if not secrets.compare_digest(assinatura, _assinar(k, corpo)):
            return None
        conta, validade = base64.urlsafe_b64decode(corpo + '=' * (-len(corpo) % 4)).decode().rsplit('|', 1)
        if int(validade) < (time.time() if agora is None else agora) or conta not in accounts:
            return None
        return conta
    except (ValueError, UnicodeError):
        return None


def volta_segura(destino: str | None) -> str:
    """Só caminhos deste site (evita redirecionar para fora pelo ?volta=)."""
    d = (destino or '/coleta').strip()
    if not d.startswith('/') or d.startswith('//') or '\\' in d or '\n' in d or '\r' in d:
        return '/coleta'
    return d
