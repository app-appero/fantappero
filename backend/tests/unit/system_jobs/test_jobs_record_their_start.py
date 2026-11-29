"""Ogni job del catalogo segna la sua partenza (QA 28→29/11, area 11).

Il beat riparte dall'ultima partenza salvata in `system_jobs.last_started_at`, e il pannello
mostra «Mai eseguito» finché quel campo è vuoto. Lo scrive `allow_periodic`, che il task del job
deve chiamare con la chiave del catalogo. «Medie e Valore di mercato» non lo faceva: girava a
ogni ora, ignorava l'interruttore del pannello e restava «Mai eseguito».
"""

from __future__ import annotations

import inspect

import pytest

from system_jobs.catalog import SYSTEM_JOBS


@pytest.mark.parametrize("spec", SYSTEM_JOBS, ids=lambda spec: spec.key)
def test_il_task_di_ogni_job_del_catalogo_cita_la_sua_chiave(spec) -> None:
    """La chiave del job compare nel modulo del suo task, dove si chiama `allow_periodic`."""
    from app.worker import celery_app

    task = celery_app.tasks[spec.task]
    source = inspect.getsource(inspect.getmodule(task.run))

    assert "allow_periodic" in source, f"{spec.task} non chiama allow_periodic"
    assert f'"{spec.key}"' in source, (
        f"{spec.task} non cita «{spec.key}»: senza allow_periodic il job ignora l'interruttore "
        "del pannello e resta «Mai eseguito»"
    )
