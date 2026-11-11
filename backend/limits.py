"""Limite de envios por minuto, em memória. Basta para um processo só (Render Free)."""
from collections import deque
from threading import Lock
import time


class RateLimiter:
    def __init__(self, per_minute: int, clock=time.monotonic):
        self.per_minute = per_minute
        self.clock = clock
        self.hits: dict[str, deque] = {}
        self.lock = Lock()

    def check(self, key: str) -> int:
        """0 libera. Acima de 0, quantos segundos esperar."""
        if self.per_minute <= 0:
            return 0
        now = self.clock()
        with self.lock:
            hits = self.hits.setdefault(key, deque())
            while hits and now - hits[0] >= 60:
                hits.popleft()
            if len(hits) >= self.per_minute:
                return max(1, int(60 - (now - hits[0])) + 1)
            hits.append(now)
            if len(self.hits) > 5000:  # chaves de IPs antigos não crescem sem fim
                for stale in [k for k, v in self.hits.items() if not v or now - v[-1] >= 60]:
                    del self.hits[stale]
            return 0
