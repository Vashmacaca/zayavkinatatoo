"""FSM-состояния админ-панели."""

from bot.states.admin import (
    ArtistAdd,
    ArtistEdit,
    Broadcast,
    SketchAdd,
    SketchEdit,
    StyleAdd,
)

__all__ = [
    "ArtistAdd",
    "ArtistEdit",
    "Broadcast",
    "SketchAdd",
    "SketchEdit",
    "StyleAdd",
]