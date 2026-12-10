"""Storage behind one protocol (repository pattern)."""

from __future__ import annotations

from ..config import Settings
from .base import Repository, Run, Session, SessionConflictError
from .memory import MemoryRepository


def build_repository(settings: Settings) -> Repository:
    if settings.repository == "dynamodb":
        # Imported here so local development and most tests never load boto3.
        from .dynamodb import DynamoRepository

        return DynamoRepository(settings.table_name, region=settings.region)
    return MemoryRepository()


__all__ = ["MemoryRepository", "Repository", "Run", "Session", "SessionConflictError", "build_repository"]
