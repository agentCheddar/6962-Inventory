#!/usr/bin/env python3
"""
Runs the inventory app on your computer for trying things out.

    python3 dev-server.py            only this computer
    python3 dev-server.py --phone    also phones on the same Wi-Fi

Then open http://localhost:8962 in a browser (or, with --phone, the address
it prints, on your phone). Stop it with Ctrl+C.

It does two things:
  1. Serves the app's files (index.html, css/, js/, assets/).
  2. Fetches vendor product pages for "Paste the vendor link", because a
     browser isn't allowed to read other websites directly. On the real site,
     Apps Script does this job instead (see fetchPage_ in apps-script/Code.gs).

It only fetches pages from the robot-part stores listed in VENDOR_SITES.
Without --phone it only listens on this computer, not the network. With
--phone, anyone on the same Wi-Fi who knows the address can open the app's
files (they're public on GitHub Pages anyway); they still need the passcode
to see or change the sheet.

On a phone the camera (Scan a label) won't work: browsers only allow the
camera on https:// pages, and this server is plain http://. Type codes, or
scan on the live site.
"""
import http.server
import json
import socket
import socketserver
import sys
import ssl
import urllib.error
import urllib.parse
import urllib.request

PORT = 8962

# Keep in step with VENDOR_SITES in apps-script/Code.gs.
VENDOR_SITES = [
    "wcproducts.com",
    "andymark.com",
    "revrobotics.com",
    "ctr-electronics.com",
    "thethriftybot.com",
    "vexrobotics.com",
    "reduxrobotics.com",
    "gobilda.com",
    "swervedrivespecialties.com",
    "playingwithfusion.com",
]

MAX_BYTES = 3_000_000


def tls_context():
    """Python from python.org on a Mac has no web certificates until you run
    "Install Certificates.command". Use certifi's if it's installed."""
    try:
        import certifi

        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


TLS = tls_context()


def allowed(url):
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or not parts.hostname:
        return False
    host = parts.hostname.lower()
    return any(host == site or host.endswith("." + site) for site in VENDOR_SITES)


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # Always load the newest files while editing.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        if self.path.startswith("/api/fetch"):
            return self.fetch_vendor_page()
        return super().do_GET()

    def send_json(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def fetch_vendor_page(self):
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        url = (query.get("url") or [""])[0]
        if not allowed(url):
            sites = ", ".join(VENDOR_SITES)
            return self.send_json(400, {"error": f"The app only reads links from these stores: {sites}."})
        request = urllib.request.Request(
            url,
            headers={
                "User-Agent": "InventoryPartLookup/1.0 (prototype)",
                "Accept": "text/html,application/json;q=0.9,*/*;q=0.5",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=15, context=TLS) as response:
                if not allowed(response.geturl()):
                    return self.send_json(400, {"error": "That link redirected to a site the app doesn't read."})
                text = response.read(MAX_BYTES).decode("utf-8", errors="replace")
                return self.send_json(200, {"status": response.status, "text": text})
        except urllib.error.HTTPError as error:
            return self.send_json(200, {"status": error.code, "text": ""})
        except urllib.error.URLError as error:
            if isinstance(error.reason, ssl.SSLCertVerificationError):
                return self.send_json(400, {"error": (
                    "This computer's Python can't check website certificates yet. On a Mac, open "
                    "Applications > Python 3.x and run “Install Certificates.command”, then restart the dev server."
                )})
            return self.send_json(400, {"error": f"Couldn't reach that page ({error.reason})."})
        except Exception as error:  # noqa: BLE001 - report anything to the page
            return self.send_json(400, {"error": f"Couldn't read that page ({error.__class__.__name__})."})

    def log_message(self, format, *args):
        if "/api/fetch" in str(args[0] if args else ""):
            super().log_message(format, *args)


def wifi_address():
    """This computer's address on the local network, like 192.168.1.23.
    Opening a UDP socket toward the internet sends nothing; it just makes the
    computer pick the network it would use."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(("8.8.8.8", 80))
            return probe.getsockname()[0]
    except OSError:
        return None


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    # The browser asks for all the js/ files at once; let them queue up.
    request_queue_size = 128


if __name__ == "__main__":
    Handler.extensions_map[".js"] = "text/javascript"
    phone = "--phone" in sys.argv[1:]
    try:
        server = Server(("0.0.0.0" if phone else "127.0.0.1", PORT), Handler)
    except OSError as error:
        if error.errno in (48, 98, 10048):  # "Address already in use" on Mac, Linux, Windows
            raise SystemExit(
                f"Port {PORT} is already in use, so the app is probably already running.\n"
                f"Open http://localhost:{PORT}, or stop the other copy (Ctrl+C in its window) and try again."
            )
        raise
    with server:
        print(f"Inventory prototype: http://localhost:{PORT}  (Ctrl+C to stop)")
        if phone:
            address = wifi_address()
            if address:
                print(f"On a phone on the same Wi-Fi: http://{address}:{PORT}/?backend=sheet")
                print("  (or /?backend=local for the sample data)")
            else:
                print("Couldn't find this computer's Wi-Fi address. Is it on a network?")
            print("If the Mac asks whether Python may accept incoming connections, choose Allow.")
            print("The camera won't work this way (it needs https). Type codes instead.")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
