"""Nome do guia na conversa: é o pet que a pessoa escolheu no app (o Milton é a baratinha).

O app manda o id do pet (`guia` no /api/chat). As frases prontas são escritas com "Milton" e
trocadas aqui, com artigo e contrações ("o **Milton**" -> "a **Capitu**", "do Milton" -> "da Capitu").
"""
from __future__ import annotations

import re
from typing import Literal

GuiaId = Literal['bia', 'capi', 'guara', 'tami', 'bolinha']

# id do pet no app -> (nome, artigo). Mesma lista de frontend/src/pets/index.ts.
GUIAS: dict[str, tuple[str, str]] = {
    'bia': ('Milton', 'o'), 'capi': ('Capitu', 'a'), 'guara': ('Lobato', 'o'),
    'tami': ('Tadeu', 'o'), 'bolinha': ('Bolota', 'a'),
}
# Os nomes, para reconhecer quando a pessoa chama o guia pelo nome ("oi Capitu").
NOMES = '|'.join(n.lower() for n, _ in GUIAS.values())

_CONTRACOES = {'o': {'o': 'o', 'do': 'do', 'ao': 'ao', 'pro': 'pro', 'pelo': 'pelo', 'no': 'no'},
               'a': {'o': 'a', 'do': 'da', 'ao': 'à', 'pro': 'pra', 'pelo': 'pela', 'no': 'na'}}
_ANTES = re.compile(r'\b(O|o|do|ao|pro|pelo|no)(\s+\**)Milton\b')


def nome_do_guia(guia: str | None) -> str:
    return GUIAS.get(guia or 'bia', GUIAS['bia'])[0]


def com_guia(texto: str, guia: str | None) -> str:
    """Troca o Milton pelo guia escolhido, acertando artigo e contrações."""
    nome, artigo = GUIAS.get(guia or 'bia', GUIAS['bia'])
    if nome == 'Milton' or not texto:
        return texto
    tabela = _CONTRACOES[artigo]

    def antes(m: re.Match) -> str:
        palavra = m.group(1)
        nova = tabela[palavra.lower()]
        return (nova[0].upper() + nova[1:] if palavra[0].isupper() else nova) + m.group(2) + nome
    return re.sub(r'\bMilton\b', nome, _ANTES.sub(antes, texto))
