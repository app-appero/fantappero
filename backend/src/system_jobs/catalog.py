"""Catalogo dei job periodici del beat.

La frequenza e l'accensione di partenza arrivano dalle variabili d'ambiente.
Il pannello operatore le sovrascrive a runtime: il beat rilegge questa
tabella senza un nuovo deploy.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class SystemJobSpec:
    key: str
    task: str
    title: str
    description: str
    enabled_attr: str
    interval_attr: str
    default_interval_seconds: int
    min_interval_seconds: int
    max_interval_seconds: int
    default_enabled: bool = True
    kwargs: dict[str, object] = field(default_factory=dict)
    #: Il giro chiama il fornitore sportivo (API-Football, SportAPI7): consuma la sua quota. Il
    #: pannello lo dice nella finestra «Sei sicuro?» di «Esegui» e «Esegui tutti».
    uses_provider_quota: bool = False
    #: Il giro può mandare avvisi (app, push) ai fantallenatori.
    sends_notifications: bool = False


SYSTEM_JOBS: tuple[SystemJobSpec, ...] = (
    SystemJobSpec(
        key="sports-poll-live",
        task="sports_data.poll_live_window",
        title="Risultati live",
        description=(
            "Durante le partite in corso chiede al provider punteggio, eventi e "
            "statistiche giocatore, poi ricalcola i turni fantasy aperti."
        ),
        enabled_attr="sports_scheduler_enabled",
        interval_attr="sports_poll_live_interval_seconds",
        default_interval_seconds=60,
        min_interval_seconds=15,
        max_interval_seconds=3600,
        default_enabled=False,
        uses_provider_quota=True,
    ),
    SystemJobSpec(
        key="sports-poll-pre",
        task="sports_data.poll_pre_match_window",
        title="Pre-partita",
        description=(
            "Nelle ore prima del calcio d'inizio aggiorna orario e formazioni "
            "ufficiali delle partite ancora non iniziate."
        ),
        enabled_attr="sports_scheduler_enabled",
        interval_attr="sports_poll_pre_interval_seconds",
        default_interval_seconds=900,
        min_interval_seconds=60,
        max_interval_seconds=7200,
        default_enabled=False,
        uses_provider_quota=True,
    ),
    SystemJobSpec(
        key="sports-poll-post",
        task="sports_data.poll_post_match_window",
        title="Dopo la partita",
        description=(
            "A partita finita (o ancora segnata come non iniziata nonostante "
            "l'orario sia passato) aggiorna stato e statistiche di tutti i "
            "campionati e omologa il turno fantasy quando i dati sono completi."
        ),
        enabled_attr="sports_scheduler_enabled",
        interval_attr="sports_poll_post_interval_seconds",
        default_interval_seconds=600,
        min_interval_seconds=60,
        max_interval_seconds=7200,
        default_enabled=False,
        uses_provider_quota=True,
    ),
    SystemJobSpec(
        key="sports-poll-late",
        task="sports_data.poll_late_corrections_window",
        title="Correzioni tardive",
        description=(
            "Nelle 72 ore dopo la fine corregge risultati e statistiche già "
            "pubblicati e ricalcola i turni ancora provvisori."
        ),
        enabled_attr="sports_scheduler_enabled",
        interval_attr="sports_poll_late_interval_seconds",
        default_interval_seconds=3600,
        min_interval_seconds=300,
        max_interval_seconds=86400,
        default_enabled=False,
        uses_provider_quota=True,
    ),
    SystemJobSpec(
        key="fantasy-turns-ensure-upcoming",
        task="fantasy_turns.ensure_upcoming",
        title="Turni in arrivo",
        description=(
            "Crea i turni europei della finestra vicina, ricalcola i cutoff e "
            "apre un turno programmato se il cutoff non è ancora passato."
        ),
        enabled_attr="fantasy_turns_auto_generate_enabled",
        interval_attr="fantasy_turns_auto_generate_interval_seconds",
        default_interval_seconds=3600,
        min_interval_seconds=300,
        max_interval_seconds=86400,
        sends_notifications=True,
    ),
    SystemJobSpec(
        key="fantasy-turns-refresh-full-calendar",
        task="fantasy_turns.refresh_full_calendar_active_leagues",
        title="Calendario stagione",
        description=(
            "Riallinea l'intera stagione di ogni lega attiva: partite, turni "
            "europei e calendario fantallenatori, non solo la finestra vicina."
        ),
        enabled_attr="fantasy_turns_full_refresh_enabled",
        interval_attr="fantasy_turns_full_refresh_interval_seconds",
        default_interval_seconds=21_600,
        min_interval_seconds=3600,
        max_interval_seconds=604_800,
        uses_provider_quota=True,
    ),
    SystemJobSpec(
        key="fantasy-lineups-generate-ai",
        task="fantasy_lineups.generate_ai",
        title="Formazioni IA",
        description=(
            "Schiera le squadre gestite dall'IA sui turni aperti. Non tocca "
            "le formazioni confermate dai fantallenatori umani."
        ),
        enabled_attr="ai_lineups_auto_generate_enabled",
        interval_attr="ai_lineups_auto_generate_interval_seconds",
        default_interval_seconds=1800,
        min_interval_seconds=300,
        max_interval_seconds=86400,
    ),
    SystemJobSpec(
        key="notifications-lineup-reminders",
        task="notifications.send_lineup_reminders",
        title="Promemoria formazione",
        description=(
            "Avvisa in app i fantallenatori che non hanno ancora una formazione "
            "quando il blocco del turno si avvicina."
        ),
        enabled_attr="notifications_lineup_reminder_enabled",
        interval_attr="notifications_lineup_reminder_interval_seconds",
        default_interval_seconds=900,
        min_interval_seconds=60,
        max_interval_seconds=86400,
        sends_notifications=True,
    ),
    SystemJobSpec(
        key="notifications-lineup-lock-reminders",
        task="notifications.send_lineup_lock_reminders",
        title="Promemoria blocco formazione",
        description=(
            "Avvisa in app e con push i fantallenatori prima di ogni prossimo "
            "blocco della formazione (un avviso per blocco)."
        ),
        enabled_attr="notifications_lineup_lock_reminder_enabled",
        interval_attr="notifications_lineup_lock_reminder_interval_seconds",
        default_interval_seconds=300,
        min_interval_seconds=60,
        max_interval_seconds=86400,
        sends_notifications=True,
    ),
    SystemJobSpec(
        key="market-trade-expiry",
        task="notifications.expire_trade_proposals",
        title="Scadenza proposte di scambio",
        description=(
            "Segna come scadute le proposte di scambio oltre la scadenza e avvisa "
            "i due fantallenatori."
        ),
        enabled_attr="notifications_trade_expiry_enabled",
        interval_attr="notifications_trade_expiry_interval_seconds",
        default_interval_seconds=300,
        min_interval_seconds=60,
        max_interval_seconds=86400,
        sends_notifications=True,
    ),
    SystemJobSpec(
        key="notifications-broadcast-dispatch",
        task="notifications.dispatch_broadcasts",
        title="Avvisi programmati",
        description="Invia gli avvisi che un operatore ha programmato per più tardi.",
        enabled_attr="notifications_broadcast_dispatch_enabled",
        interval_attr="notifications_broadcast_dispatch_interval_seconds",
        default_interval_seconds=60,
        min_interval_seconds=30,
        max_interval_seconds=3600,
        sends_notifications=True,
    ),
    SystemJobSpec(
        key="sports-data-sync-catalog",
        task="sports_data.sync_mvp_catalog",
        title="Catalogo campionati",
        description=(
            "Aggiorna competizioni, stagione corrente e club dei campionati "
            "ufficiali, indipendentemente dalle leghe già create."
        ),
        enabled_attr="sports_data_catalog_sync_enabled",
        interval_attr="sports_data_catalog_sync_interval_seconds",
        default_interval_seconds=86_400,
        min_interval_seconds=3600,
        max_interval_seconds=604_800,
        uses_provider_quota=True,
    ),
    SystemJobSpec(
        key="sports-data-sync-fixtures",
        task="sports_data.sync_mvp_fixtures",
        title="Calendario partite",
        description=(
            "Scarica date, orari e stati di tutte le partite della stagione. "
            "Non chiede eventi e voti: quelli restano ai giri live e post-partita."
        ),
        enabled_attr="sports_data_fixtures_sync_enabled",
        interval_attr="sports_data_fixtures_sync_interval_seconds",
        default_interval_seconds=259_200,
        min_interval_seconds=3600,
        max_interval_seconds=604_800,
        kwargs={"include_details": False},
        uses_provider_quota=True,
    ),
    SystemJobSpec(
        key="sports-predicted-lineups",
        task="sports_data.sync_predicted_lineups",
        title="Formazioni probabili",
        description=(
            "Ogni ora controlla le partite non ancora iniziate e scarica "
            "formazioni previste e indisponibili solo di quelle senza dati dal "
            "mattino (dalle 07:00 UTC): ogni partita si aggiorna circa una volta "
            "al giorno. Non sostituisce le formazioni ufficiali."
        ),
        enabled_attr="predicted_lineups_enabled",
        interval_attr="predicted_lineups_interval_seconds",
        default_interval_seconds=3600,
        min_interval_seconds=3600,
        max_interval_seconds=604_800,
        uses_provider_quota=True,
    ),
    SystemJobSpec(
        key="sports-sportapi-lineups",
        task="sports_data.sync_sportapi_lineups",
        title="Formazioni SportAPI7",
        description=(
            "Controlla SportAPI7 (fonte preferita) solo ai punti prima del calcio d'inizio: "
            "circa 48 ore, 24 ore, 3 ore, 90, 60, 45 e 30 minuti. Si ferma dopo la formazione "
            "ufficiale e non chiama mai a partita iniziata. Senza chiave non fa nulla."
        ),
        enabled_attr="sportapi_lineups_enabled",
        interval_attr="sportapi_lineups_interval_seconds",
        default_interval_seconds=600,
        min_interval_seconds=300,
        max_interval_seconds=86_400,
        uses_provider_quota=True,
    ),
    SystemJobSpec(
        key="market-values-refresh",
        task="market.refresh_market_values",
        title="Medie e Valore di mercato",
        description=(
            "Dopo ogni giornata ricalcola le statistiche della stagione in corso, la media "
            "stagionale e il Valore di tutto il listone. Non chiama il fornitore e non fa "
            "nulla se voti e storico non sono cambiati."
        ),
        enabled_attr="market_values_refresh_enabled",
        interval_attr="market_values_refresh_interval_seconds",
        default_interval_seconds=3600,
        min_interval_seconds=600,
        max_interval_seconds=86_400,
    ),
)

SYSTEM_JOBS_BY_KEY: dict[str, SystemJobSpec] = {spec.key: spec for spec in SYSTEM_JOBS}
