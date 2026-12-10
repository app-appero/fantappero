"""Profile domain service — preferences, avatar, policy consent (EP02-02)."""

from __future__ import annotations

import secrets
from pathlib import Path
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from auth.exceptions import AuthError, ValidationAuthError
from auth.models.user import User
from auth.models.user_profile import UserProfile
from auth.profile_schemas import PolicyConsentRequest, ProfileResponse, UpdateProfileRequest
from auth.profile_validators import (
    reencode_avatar,
    validate_avatar_upload,
    validate_language,
    validate_policy_version,
    validate_profile_display_name,
    validate_profile_nickname,
    validate_quiet_hour,
    validate_quiet_hours_pair,
    validate_timezone,
)
from auth.rate_limit import AuthRateLimiter
from auth.security import utc_now
from config.settings.api import ApiSettings
from database.enums import UserType
from observability.metrics import get_metrics


class ProfileService:
    """Manages the authenticated user's profile and avatar storage."""

    def __init__(
        self,
        session: Session,
        settings: ApiSettings,
        rate_limiter: AuthRateLimiter | None = None,
    ) -> None:
        self._session = session
        self._settings = settings
        self._rate_limiter = rate_limiter

    def get_profile(self, user: User) -> ProfileResponse:
        profile = self._ensure_profile(user)
        return self._to_response(user, profile)

    def update_profile(self, user: User, payload: UpdateProfileRequest) -> ProfileResponse:
        try:
            profile = self._apply_profile_update(user, payload)
        except AuthError:
            # I campi vengono scritti sul profilo man mano che passano la convalida, mentre la
            # coppia delle ore di silenzio, la disponibilità agli inviti e il controllo
            # "nessuna modifica" possono fallire dopo. Il router trasforma l'errore in un 400
            # senza rilanciarlo, quindi `get_db_session` non vede eccezioni e farebbe commit
            # delle scritture parziali: si annulla tutto qui.
            # Si intercetta `AuthError`, la stessa classe che cattura il router (oggi qui si
            # solleva solo `ValidationAuthError`); gli altri errori risalgono e il rollback lo
            # fa già `get_db_session`. Il 400 si costruisce solo da messaggio e codice
            # dell'errore; `user` resta legato alla sessione della richiesta e, se letto di
            # nuovo, si ricarica dal database con i valori salvati.
            self._session.rollback()
            raise
        self._session.commit()
        get_metrics().incr("profile_update_total", labels={"result": "success"})
        return self._to_response(user, profile)

    def _apply_profile_update(self, user: User, payload: UpdateProfileRequest) -> UserProfile:
        """Convalida e scrive i campi richiesti sul profilo, senza commit."""
        profile = self._ensure_profile(user)
        changed = False

        if payload.display_name is not None:
            profile.display_name = validate_profile_display_name(payload.display_name)
            changed = True
        if payload.nickname is not None:
            nickname = validate_profile_nickname(payload.nickname)
            if nickname is not None and self._nickname_taken(nickname, profile.user_id):
                raise ValidationAuthError("Questo nickname è già in uso.", code="nickname_taken")
            profile.nickname = nickname
            changed = True
        if payload.language is not None:
            profile.language = validate_language(payload.language)
            changed = True
        if payload.timezone is not None:
            profile.timezone = validate_timezone(payload.timezone)
            changed = True
        if payload.notifications_email is not None:
            profile.notifications_email = payload.notifications_email
            changed = True
        if payload.notifications_push is not None:
            profile.notifications_push = payload.notifications_push
            changed = True
        if "quiet_hours_start_hour" in payload.model_fields_set:
            profile.quiet_hours_start_hour = (
                validate_quiet_hour(payload.quiet_hours_start_hour)
                if payload.quiet_hours_start_hour is not None
                else None
            )
            changed = True
        if "quiet_hours_end_hour" in payload.model_fields_set:
            profile.quiet_hours_end_hour = (
                validate_quiet_hour(payload.quiet_hours_end_hour)
                if payload.quiet_hours_end_hour is not None
                else None
            )
            changed = True
        if (
            "quiet_hours_start_hour" in payload.model_fields_set
            or "quiet_hours_end_hour" in payload.model_fields_set
        ):
            validate_quiet_hours_pair(profile.quiet_hours_start_hour, profile.quiet_hours_end_hour)
        if payload.available_for_invites is not None:
            self._set_invite_availability(user, profile, payload.available_for_invites)
            changed = True

        if not changed:
            raise ValidationAuthError(
                "Nessuna preferenza da aggiornare.",
                code="empty_update",
            )
        return profile

    def update_invite_availability(
        self,
        user: User,
        *,
        available_for_invites: bool,
    ) -> ProfileResponse:
        profile = self._ensure_profile(user)
        self._set_invite_availability(user, profile, available_for_invites)
        self._session.commit()
        get_metrics().incr("profile_invite_availability_total", labels={"result": "success"})
        return self._to_response(user, profile)

    @staticmethod
    def _set_invite_availability(
        user: User,
        profile: UserProfile,
        available_for_invites: bool,
    ) -> None:
        if user.user_type == UserType.AI:
            raise ValidationAuthError(
                "Gli account IA non possono modificare la disponibilità agli inviti.",
                code="ai_availability_immutable",
            )
        profile.available_for_invites = available_for_invites

    def upload_avatar(self, user: User, *, data: bytes) -> ProfileResponse:
        # Rivalidazione 10/12 (N2): la decodifica costa, quindi un limite per utente. Contano
        # anche i file rifiutati.
        if self._rate_limiter is not None:
            self._rate_limiter.check(
                endpoint="avatar_upload",
                key=str(user.id),
                limit=self._settings.auth_rate_limit_avatar_upload_per_minute,
                window_seconds=60,
            )
        profile = self._ensure_profile(user)
        content_type, extension = validate_avatar_upload(
            data=data,
            max_bytes=self._settings.avatar_max_bytes,
        )
        data = reencode_avatar(data, content_type)

        storage_dir = Path(self._settings.avatar_storage_path)
        storage_dir.mkdir(parents=True, exist_ok=True)

        for existing in storage_dir.glob(f"{user.id}.*"):
            if existing.is_file():
                existing.unlink()

        filename = f"{user.id}.{extension}"
        target = storage_dir / filename
        target.write_bytes(data)

        # Il path del file resta lo stesso: senza versione il browser e l'app
        # continuano a mostrare la prima foto anche dopo una sostituzione.
        version = secrets.token_hex(8)
        profile.avatar_url = f"/media/avatars/{filename}?v={version}"
        self._session.commit()
        get_metrics().incr("profile_avatar_upload_total", labels={"result": "success"})
        return self._to_response(user, profile)

    def remove_avatar(self, user: User) -> ProfileResponse:
        profile = self._ensure_profile(user)
        self._delete_avatar_files(user.id)
        profile.avatar_url = None
        self._session.commit()
        get_metrics().incr("profile_avatar_remove_total", labels={"result": "success"})
        return self._to_response(user, profile)

    def record_policy_consent(self, user: User, payload: PolicyConsentRequest) -> ProfileResponse:
        if not payload.accepted:
            raise ValidationAuthError(
                "Devi accettare la policy per continuare.",
                code="policy_not_accepted",
            )

        profile = self._ensure_profile(user)
        profile.policy_version = validate_policy_version(
            payload.policy_version,
            self._settings.profile_policy_version,
        )
        profile.policy_consent_at = utc_now()
        self._session.commit()
        get_metrics().incr("profile_policy_consent_total", labels={"result": "success"})
        return self._to_response(user, profile)

    def _ensure_profile(self, user: User) -> UserProfile:
        loaded = self._session.scalar(
            select(User).options(selectinload(User.profile)).where(User.id == user.id),
        )
        if loaded is None:
            msg = "User not found"
            raise RuntimeError(msg)
        if loaded.profile is None:
            profile = UserProfile(user_id=loaded.id)
            self._session.add(profile)
            self._session.flush()
            loaded.profile = profile
        return loaded.profile

    def _delete_avatar_files(self, user_id: UUID) -> None:
        storage_dir = Path(self._settings.avatar_storage_path)
        if not storage_dir.exists():
            return
        for existing in storage_dir.glob(f"{user_id}.*"):
            if existing.is_file():
                existing.unlink()

    def _nickname_taken(self, nickname: str, user_id: UUID) -> bool:
        return (
            self._session.scalar(
                select(UserProfile.user_id).where(
                    func.lower(UserProfile.nickname) == nickname.lower(),
                    UserProfile.user_id != user_id,
                )
            )
            is not None
        )

    def _to_response(self, user: User, profile: UserProfile) -> ProfileResponse:
        consent_at = profile.policy_consent_at
        return ProfileResponse(
            email=user.email,
            displayName=profile.display_name or user.display_name,
            avatarUrl=profile.avatar_url,
            nickname=profile.nickname,
            language=profile.language,
            timezone=profile.timezone,
            notificationsEmail=profile.notifications_email,
            notificationsPush=profile.notifications_push,
            quietHoursStartHour=profile.quiet_hours_start_hour,
            quietHoursEndHour=profile.quiet_hours_end_hour,
            policyConsentAt=consent_at.isoformat() if consent_at is not None else None,
            policyVersion=profile.policy_version,
            currentPolicyVersion=self._settings.profile_policy_version,
            userType=user.user_type.value,
            availableForInvites=(
                True if user.user_type == UserType.AI else profile.available_for_invites
            ),
        )
