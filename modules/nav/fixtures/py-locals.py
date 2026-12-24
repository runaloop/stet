# tree-fixture: py-locals
from lib.geometry import helper


def outer(items, path):
    total = 0
    a = b = 1
    for item in items:
        total += item
    count = sum(1 for x in items if (seen := x))
    with open(path) as f:
        first = f.read()
    try:
        load(first)
    except ValueError as err:
        log(err)

    def inner(k):
        return helper(k)

    return total + count + a + b + seen + first + inner(1)
