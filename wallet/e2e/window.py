"""What a desktop does with the window of a process, and WebDriver cannot:

    window.py close <process id>    its cross is pressed
    window.py front <process id>    it gets the keyboard
    window.py hide <process id>     it is minimised: unmapped, as a desktop does
    window.py show <process id>     it comes back
"""

import ctypes
import sys

Window = ctypes.c_ulong
x = ctypes.CDLL("libX11.so.6")
x.XOpenDisplay.restype = ctypes.c_void_p
x.XDefaultRootWindow.restype = Window
x.XInternAtom.restype = ctypes.c_ulong
display = ctypes.c_void_p(x.XOpenDisplay(None))


class ClientMessage(ctypes.Structure):
    _fields_ = [
        ("type", ctypes.c_int),
        ("serial", ctypes.c_ulong),
        ("send_event", ctypes.c_int),
        ("display", ctypes.c_void_p),
        ("window", Window),
        ("message_type", ctypes.c_ulong),
        ("format", ctypes.c_int),
        ("data", ctypes.c_long * 5),
        ("room", ctypes.c_long * 24),
    ]


def atom(name):
    return x.XInternAtom(display, name, 0)


def values(window, name):
    """A property of 32-bit numbers."""
    kind, size = ctypes.c_ulong(), ctypes.c_int()
    count, rest = ctypes.c_ulong(), ctypes.c_ulong()
    data = ctypes.POINTER(ctypes.c_ulong)()
    x.XGetWindowProperty(
        display, window, atom(name), ctypes.c_long(0), ctypes.c_long(64), 0,
        ctypes.c_ulong(0), ctypes.byref(kind), ctypes.byref(size),
        ctypes.byref(count), ctypes.byref(rest), ctypes.byref(data),
    )
    return [data[i] for i in range(count.value)] if size.value == 32 else []


def windows():
    root, parent = Window(), Window()
    children, count = ctypes.POINTER(Window)(), ctypes.c_uint()
    x.XQueryTree(
        display, Window(x.XDefaultRootWindow(display)), ctypes.byref(root),
        ctypes.byref(parent), ctypes.byref(children), ctypes.byref(count),
    )
    return [Window(children[i]) for i in range(count.value)]


action, process = sys.argv[1], int(sys.argv[2])
found = [
    window
    for window in windows()
    if process in values(window, b"_NET_WM_PID")
    and values(window, b"_NET_WM_WINDOW_TYPE")
]
if len(found) != 1:
    sys.exit(f"{len(found)} windows of process {process}")
if action == "close":
    event = ClientMessage(
        33, 0, 1, display.value, found[0], atom(b"WM_PROTOCOLS"), 32,
        (ctypes.c_long * 5)(atom(b"WM_DELETE_WINDOW"), 0),
    )
    x.XSendEvent(display, found[0], 0, ctypes.c_long(0), ctypes.byref(event))
elif action == "hide":
    x.XUnmapWindow(display, found[0])
elif action == "show":
    x.XMapWindow(display, found[0])
else:
    x.XSetInputFocus(display, found[0], 2, ctypes.c_ulong(0))
x.XSync(display, 0)
