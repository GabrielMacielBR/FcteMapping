"""Encaminha viagens de ônibus ao planejador do Google Maps, sem API externa."""
import re
import unicodedata
from urllib.parse import urlencode

from fastapi import FastAPI, Request

CAMPUS = (-48.0445, -15.9893)  # Longitude, latitude da referência do campus.
LINK_GOOGLE = 'https://www.google.com/maps/dir/?' + urlencode({
    'api': 1, 'destination': f'{CAMPUS[1]},{CAMPUS[0]}', 'travelmode': 'transit',
})


def eh_transporte(texto: str) -> bool:
    texto = unicodedata.normalize('NFKD', texto).encode('ascii', 'ignore').decode().lower()
    return bool(re.search(r'\b(onibus|busao|brt|coletivo|transporte publico|linha de onibus|parada de onibus)\b', texto))


async def iniciar_consulta(pergunta: str, contexto: dict) -> dict:
    return {'grupo': 'transporte', 'rotulo': 'Ônibus até a FCTE', 'status': 'answered',
            'encontrou_base': True, 'planejamento_externo': True,
            # Curto (docs/MILTON_PERSONA.md): o Google Maps mostra as linhas, horários e baldeações.
            'resposta': 'Já deixei a FCTE como destino. Lá você escolhe de onde sai e o horário.',
            'fontes': [], 'acoes': [{'rotulo': 'Abrir no Google Maps', 'url': LINK_GOOGLE}]}


def registrar(app: FastAPI, throttle):
    @app.post('/api/transporte/planejar')
    async def planejar(request: Request):
        # Compatibilidade com abas antigas: nenhum GPS recebido é processado ou salvo.
        throttle(request, 'chat')
        return await iniciar_consulta('', {})
