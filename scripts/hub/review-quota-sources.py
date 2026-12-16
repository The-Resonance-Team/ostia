"""Compare published pricing text against the previous scheduled review."""

import argparse
import concurrent.futures
import hashlib
import html.parser
import json
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path


class PublishedText(html.parser.HTMLParser):
    ignored = {"footer", "header", "nav", "noscript", "script", "style", "svg"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skipped = []
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in self.ignored:
            self.skipped.append(tag)

    def handle_endtag(self, tag):
        if self.skipped and self.skipped[-1] == tag:
            self.skipped.pop()

    def handle_data(self, data):
        if not self.skipped:
            self.parts.append(data)


def inspect(entry):
    provider, url = entry
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "Hub quota source review"})
        with urllib.request.urlopen(request, timeout=15) as response:
            if urllib.parse.urlsplit(response.url).scheme != "https":
                raise ValueError("Non-HTTPS source redirect")
            body = response.read(4_000_001)
        if len(body) > 4_000_000:
            raise ValueError("Source exceeds review size limit")
        page = PublishedText()
        page.feed(body.decode("utf-8", "replace"))
        text = re.sub(r"\s+", " ", " ".join(page.parts)).strip()
        if len(text) < 200:
            raise ValueError("Insufficient published text")
        return provider, url, hashlib.sha256(text.encode()).hexdigest()
    except (OSError, ValueError):
        return provider, url, None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--coverage-only", action="store_true")
    args = parser.parse_args()
    control = Path(__file__).resolve().parents[1]
    registry = (control / "api/src/providers/provider-catalog.ts").read_text()
    providers = set(re.findall(r"^\s*(?:\{\s*)?name: '([a-z0-9-]+)'", registry, re.MULTILINE))
    review = (control / "docs/quota-policy-review.md").read_text()
    entries = [
        (provider, url)
        for provider, links in re.findall(r"^\| `([a-z0-9-]+)` \| (.+) \|$", review, re.MULTILINE)
        for url in re.findall(r"\]\((https://[^)]+)\)", links)
    ]
    covered = {provider for provider, _ in entries}
    if providers != covered:
        sys.exit(f"Provider coverage differs: missing {sorted(providers - covered)}, extra {sorted(covered - providers)}")
    print(f"## Provider quota sources ({len(covered)} providers, {len(entries)} sources)")
    if args.coverage_only:
        return

    baseline = json.loads(args.baseline.read_text()) if args.baseline.exists() else {}
    current = {}
    changes = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        for provider, url, fingerprint in pool.map(inspect, entries):
            previous = baseline.get(url)
            if not fingerprint:
                changes.append(f"- Source unavailable for **{provider}**. [Open source]({url})")
                if previous:
                    current[url] = previous
                continue
            current[url] = fingerprint
            if previous and previous != fingerprint:
                changes.append(f"- Published text changed for **{provider}**. Verify pricing and limits before changing policy. [Review source]({url})")
            elif baseline and not previous:
                changes.append(f"- Baseline added for **{provider}**. [Review source]({url})")
    if changes:
        print("\n" + "\n".join(changes))
    else:
        print("\nFirst source snapshot recorded." if not baseline else "\nNo changes to captured published text.")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(current, indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
