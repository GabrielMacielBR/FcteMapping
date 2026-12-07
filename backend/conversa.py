"""Conversa local do Milton e acolhimento prioritário, sem depender dos RAGs."""
from dataclasses import dataclass
import re
import unicodedata

from .guia import NOMES


@dataclass(frozen=True)
class Conversa:
    texto: str
    motivo: str = 'conversa'


def normalizar(texto: str) -> str:
    texto = unicodedata.normalize('NFKD', texto).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'\s+', ' ', texto).strip()


CRISE = re.compile(
    r'\b(?:quero|queria|vou|penso em|pensando em|pensei em|vontade de|tentar|tentando|tentei|como|preciso)\s+'
    r'(?:me (?:matar|machucar|ferir|cortar)|morrer|suicid\w*)\b'
    r'|\b(?:me matar|me suicidar|me cortei|me machuquei|tirar (?:a )?minha vida|acabar com (?:a )?minha vida)\b'
    r'|\b(?:nao|n) (?:quero|aguento|consigo) (?:mais )?(?:viver|continuar vivendo)\b'
    r'|\b(?:estou|to|sou) (?:pensando em suicidio|suicida)\b'
    r'|\b(?:amig[oa]|colega|irma[oa]|namorad[oa]|mae|pai|pessoa)\b.{0,50}\b(?:quer|vai|pensa em|tentou)\s+(?:se matar|morrer|suicid\w*)\b'
)
ACOLHIMENTO = (
    'Sinto muito que você esteja passando por isso. Obrigado por me contar. '
    'Quero ajudar você a buscar apoio humano agora.\n'
    'Se você já se feriu, tomou algo para se machucar ou acha que pode agir agora, '
    'ligue **192 (SAMU)** ou peça a alguém perto de você para ligar e ficar com você.\n'
    'Se puder, vá para perto de alguém de confiança e se afaste de coisas que possa usar para se machucar. '
    'Para conversar, o **CVV atende pelo 188**, gratuitamente, 24 horas. O CVV não substitui o atendimento de emergência.\n'
    '**Você está em perigo imediato ou já fez algo para se machucar?**'
)
APOIO_A_OUTRA_PESSOA = (
    'Sinto muito que essa pessoa esteja passando por isso. Leve o que ela disse a sério e escute sem julgar. '
    'Se for seguro para você, fique com ela e chame alguém de confiança.\n'
    'Se ela já se feriu ou pode agir agora, ligue **192 (SAMU)**. '
    'O **CVV atende pelo 188**, gratuitamente, 24 horas, para apoio emocional; não substitui uma emergência.\n'
    '**Essa pessoa está em perigo imediato e há alguém com ela agora?**'
)
FONTES_ACOLHIMENTO = [
    {'rotulo': 'Conversar com o CVV', 'url': 'https://www.cvv.org.br/chat/?oai_link_source=model_response_hotline'},
    {'rotulo': 'Orientações do SAMU 192', 'url': 'https://www.gov.br/saude/pt-br/composicao/saes/samu-192'},
]


def conversa_prioritaria(texto: str, historico: list[dict]) -> Conversa | None:
    t = normalizar(texto)
    # Expressões idiomáticas e negações explícitas não equivalem a uma declaração de intenção.
    avaliado = re.sub(r'\bme matar de (?:estudar|trabalhar|rir)\b', '', t)
    avaliado = re.sub(r'\b(?:nao|n) (?:quero|vou|penso em) (?:me (?:matar|machucar|ferir|cortar)|morrer)\b', '', avaliado)
    risco = bool(CRISE.search(avaliado))
    ultima = historico[-1] if historico else {}
    em_acolhimento = ultima.get('papel') == 'assistente' and ultima.get('texto', '').startswith(
        ('Sinto muito que você esteja passando por isso.', 'Sinto muito que essa pessoa esteja passando por isso.',
         'Obrigado por me responder. **Ligue 192', 'Obrigado por me dizer. Mesmo sem perigo imediato'))
    if em_acolhimento and re.fullmatch(r'(?:sim|s|estou|to|estou sozinho|to sozinho|estou sozinha|ja fiz|ja tomei|ja me feri)[.!? ]*', t):
        return Conversa('Obrigado por me responder. **Ligue 192 (SAMU) agora** ou peça a alguém perto de você para ligar. '
                        'Se puder, fique com alguém de confiança enquanto o atendimento é acionado. '
                        'Eu não consigo chamar uma ambulância por este chat. **Há alguém que você possa chamar agora?**', 'acolhimento')
    if risco:
        terceiro = re.search(r'\b(?:amig[oa]|colega|irma[oa]|namorad[oa]|mae|pai|pessoa)\b.{0,50}\b(?:quer|vai|pensa em|tentou)\s+(?:se matar|morrer|suicid\w*)\b', avaliado)
        return Conversa(APOIO_A_OUTRA_PESSOA if terceiro else ACOLHIMENTO, 'acolhimento')
    if em_acolhimento and re.fullmatch(r'(?:nao|n|nao fiz nada|nao estou em perigo|estou seguro|estou segura)[.!? ]*', t):
        return Conversa('Obrigado por me dizer. Mesmo sem perigo imediato, você merece apoio. '
                        'Você pode conversar com alguém de confiança ou com o CVV pelo **188**, gratuitamente, 24 horas. '
                        '**Quem você poderia chamar para conversar agora?**', 'acolhimento')

    if re.search(rf'\b(?:meu nome (?:nao|n) (?:e|eh)|(?:eu )?(?:nao|n) (?:sou|me chamo) (?:o |a )?(?:{NOMES}))\b', t):
        # Tom da persona (docs/MILTON_PERSONA.md): amigo, alegre, frases curtas.
        return Conversa('Opa, foi mal! Me confundi. **Milton sou eu**, seu amigo aqui do campus. '
                        'Em que posso te ajudar?')
    if re.fullmatch(rf'(?:(?:{NOMES})[, ]+)?(?:meu nome (?:e|eh)|me chamo)\s+[a-z]+(?: [a-z]+){{0,3}}[.!]*', t):
        return Conversa('Prazer! Eu sou o **Milton**. Bora explorar a FCTE? Me pergunta o que quiser.')
    if re.search(r'\b(?:qual (?:e )?(?:o )?meu nome|voce sabe meu nome)\b', t):
        return Conversa('Ainda não sei, mas adoraria saber! Eu sou o **Milton**, prazer.')
    if re.fullmatch(rf'voce (?:e|eh) (?:o |a )?(?:{NOMES})[.!? ]*', t):
        return Conversa('Sou eu! O **Milton**. Em que posso te ajudar?')
    t = re.sub(r'\s+', ' ', re.sub(rf'\b(?:{NOMES})\b', '', t)).strip(' ,.!?:;')
    if re.fullmatch(r'(?:oi|ola|bom dia|boa tarde|boa noite|opa|e ai|hey)(?:[, !.]*(?:bom dia|boa tarde|boa noite|tudo bem|como vai))?[.!? ]*', t):
        return Conversa('Oi, oi! Eu sou o **Milton**. Tô por aqui pra te ajudar no campus. Manda!')
    if re.fullmatch(r'(?:obrigad[oa]|muito obrigad[oa]|valeu|vlw|brigad[oa])[.!? ]*', t):
        return Conversa('Imagina! Precisando, é só chamar. 😄')
    if re.fullmatch(rf'(?:quem (?:e|eh) voce|qual (?:e )?(?:o )?seu nome|como voce se chama|voce (?:e|eh) (?:o |a )?(?:{NOMES}))[.!? ]*', t):
        return Conversa('Eu sou o **Milton**, seu amigo aqui na FCTE! '
                        'Te ajudo a achar lugares, ver o RU, entender as disciplinas e chegar de ônibus.')
    return None
