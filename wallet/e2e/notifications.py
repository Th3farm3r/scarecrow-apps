"""A stand-in for the desktop's notification service, on a session bus of
the window tests' own. Each notification it is given goes on a line of the
log file, as JSON. It prints "ready" once it holds the service's name.

    python3 -I notifications.py <bus address> <log file>
"""

import json
import sys

from gi.repository import Gio, GLib

NAME = "org.freedesktop.Notifications"
XML = """
<node>
  <interface name="org.freedesktop.Notifications">
    <method name="Notify">
      <arg type="s" direction="in"/><arg type="u" direction="in"/>
      <arg type="s" direction="in"/><arg type="s" direction="in"/>
      <arg type="s" direction="in"/><arg type="as" direction="in"/>
      <arg type="a{sv}" direction="in"/><arg type="i" direction="in"/>
      <arg type="u" direction="out"/>
    </method>
    <method name="GetServerInformation">
      <arg type="s" direction="out"/><arg type="s" direction="out"/>
      <arg type="s" direction="out"/><arg type="s" direction="out"/>
    </method>
    <method name="GetCapabilities"><arg type="as" direction="out"/></method>
  </interface>
</node>
"""

address, log = sys.argv[1], sys.argv[2]
connection = Gio.DBusConnection.new_for_address_sync(
    address,
    Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT
    | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
    None,
    None,
)
counted = [0]


def called(connection, sender, path, interface, method, parameters, invocation):
    if method == "Notify":
        app, _, _, title, text, _, _, _ = parameters.unpack()
        with open(log, "a", encoding="utf-8") as file:
            file.write(json.dumps({"app": app, "title": title, "text": text}) + "\n")
        counted[0] += 1
        invocation.return_value(GLib.Variant("(u)", (counted[0],)))
    elif method == "GetServerInformation":
        invocation.return_value(GLib.Variant("(ssss)", ("stand-in", "test", "1", "1.2")))
    else:
        invocation.return_value(GLib.Variant("(as)", (["body"],)))


node = Gio.DBusNodeInfo.new_for_xml(XML)
connection.register_object("/org/freedesktop/Notifications", node.interfaces[0], called)


def acquired(*_):
    print("ready", flush=True)


Gio.bus_own_name_on_connection(connection, NAME, Gio.BusNameOwnerFlags.NONE, acquired, None)
GLib.MainLoop().run()
