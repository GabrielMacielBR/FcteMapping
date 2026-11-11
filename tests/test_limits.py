from backend.limits import RateLimiter


def test_window_slides():
    now = [0.0]
    limiter = RateLimiter(2, clock=lambda: now[0])
    assert limiter.check('ana') == 0
    assert limiter.check('ana') == 0
    assert limiter.check('ana') > 0
    assert limiter.check('bruno') == 0
    now[0] = 61
    assert limiter.check('ana') == 0


def test_zero_disables():
    limiter = RateLimiter(0)
    assert all(limiter.check('x') == 0 for _ in range(100))
