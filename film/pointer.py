"""Moves the pointer and presses its button, as a hand would. Reads lines:

    move <x> <y>     goes there at a person's speed
    click            presses and lets go
    size <w> <h>     makes the largest window that big, in the corner
    cover <x> <y> <w> <h>
                     puts a solid panel there, above every window, so that
                     what is under it never reaches the recording
    uncover          takes the panel away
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
panel = []

# The panel's grey, darker than the wallet's dark theme so that it reads as
# laid over the window.
PANEL = 0x3B4046
CW_BACK_PIXEL = 1 << 1
CW_OVERRIDE_REDIRECT = 1 << 9
CW_CURSOR = 1 << 14
# Over the panel the pointer stays the arrow, and not X's own cross.
LEFT_PTR = 68


class Attributes(ctypes.Structure):
    """Xlib's XSetWindowAttributes."""

    _fields_ = [
        ("background_pixmap", ctypes.c_ulong),
        ("background_pixel", ctypes.c_ulong),
        ("border_pixmap", ctypes.c_ulong),
        ("border_pixel", ctypes.c_ulong),
        ("bit_gravity", ctypes.c_int),
        ("win_gravity", ctypes.c_int),
        ("backing_store", ctypes.c_int),
        ("backing_planes", ctypes.c_ulong),
        ("backing_pixel", ctypes.c_ulong),
        ("save_under", ctypes.c_int),
        ("event_mask", ctypes.c_long),
        ("do_not_propagate_mask", ctypes.c_long),
        ("override_redirect", ctypes.c_int),
        ("colormap", ctypes.c_ulong),
        ("cursor", ctypes.c_ulong),
    ]


x.XCreateFontCursor.restype = ctypes.c_ulong
x.XCreateWindow.restype = Window
x.XCreateWindow.argtypes = [
    ctypes.c_void_p, Window, ctypes.c_int, ctypes.c_int, ctypes.c_uint, ctypes.c_uint,
    ctypes.c_uint, ctypes.c_int, ctypes.c_uint, ctypes.c_void_p, ctypes.c_ulong,
    ctypes.POINTER(Attributes),
]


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


def uncover():
    while panel:
        x.XDestroyWindow(display, panel.pop())
    x.XSync(display, 0)


def cover(left, top, width, height):
    # The new panel is up before the old one goes, so nothing shows between.
    old = list(panel)
    panel.clear()
    # No window manager moves or hides a window that asks to be left alone.
    attributes = Attributes(
        background_pixel=PANEL,
        override_redirect=1,
        cursor=x.XCreateFontCursor(display, LEFT_PTR),
    )
    one = x.XCreateWindow(
        display, Window(x.XDefaultRootWindow(display)), left, top, width, height,
        0, 0, 1, None, CW_BACK_PIXEL | CW_OVERRIDE_REDIRECT | CW_CURSOR,
        ctypes.byref(attributes),
    )
    x.XMapRaised(display, Window(one))
    # Only once the server has it is the panel above the window.
    x.XSync(display, 0)
    for gone in old:
        x.XDestroyWindow(display, gone)
    panel.append(Window(one))
    x.XSync(display, 0)


put(*at)
for line in sys.stdin:
    word, *numbers = line.split()
    {"move": move, "click": click, "size": size, "cover": cover, "uncover": uncover}[word](
        *map(int, numbers)
    )
    print("done", flush=True)
