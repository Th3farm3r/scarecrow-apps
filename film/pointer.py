"""Moves the pointer and presses its button, as a hand would. Reads lines:

    move <x> <y>     goes there at a person's speed
    click            presses and lets go
    size <w> <h>     makes the largest window that big, in the corner
"""

import ctypes
import math
import sys
import time

Window = ctypes.c_ulong
x = ctypes.CDLL("libX11.so.6")
test = ctypes.CDLL("libXtst.so.6")
x.XOpenDisplay.restype = ctypes.c_void_p
x.XDefaultRootWindow.restype = Window
display = ctypes.c_void_p(x.XOpenDisplay(None))
at = [1500.0, 900.0]


def put(px, py):
    test.XTestFakeMotionEvent(display, -1, round(px), round(py), ctypes.c_ulong(0))
    x.XFlush(display)


def move(to_x, to_y):
    from_x, from_y = at
    far = math.hypot(to_x - from_x, to_y - from_y)
    steps = max(1, round((0.35 + far / 1600) * 60))
    for step in range(1, steps + 1):
        # Slow at both ends, and a little off the straight line.
        part = (1 - math.cos(math.pi * step / steps)) / 2
        bend = math.sin(math.pi * part) * far * 0.04
        put(
            from_x + (to_x - from_x) * part,
            from_y + (to_y - from_y) * part - bend,
        )
        time.sleep(1 / 60)
    at[:] = [to_x, to_y]


def click():
    for down in (1, 0):
        test.XTestFakeButtonEvent(display, 1, down, ctypes.c_ulong(0))
        x.XFlush(display)
        time.sleep(0.09)


def size(width, height):
    root, parent = Window(), Window()
    children, count = ctypes.POINTER(Window)(), ctypes.c_uint()
    x.XQueryTree(
        display, Window(x.XDefaultRootWindow(display)), ctypes.byref(root),
        ctypes.byref(parent), ctypes.byref(children), ctypes.byref(count),
    )
    best, area = None, 0
    for i in range(count.value):
        where = [ctypes.c_int() for _ in range(2)] + [ctypes.c_uint() for _ in range(4)]
        x.XGetGeometry(
            display, Window(children[i]), ctypes.byref(root),
            *[ctypes.byref(one) for one in where],
        )
        if where[2].value * where[3].value > area:
            best, area = Window(children[i]), where[2].value * where[3].value
    x.XMoveResizeWindow(display, best, 0, 0, width, height)
    x.XFlush(display)


put(*at)
for line in sys.stdin:
    word, *numbers = line.split()
    {"move": move, "click": click, "size": size}[word](*map(int, numbers))
    print("done", flush=True)
