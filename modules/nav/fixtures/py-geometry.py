# tree-fixture: py-geometry
def scale(k):
    return k * 10


def area(w, h):
    return w * h


class Shape:
    def __init__(self, w, h):
        self.w = w
        self.h = h

    def area(self):
        return area(self.w, self.h)
