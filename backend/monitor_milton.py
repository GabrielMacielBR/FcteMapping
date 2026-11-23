"""Exportação opcional e limitada; a rede do monitor nunca bloqueia o chat."""
import logging
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
from queue import Full, Queue
from threading import Thread
from time import monotonic
from uuid import uuid4

import httpx

from .consultas_rag import cabecalhos_integracao


contexto = ContextVar('milton_trace', default=None)


class Monitor:
    def __init__(self, settings):
        self.fila = None
        if settings.g09_monitor_ativo and settings.g09_api_url and settings.g09_api_token.get_secret_value():
            self.fila = Queue(maxsize=512)
            url = settings.g09_api_url.rstrip('/')
            headers = cabecalhos_integracao(url, settings.g09_api_token.get_secret_value().strip())
            Thread(target=self._enviar, args=(url, headers), daemon=True).start()

    def _enviar(self, url, headers):
        with httpx.Client(timeout=3, headers=headers) as cliente:
            while True:
                evento = self.fila.get()
                try:
                    cliente.post(url + '/api/v1/monitor/eventos', json=evento).raise_for_status()
                except httpx.HTTPError as erro:
                    logging.getLogger(__name__).warning('Evento do monitor não entregue (%s)', type(erro).__name__)

    def publicar(self, evento):
        if self.fila is not None:
            try:
                self.fila.put_nowait(evento.copy())
            except Full:
                pass


@contextmanager
def etapa(nome):
    atual = contexto.get()
    if not atual:
        yield {}
        return
    monitor, trace, parent = atual
    span = str(uuid4())
    evento = dict(trace=trace, span=span, parent=parent, etapa=nome, estado='executando',
                  inicio=datetime.now(timezone.utc).isoformat())
    token = contexto.set((monitor, trace, span))
    inicio = monotonic()
    monitor.publicar(evento)
    try:
        yield evento
        evento['estado'] = 'erro' if evento.get('detalhe') == 'unavailable' else 'concluído'
    except BaseException:
        evento['estado'] = 'erro'
        raise
    finally:
        evento['ms'] = round((monotonic()-inicio)*1000)
        monitor.publicar(evento)
        contexto.reset(token)
