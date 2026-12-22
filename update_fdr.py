#!/usr/bin/env python3
"""Fetch CFA's Northern Country fire danger ratings and save them as fdr.json.
Run by the GitHub automation every 30 minutes. Never fails the job: if CFA can't be
reached it keeps the last good copy."""
import json, re, urllib.request, os, sys
from datetime import datetime, timezone
from xml.etree import ElementTree as ET

URL = "https://www.cfa.vic.gov.au/cfa/rssfeed/northerncountry-firedistrict_rss.xml"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "fdr.json")

try:
    req = urllib.request.Request(URL, headers={"User-Agent": "CreightonsCreekCFA-Dashboard/1.0"})
    raw = urllib.request.urlopen(req, timeout=30).read()
    if raw[:2] == b"\x1f\x8b":
        import gzip; raw = gzip.decompress(raw)
    items = []
    for it in ET.fromstring(raw).iter("item"):
        text = re.sub(r"<[^>]+>", " ", it.findtext("description") or "")
        text = re.sub(r"&nbsp;|\s+", " ", text).replace("&amp;", "&").strip()
        items.append({"title": (it.findtext("title") or "").strip(), "text": text})
    if not items:
        raise ValueError("no items in feed")
    data = {"ok": True, "checked": datetime.now(timezone.utc).isoformat(timespec="minutes"), "items": items[:4]}
    with open(OUT, "w") as f:
        json.dump(data, f, indent=1)
    print("Saved", len(items[:4]), "days of ratings")
except Exception as e:
    print("Could not update fire danger ratings:", e)
    if not os.path.exists(OUT):
        with open(OUT, "w") as f:
            json.dump({"ok": False, "error": str(e), "items": []}, f)
sys.exit(0)
