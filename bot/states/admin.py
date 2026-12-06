"""FSM-состояния админ-панели."""

from aiogram.fsm.state import State, StatesGroup


class StyleAdd(StatesGroup):
    title = State()
    emoji = State()


class ArtistAdd(StatesGroup):
    name = State()
    comment = State()
    photo = State()


class ArtistEdit(StatesGroup):
    value = State()


class SketchAdd(StatesGroup):
    title = State()
    description = State()
    size = State()
    price = State()
    photo = State()


class SketchEdit(StatesGroup):
    value = State()


class Broadcast(StatesGroup):
    content = State()
    confirm = State()
