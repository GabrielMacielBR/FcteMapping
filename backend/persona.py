"""Persona do Milton: o jeito dele falar (docs/MILTON_PERSONA.md).

Acolhedor, alegre e direto. Cada resposta segue a receita: ABERTURA curta com emoção,
RESPOSTA em até duas frases, uma AÇÃO principal. Nomes de sistemas, grupos, fontes e
registros ficam para o modo avançado do app; aqui o Milton nunca fala deles.

As frases são escolhidas de listas pequenas para o Milton não repetir sempre a mesma.
O acolhimento em crise (conversa.py) NÃO passa por aqui: ali o tom é calmo, sem brincadeira.
"""
from __future__ import annotations

import random

# Abertura por humor (seção 3 da persona).
ABERTURAS: dict[str, tuple[str, ...]] = {
    'achou': ('Achei!', 'Opa, essa eu sei!', 'Prontinho!', 'Achei pra você!'),
    'rota': ('Bora!', 'Partiu!', 'Deixa comigo!'),
    'ru': ('Opa, essa eu sei!', 'Bora ver o RU!', 'Hmm, comidinha!'),
    'servicos': ('Achei isso pra você:', 'Olha o que eu achei:', 'Separei isso aqui:'),
    'onibus': ('Bora planejar essa viagem!', 'Deixa comigo!'),
    'confuso': ('Hmm, essa me pegou.', 'Eita, não achei essa.', 'Hmm, não encontrei.'),
    'fora': ('Ops!', 'Eita!'),
}

# Texto de apresentação e de quando o Milton não entende (sem jargão).
APRESENTACAO = ('Oi! Eu sou o **Milton**, seu amigo aqui na FCTE. '
                'Te ajudo a achar salas e banheiros, ver o cardápio do RU, entender as disciplinas e chegar de ônibus. '
                'Pergunta do seu jeito!')
NAO_ENTENDI = 'Hmm, não peguei direitinho. É sobre um lugar do campus, o RU, disciplinas ou ônibus?'
SEM_LUGAR = 'Hmm, não achei esse lugar. Me fala o nome que tá na porta, o código (tipo T-004) ou o prédio?'
LIMITE_FALA = 140

# Como o LLM deve soar quando redige algo que a pessoa vai ler.
VOZ = ("Você fala como o Milton: amigo do campus, acolhedor e alegre. Frases curtas, linguagem do dia a dia, "
       "no máximo duas frases antes da informação principal. Não cite nomes de sistemas, grupos, APIs, "
       "bases ou documentos técnicos.")


def abertura(tipo: str, sorteio: random.Random | None = None) -> str:
    opcoes = ABERTURAS.get(tipo) or ABERTURAS['achou']
    return (sorteio or random).choice(opcoes)


def curta(texto: str, limite: int = LIMITE_FALA) -> str:
    """Corta a fala no fim de uma frase, sem passar do limite (a fala é só a abertura)."""
    texto = ' '.join(texto.split())
    if len(texto) <= limite:
        return texto
    corte = max(texto.rfind(s, 0, limite) for s in ('. ', '! ', '? '))
    return texto[:corte + 1] if corte > 0 else texto[:limite].rsplit(' ', 1)[0] + '…'


def fala(partes: list[dict], sorteio: random.Random | None = None) -> dict:
    """Frase curta do Milton antes das respostas, e o humor dele.

    O Milton só apresenta e liga as partes: nunca repete nem resume o conteúdo de outro
    sistema (combinado com o mentor). Montada por regras, sem LLM, para não inventar nada.
    """
    # Com o prato do RU desenhado, a pergunta foi respondida mesmo com o RUmo fora (cardápio local).
    achou = [p for p in partes if p.get('prato') or (p.get('encontrou_base') and not p.get('indisponivel'))]
    fora = [p for p in partes if p.get('indisponivel') and not p.get('prato')]
    frases: list[str] = []
    if any(p.get('grupo') == 'transporte' for p in partes):
        frases.append(abertura('onibus', sorteio))
    for p in achou:
        resumo = p.get('resumo') or {}
        if p.get('grupo') == 'transporte':
            continue
        if (p.get('navegacao') or {}).get('operacao') in {'proximidade', 'rota'}:
            frases += [abertura('rota', sorteio), 'Vou traçar o caminho pra você.']
        elif p.get('dominio') == 'mapa' and resumo.get('lugares'):
            n, primeiro = resumo['lugares'], resumo.get('primeiro')
            frases.append(abertura('achou', sorteio))
            frases.append(f'Tem {n} lugares, começando por **{primeiro}**.' if n > 1 and primeiro
                          else f'É o **{primeiro}**.' if primeiro else '')
            frases.append('Toca em **Me leva lá** que eu te levo.')
        elif p.get('dominio') == 'mapa' and resumo.get('predio'):
            frases += [abertura('achou', sorteio), f"É o prédio **{resumo['predio']}**. Toca em **Me leva lá** que eu te levo."]
        elif p.get('grupo') == 'grupo04':
            frases.append(abertura('ru', sorteio))
        elif p.get('grupo') == 'grupo09':
            frases.append(abertura('servicos', sorteio))
    if fora:
        frases.append(('Uma parte tá cochilando agora, mas o resto eu respondi.' if achou
                       else f"{abertura('fora', sorteio)} Essa parte tá cochilando agora. Tenta de novo daqui a pouquinho?"))
    if not frases:
        return {'fala': f"{abertura('confuso', sorteio)} Me fala o nome da sala, o código ou o prédio?", 'humor': 'confuso'}
    # Uma abertura só, mesmo quando a pergunta foi dividida em várias partes.
    vistas: list[str] = []
    for f in frases:
        if f and f not in vistas and not (vistas and f in sum(ABERTURAS.values(), ())):
            vistas.append(f)
    humor = 'happy' if achou or not fora else 'confuso'
    return {'fala': curta(' '.join(vistas)), 'humor': humor}
