import pytest

pytest.importorskip("PySide6.QtMultimedia")
from screentinker_native.ui.extras import bed_seek_ms


@pytest.mark.parametrize("at,elapsed,pos,dur,want", [
    (40, 0, 40200, 115000, None),       # in step: untouched
    (15, 0.12, 120, 115000, 15120),     # started over mid-deck
    (0, 0, 114900, 115000, None),       # either side of the loop point
    (40, 0, 0, 30000, 10000),           # a song shorter than the deck
])
def test_bed_seek(at, elapsed, pos, dur, want):
    assert bed_seek_ms(at, elapsed, pos, dur) == want
