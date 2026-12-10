"""Season-wide sports data sync settings (catalog + fixtures bulk sync).

Senza questo giro periodico, catalogo e calendario fixture restano vuoti
finché un operatore non li sincronizza a mano — e la creazione di una lega
per una nuova stagione trova zero Turni Europei materializzabili finché
qualcuno non lo fa. Questi job girano indipendentemente da qualunque lega.
"""

from __future__ import annotations

from pydantic import Field, SecretStr, field_validator


class SportsDataSyncSettingsMixin:
    """Env knobs for periodic season-wide catalog/fixtures sync."""

    sports_data_catalog_sync_enabled: bool = Field(
        default=True,
        validation_alias="SPORTS_DATA_CATALOG_SYNC_ENABLED",
        description=(
            "When true, Celery beat periodically syncs the MVP competitions "
            "catalog (seasons, is_current flag, clubs)."
        ),
    )
    sports_data_catalog_sync_interval_seconds: int = Field(
        default=86_400,
        validation_alias="SPORTS_DATA_CATALOG_SYNC_INTERVAL_SECONDS",
        ge=3600,
        le=604_800,
        description="How often the MVP catalog sync is enqueued (default daily).",
    )
    sports_data_fixtures_sync_enabled: bool = Field(
        default=True,
        validation_alias="SPORTS_DATA_FIXTURES_SYNC_ENABLED",
        description=(
            "When true, Celery beat periodically syncs the season fixture "
            "calendar for MVP competitions."
        ),
    )
    sports_data_fixtures_sync_interval_seconds: int = Field(
        default=259_200,
        validation_alias="SPORTS_DATA_FIXTURES_SYNC_INTERVAL_SECONDS",
        ge=3600,
        le=604_800,
        description="How often the MVP fixtures calendar sync is enqueued (default every 3 days).",
    )
    predicted_lineups_enabled: bool = Field(
        default=True,
        validation_alias="PREDICTED_LINEUPS_ENABLED",
        description="When true, Celery beat refreshes probable lineups (hourly check).",
    )
    predicted_lineups_interval_seconds: int = Field(
        default=3600,
        validation_alias="PREDICTED_LINEUPS_INTERVAL_SECONDS",
        ge=3600,
        le=604_800,
        description=(
            "How often the probable lineups job checks for stale fixtures (default hourly). "
            "Each fixture is still fetched about once a day: see "
            "PREDICTED_LINEUPS_MIN_AGE_HOURS and PREDICTED_LINEUPS_DAILY_REFRESH_HOUR_UTC."
        ),
    )
    market_values_refresh_enabled: bool = Field(
        default=True,
        validation_alias="MARKET_VALUES_REFRESH_ENABLED",
        description=(
            "When true, Celery beat recomputes current-season history, seasonal averages and "
            "market values of the listone (skips when votes and history did not change)."
        ),
    )
    market_values_refresh_interval_seconds: int = Field(
        default=3600,
        validation_alias="MARKET_VALUES_REFRESH_INTERVAL_SECONDS",
        ge=600,
        le=86_400,
        description="How often the market values refresh is enqueued (default hourly).",
    )
    rapidapi_key: SecretStr | None = Field(
        default=None,
        validation_alias="RAPIDAPI_KEY",
        description="RapidAPI key for FotMob. Unused since 10/12 (FotMob is off): removable.",
    )
    fotmob_base_url: str = Field(
        default="https://fotmob-api.p.rapidapi.com",
        validation_alias="FOTMOB_BASE_URL",
    )
    fotmob_timeout_seconds: float = Field(
        default=20.0,
        validation_alias="FOTMOB_TIMEOUT_SECONDS",
        ge=1.0,
        le=60.0,
    )
    fotmob_max_retries: int = Field(
        default=2,
        validation_alias="FOTMOB_MAX_RETRIES",
        ge=0,
        le=5,
    )
    fotmob_max_lineup_calls: int = Field(
        default=40,
        validation_alias="FOTMOB_MAX_LINEUP_CALLS",
        ge=1,
        le=200,
        description="Cap of lineup requests per sync run.",
    )
    predicted_lineups_min_age_hours: int = Field(
        default=20,
        validation_alias="PREDICTED_LINEUPS_MIN_AGE_HOURS",
        ge=1,
        le=72,
        description=(
            "Skip a fixture whose latest snapshot is newer than this, unless the run is manual."
        ),
    )
    predicted_lineups_daily_refresh_hour_utc: int | None = Field(
        default=7,
        validation_alias="PREDICTED_LINEUPS_DAILY_REFRESH_HOUR_UTC",
        ge=0,
        le=23,
        description=(
            "Morning refresh (UTC hour, after Soccer-Oracle's 06:30 update): the first run at "
            "or after this hour refreshes every fixture whose snapshot is older than it; the "
            "other runs only fetch fixtures with no snapshot since then (about one fetch per "
            "fixture per day). Empty = use PREDICTED_LINEUPS_MIN_AGE_HOURS instead."
        ),
    )
    soccer_oracle_base_url: str | None = Field(
        default=None,
        validation_alias="SOCCER_ORACLE_BASE_URL",
        description="Base URL of the Soccer-Oracle players API. Unset disables the integration.",
    )
    soccer_oracle_players_key: SecretStr | None = Field(
        default=None,
        validation_alias="SOCCER_ORACLE_PLAYERS_KEY",
        description="X-Service-Key for the Soccer-Oracle players API. Never logged or returned.",
    )
    soccer_oracle_timeout_seconds: float = Field(
        default=5.0,
        validation_alias="SOCCER_ORACLE_TIMEOUT_SECONDS",
        ge=1.0,
        le=30.0,
    )
    soccer_oracle_max_retries: int = Field(
        default=1,
        validation_alias="SOCCER_ORACLE_MAX_RETRIES",
        ge=0,
        le=3,
    )
    soccer_oracle_min_confidence: float = Field(
        default=0.6,
        validation_alias="SOCCER_ORACLE_MIN_CONFIDENCE",
        ge=0.0,
        le=1.0,
        description=(
            "Minimum Soccer-Oracle mapping confidence to trust for probable-lineup hints."
        ),
    )
    soccer_oracle_max_lookup_calls: int = Field(
        default=30,
        validation_alias="SOCCER_ORACLE_MAX_LOOKUP_CALLS",
        ge=0,
        le=200,
        description=(
            "Cap of extra /players/lookup-by-ID calls per sync run, for players that "
            "neither Soccer-Oracle's /players/lineups nor our own shirt+surname match "
            "resolved."
        ),
    )

    sportapi7_api_key: SecretStr | None = Field(
        default=None,
        validation_alias="SPORTAPI7_API_KEY",
        description=(
            "RapidAPI key for SportAPI7 (Sofascore data). Optional: without it the source is "
            "off and the sync falls back to Soccer-Oracle / FotMob. Never logged."
        ),
    )
    sportapi7_base_url: str = Field(
        default="https://sportapi7.p.rapidapi.com",
        validation_alias="SPORTAPI7_BASE_URL",
    )
    sportapi7_timeout_seconds: float = Field(
        default=8.0, validation_alias="SPORTAPI7_TIMEOUT_SECONDS", gt=0, le=60
    )
    sportapi7_max_retries: int = Field(
        default=1, validation_alias="SPORTAPI7_MAX_RETRIES", ge=0, le=3
    )
    sportapi7_max_calls_per_run: int = Field(
        default=30,
        validation_alias="SPORTAPI7_MAX_CALLS_PER_RUN",
        ge=0,
        le=500,
        description="Hard cap on SportAPI7 requests (link + lineups) in one sync round.",
    )
    sportapi7_tournament_map: str = Field(
        default="135:23,39:17,140:8,78:35,61:34",
        validation_alias="SPORTAPI7_TOURNAMENT_MAP",
        description=(
            "Our league provider id : Sofascore uniqueTournament id, comma separated. "
            "Default: Serie A, Premier, LaLiga, Bundesliga, Ligue 1."
        ),
    )
    sportapi_lineups_enabled: bool = Field(
        default=True,
        validation_alias="SPORTAPI_LINEUPS_ENABLED",
        description="When true, beat runs the SportAPI7 lineup checks (no-op without the key).",
    )
    sportapi_lineups_interval_seconds: int = Field(
        default=600,
        validation_alias="SPORTAPI_LINEUPS_INTERVAL_SECONDS",
        ge=300,
        le=86_400,
        description="How often the SportAPI7 job looks for fixtures at a check point.",
    )

    @field_validator("sportapi7_api_key", mode="before")
    @classmethod
    def _blank_sportapi7_key(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("rapidapi_key", mode="before")
    @classmethod
    def _blank_rapidapi_key(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("soccer_oracle_base_url", mode="before")
    @classmethod
    def _blank_soccer_oracle_base_url(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("soccer_oracle_players_key", mode="before")
    @classmethod
    def _blank_soccer_oracle_key(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    def resolved_rapidapi_key(self) -> str | None:
        if self.rapidapi_key is None:
            return None
        value = self.rapidapi_key.get_secret_value().strip()
        return value or None

    def resolved_sportapi7_key(self) -> str | None:
        if self.sportapi7_api_key is None:
            return None
        value = self.sportapi7_api_key.get_secret_value().strip()
        return value or None

    def resolved_soccer_oracle_key(self) -> str | None:
        if self.soccer_oracle_players_key is None:
            return None
        value = self.soccer_oracle_players_key.get_secret_value().strip()
        return value or None

    @field_validator("predicted_lineups_daily_refresh_hour_utc", mode="before")
    @classmethod
    def _empty_hour_is_none(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator(
        "sports_data_catalog_sync_enabled",
        "sports_data_fixtures_sync_enabled",
        "predicted_lineups_enabled",
        "sportapi_lineups_enabled",
        "market_values_refresh_enabled",
        mode="before",
    )
    @classmethod
    def _parse_bool(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = value.strip().lower()
            if normalized in {"1", "true", "yes", "on"}:
                return True
            if normalized in {"0", "false", "no", "off", ""}:
                return False
        return value
