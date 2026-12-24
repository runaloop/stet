# tree-fixture: py-shapes
from math import floor
import lib.geometry as geometry
from lib.geometry import area, perimeter


def describe(w, h):
    return f"area {area(w, h)} perimeter {perimeter(w, h)} floor {floor(area(w, h))} {geometry.scale(2)}"
