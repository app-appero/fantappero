from __future__ import annotations

from sports_data.predicted import sportapi_coverage_boot as boot


class _Redis:
    def __init__(self, acquired: bool = True) -> None:
        self.acquired = acquired
        self.calls: list[tuple] = []

    def set(self, *args, **kwargs):
        self.calls.append((args, kwargs))
        return self.acquired


def test_non_parte_senza_variabile() -> None:
    called: list[int] = []
    thread = boot.maybe_start({}, redis_factory=_Redis, measure=lambda: called.append(1))
    assert thread is None
    assert called == []


def test_non_parte_se_gia_eseguita() -> None:
    called: list[int] = []
    redis = _Redis(acquired=False)
    thread = boot.maybe_start(
        {boot.ENV_FLAG: "1"}, redis_factory=lambda: redis, measure=lambda: called.append(1)
    )
    assert thread is None
    assert called == []


def test_parte_una_volta_con_chiave_e_ttl() -> None:
    called: list[int] = []
    redis = _Redis()
    thread = boot.maybe_start(
        {boot.ENV_FLAG: "1"}, redis_factory=lambda: redis, measure=lambda: called.append(1)
    )
    assert thread is not None
    thread.join(5)
    assert called == [1]
    assert redis.calls[0][0][0] == boot.DONE_KEY
    assert redis.calls[0][1] == {"nx": True, "ex": boot.DONE_TTL_SECONDS}


def test_errore_della_misura_non_propaga() -> None:
    def boom() -> None:
        raise RuntimeError("x")

    thread = boot.maybe_start({boot.ENV_FLAG: "1"}, redis_factory=_Redis, measure=boom)
    assert thread is not None
    thread.join(5)


def test_redis_non_raggiungibile_non_parte() -> None:
    def bad():
        raise ConnectionError("no")

    assert boot.maybe_start({boot.ENV_FLAG: "1"}, redis_factory=bad, measure=lambda: None) is None
